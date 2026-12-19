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
  const dir = mkdtempSync(join(tmpdir(), 'dk-ayah-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [pack] = JSON.parse(npm(root, 'pack', '--json', '--pack-destination', dir));
  const files = new Set(pack.files.map(file => file.path));
  assert(![...files].some(file => /^(tests|comparison|glyphtex)\/|\.(cpp|h)$/.test(file)));
  writeFileSync(join(dir, 'package.json'), '{"private":true,"type":"module"}');
  npm(dir, 'install', './' + pack.filename);

  const installed = join(dir, 'node_modules', pack.name);
  const read = path => readFileSync(join(installed, path));
  const pkg = JSON.parse(read('package.json'));
  const runtime = JSON.parse(read('assets/runtime.json'));
  const { loader, pack: font, fonts: { madina } } = runtime;
  for (const file of ['LICENSE', 'assets/LICENSE', 'assets/MPLib-NOTICES.txt',
    'assets/fonts/madina/LICENSE', 'THIRD-PARTY-NOTICES.txt', 'main.d.ts', 'policy.d.ts',
    pkg.bin['dk-ayah-demo'], 'demo.js', 'index.html', 'ayah.worker.js', 'assets/' + loader])
    assert(read(file).length, file);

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
    import { madina, configureGlyphPolicy } from '@digitalkhatt/ayah/policy';
    configureGlyphPolicy(madina);
    globalThis.HTMLElement = class {};
    globalThis.customElements = { define(name, type) { this[name] = type; } };
    const { default: Ayah } = await import('@digitalkhatt/ayah');
    if (customElements['dk-ayah'] !== Ayah) throw Error('Registration failed');
  `], { cwd: dir });
});
