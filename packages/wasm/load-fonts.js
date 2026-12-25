// One Emscripten instance owns its virtual filesystem and the requested layouts.
// The Angular worker creates its own instance, independent of the drawing thread.
export async function loadDigitalKhatt(assetRoot, fontNames, onStatus, { complexFormat = 2 } = {}) {
  if (![1, 2, 3].includes(complexFormat)) throw new RangeError("complexFormat must be 1, 2 or 3");
  const base = new URL(assetRoot, globalThis.location.href);
  const response = await fetch(new URL('runtime.json', base), { cache: 'no-cache' });
  if (!response.ok) throw new Error(`Cannot load the DigitalKhatt runtime manifest (HTTP ${response.status})`);
  const { version, fonts, loader, pack } = await response.json();
  const assetUrl = (path) => {
    const url = new URL(path, base);
    url.searchParams.set('v', version);
    return url.href;
  };
  const requested = new Set(fontNames);
  for (const name of requested) {
    if (!Object.hasOwn(fonts, name)) throw new Error(`Unknown DigitalKhatt font ${name}`);
  }

  onStatus?.('Fetching/Compiling WebAssembly');
  const [module, bytes] = await Promise.all([
    import(/* @vite-ignore */ /* webpackIgnore: true */ assetUrl(loader))
      .then(({ default: create }) => create({ locateFile: assetUrl, noInitialRun: true })),
    fetch(assetUrl(pack.url)).then(async result => {
      if (!result.ok) throw new Error(`Cannot load ${pack.url} (HTTP ${result.status})`);
      return new Uint8Array(await result.arrayBuffer());
    }),
  ]);

  onStatus?.('Loading DigitalKhatt fonts');
  let offset = 0;
  for (const [path, length] of pack.files) {
    const end = offset + length;
    if (!path.startsWith('fonts/') || requested.has(path.split('/')[1])) {
      const slash = path.lastIndexOf('/');
      if (slash >= 0) module.FS.mkdirTree('/' + path.slice(0, slash));
      module.FS.writeFile('/' + path, bytes.subarray(offset, end));
    }
    offset = end;
  }
  if (offset !== bytes.length) throw new Error('Incomplete DigitalKhatt font data');

  /** @type {Record<string, any>} */
  const layouts = {};
  try {
    for (const name of requested) {
      try {
        layouts[name] = new module.OtLayoutMushaf(`fonts/${name}/${fonts[name].project}`, complexFormat);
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
