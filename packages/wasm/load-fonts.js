// One Emscripten instance owns its virtual filesystem and the requested layouts.
// The Angular worker creates its own instance, independent of the drawing thread.
export async function loadDigitalKhatt(assetRoot, fontNames, onStatus, { complexFormat = 2 } = {}) {
  if (![1, 2, 3].includes(complexFormat)) throw new RangeError("complexFormat must be 1, 2 or 3");
  const base = new URL(assetRoot, globalThis.location.href);
  const response = await fetch(new URL('runtime.json', base), { cache: 'no-cache' });
  if (!response.ok) throw new Error(`Cannot load the DigitalKhatt runtime manifest (HTTP ${response.status})`);
  const { version, fonts, shared } = await response.json();
  const assetUrl = (path) => {
    const url = new URL(path, base);
    url.searchParams.set('v', version);
    return url.href;
  };

  onStatus?.('Fetching/Compiling WebAssembly');
  const loader = assetUrl('digitalkhattwasm.js');
  const { default: createModule } = await import(/* @vite-ignore */ /* webpackIgnore: true */ loader);
  const libraries = new Map(Object.values(fonts).map(font => [font.module, font.url]));
  const module = await createModule({
    dynamicLibraries: [...libraries.keys()],
    locateFile: path => assetUrl(libraries.get(path) ?? path),
    noInitialRun: true,
  });

  async function copyFile(path) {
    const response = await fetch(assetUrl(path));
    if (!response.ok) throw new Error(`Cannot load ${path} (HTTP ${response.status})`);
    const directory = path.lastIndexOf('/');
    if (directory >= 0) module.FS.mkdirTree('/' + path.slice(0, directory));
    module.FS.writeFile('/' + path, new Uint8Array(await response.arrayBuffer()));
  }

  onStatus?.('Loading DigitalKhatt fonts');
  await Promise.all(shared.map(copyFile));
  /** @type {Record<string, any>} */
  const layouts = {};
  try {
    for (const name of fontNames) {
      const font = fonts[name];
      if (!font) throw new Error(`Unknown DigitalKhatt font ${name}`);
      const directory = `fonts/${name}/`;
      await Promise.all(font.files.map(file => copyFile(directory + file)));
      try {
        layouts[name] = new module.OtLayoutMushaf(directory + font.project, complexFormat);
      } catch (error) {
        const message = typeof error?.excPtr === 'number'
          ? module.getExceptionMessage(error).join(': ') : String(error);
        throw new Error(`${name} (${module.getInitializationStage()}): ${message}`);
      }
    }
    return { module, layouts };
  } catch (error) {
    for (const layout of Object.values(layouts)) layout.delete();
    throw error;
  }
}
