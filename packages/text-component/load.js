import { madina as defaultPolicy } from './madina-policy.js';
import { createPlanner } from './paragraph.js';

// Literal module-relative paths let bundlers emit each file with a hashed
// name. Keep the manifest's cache key when serving the modules directly.
const manifestURL = new URL('./assets/runtime.json', import.meta.url);
const assets = new Map([
  ['dkayahwasm.js', new URL('./assets/dkayahwasm.js', import.meta.url)],
  ['dkayahwasm.wasm', new URL('./assets/dkayahwasm.wasm', import.meta.url)],
  ['dkayahwasm.data', new URL('./assets/dkayahwasm.data', import.meta.url)],
]);

function url(name, version) {
  const file = assets.get(name);
  if (!file) throw new Error('Unknown Madina runtime file: ' + name);
  const path = new URL(file);
  path.searchParams.set('v', version);
  return path.href;
}

async function fetchAsset(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error('Cannot load ' + path + ' (HTTP ' + response.status + ')');
  return response;
}

// Compile while the worker starts. One transferable module also serves the local fallback.
export async function prepare(policy = defaultPolicy) {
  const manifest = await (await fetchAsset(manifestURL)).json();
  const response = await fetchAsset(url(manifest.loader.replace(/\.js$/, '.wasm'), manifest.version));
  const wasm = WebAssembly.compileStreaming && response.headers.get('content-type') === 'application/wasm'
    ? await WebAssembly.compileStreaming(response)
    : await WebAssembly.compile(await response.arrayBuffer());
  return { manifest, wasm, policy };
}

export async function load(prepared) {
  const { manifest, wasm, policy } = prepared ?? await prepare();
  const { version, loader, pack, fonts: { madina } } = manifest;
  const [module, bytes] = await Promise.all([
    import(/* @vite-ignore */ /* webpackIgnore: true */ url(loader, version)).then(({ default: create }) => create({
      instantiateWasm(imports, receive) {
        const instance = new WebAssembly.Instance(wasm, imports);
        receive(instance, wasm);
        return instance.exports;
      },
    })),
    fetchAsset(url(pack.url, version)).then(async response => new Uint8Array(await response.arrayBuffer())),
  ]);
  let offset = 0;
  for (const [path, length] of pack.files) {
    const directory = path.lastIndexOf('/');
    if (directory >= 0) module.FS.mkdirTree('/' + path.slice(0, directory));
    module.FS.writeFile('/' + path, bytes.subarray(offset, offset + length));
    offset += length;
  }
  if (bytes.length !== offset) throw new Error('Incomplete Madina font data');
  let shaper;
  try {
    shaper = new module.Madina('fonts/madina/' + madina.project);
    return { shaper, hybrid: createPlanner(shaper, policy), glyphPolicy: policy };
  } catch (error) {
    shaper?.delete();
    if (typeof error?.excPtr === 'number') throw new Error(module.getExceptionMessage(error).join(': '));
    throw error;
  }
}
