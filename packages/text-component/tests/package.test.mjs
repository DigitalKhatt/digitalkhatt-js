import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

function npm(cwd, ...args) {
  const cli = process.env.npm_execpath;
  return execFileSync(cli ? process.execPath : 'npm', [...(cli ? [cli] : []), ...args,
    '--offline', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd, encoding: 'utf8' });
}

test('the beta installs offline with its worker, runtime, types and notices', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dk-text-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [pack] = JSON.parse(npm(root, 'pack', '--json', '--pack-destination', dir));
  const files = new Set(pack.files.map(file => file.path));
  assert(![...files].some(file => /^(tests|comparison|glyphtex)\/|\.(cpp|h)$/.test(file)));
  assert(![...files].some(file => /^(demo\/|demo\.js$|tafsir)|\.(html|mjs|png|ico)$/.test(file)),
    'Demos, preview images and the local server must stay outside the npm archive');
  writeFileSync(join(dir, 'package.json'), '{"private":true,"type":"module"}');
  npm(dir, 'install', './' + pack.filename);

  const installed = join(dir, 'node_modules', pack.name);
  const read = path => readFileSync(join(installed, path));
  const pkg = JSON.parse(read('package.json'));
  const runtime = JSON.parse(read('assets/runtime.json'));
  const { loader, pack: font, fonts: { madina } } = runtime;
  for (const file of ['LICENSE', 'assets/LICENSE', 'assets/fonts/madina/LICENSE', 'main.d.ts', 'policy.d.ts',
    'main.js', 'policy.js', 'core/text-component.js', 'core/inline-spacing.js', 'core/text.worker.js',
    'assets/' + loader])
    assert(read(file).length, file);

  const notices = read('assets/THIRD-PARTY-NOTICES.txt').toString();
  for (const name of ['HarfBuzz', 'Glaze', 'Clipper2', 'PCRE2', 'MetaPost / MPLib', 'IBM decNumber', 'ICU License'])
    assert(notices.includes(name), name);
  assert(!files.has('assets/MPLib-NOTICES.txt'));

  assert.equal(pkg.name, '@digitalkhatt/text-component');
  assert.equal(pkg.publishConfig.access, 'public');
  assert.equal(pkg.publishConfig.tag, 'beta');
  const readme = read('README.md').toString();
  assert(readme.includes('npm install ' + pkg.name + '@' + pkg.publishConfig.tag));
  assert(readme.includes(pkg.homepage));
  const preview = new URL('preview.png', pkg.homepage).href;
  assert(readme.includes(preview));
  assert.equal(pkg.bin, undefined);
  assert(!readme.includes('npx dk-text-demo'));
  assert.equal(read('assets/' + font.url).length, font.files.reduce((sum, [, n]) => sum + n, 0));
  const wasm = 'assets/' + loader.replace(/\.js$/, '.wasm');
  assert.deepEqual([...files].filter(file => file.endsWith('.wasm')), [wasm]);
  assert.equal(madina.module, undefined);
  assert.equal(madina.url, undefined);
  const module = new WebAssembly.Module(read(wasm));
  assert.equal(WebAssembly.Module.customSections(module, 'dylink.0').length, 0);
  assert(!WebAssembly.Module.imports(module).some(({ module }) => module === 'GOT.func' || module === 'GOT.mem'));

  // Resolve through the consumer's node_modules, not the repository.
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { lineCosts, configureLineCosts } from '@digitalkhatt/text-component/policy';
    configureLineCosts(lineCosts);
    globalThis.HTMLElement = class {};
    globalThis.customElements = { define(name, type) { this[name] = type; } };
    const { default: TextComponent } = await import('@digitalkhatt/text-component');
    if (customElements['dk-text'] !== TextComponent) throw Error('Registration failed');
    if (!(customElements['dk-ayah'].prototype instanceof TextComponent))
      throw Error('The legacy tag must use the same component');
  `], { cwd: dir });
});
