"""Stage a statically linked web module with its font data and licenses."""
import argparse
import filecmp
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine-tools", type=Path, required=True)
    parser.add_argument("--plugin-dir", type=Path, help="Plugin sources for a data-only font snapshot")
    parser.add_argument("loader", type=Path)
    parser.add_argument("macros", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--terser", type=Path, help="Minify the ES module before hashing and staging")
    parser.add_argument("--license", type=Path, action="append", default=[],
                        help="Copy a license file to the bundle root")
    parser.add_argument("--static-font", type=Path, action="append", required=True, metavar="PROJECT",
                        help="Stage sources for a font linked into the main module")
    args = parser.parse_args()

    sys.path.insert(0, str(args.engine_tools.resolve()))
    from font_sources import MACROS, font_fingerprint, project_sources

    sources = {name: args.macros / name for name in MACROS}
    files = {args.loader.name: args.loader}
    if args.terser:
        files[args.loader.name] = subprocess.check_output([
            args.terser, args.loader, "--module", "--compress", "passes=2", "--mangle",
        ])
    wasm = args.loader.with_suffix(".wasm")
    files[wasm.name] = wasm
    files.update({path.name: path for path in args.license})
    fonts = {}
    for project in args.static_font:
        name = project.stem
        plugin_dir = args.plugin_dir or project.parent
        if not (plugin_dir / f"{name}.cpp").is_file():
            raise ValueError(f"Missing plugin source for {name} in {plugin_dir}")
        for source in project_sources(project):
            sources[f"fonts/{name}/{source}"] = project.parent / source
        files[f"fonts/{name}/LICENSE"] = project.with_name("LICENSE")
        fonts[name] = {
            "project": project.name,
            "fingerprint": font_fingerprint(project, args.macros, plugin_dir),
            "files": [],
        }

    # Preserve original bytes (including BOMs and CGJs) and index each file
    # by its virtual path and byte length in the same order as the pack.
    bundle = args.loader.with_suffix(".data").name
    contents = {name: path.read_bytes() for name, path in sources.items()}
    files[bundle] = b"".join(contents.values())
    manifest = {
        "shared": [], "fonts": fonts, "loader": args.loader.name,
        "pack": {"url": bundle, "files": [[name, len(data)] for name, data in contents.items()]},
    }
    version = hashlib.sha256(json.dumps(manifest, sort_keys=True).encode())
    for name, source in files.items():
        version.update(name.encode() + b"\0")
        if isinstance(source, bytes):
            version.update(source)
            continue
        with source.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                version.update(chunk)
    # Check every input before replacing a working bundle. A missing glyph
    # source during font development should fail the build before publication.
    for name, source in files.items():
        target = args.destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(source, bytes):
            if not target.is_file() or target.read_bytes() != source:
                target.write_bytes(source)
            continue
        if not target.is_file() or not filecmp.cmp(source, target, shallow=False):
            shutil.copyfile(source, target)
    manifest["version"] = version.hexdigest()[:16]
    path = args.destination / "runtime.json"
    data = json.dumps(manifest, indent=2) + "\n"
    if not path.exists() or path.read_text() != data:
        path.write_text(data)


if __name__ == "__main__":
    main()
