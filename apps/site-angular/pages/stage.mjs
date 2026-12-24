// Run after the Pages-only Angular build. All paths are relative so this
// artifact also works when served below the repository's project path.
import { access, copyFile, mkdir, writeFile } from 'node:fs/promises';
import { loadCommentary } from '../../../packages/text-component/demo/tafsir-source.mjs';

const site = new URL('../dist/pages/', import.meta.url);
const demo = new URL('../../../packages/text-component/demo/', import.meta.url);
const runtime = 'mushaf/assets/text-component/main.js';
await access(new URL(runtime, site));
await access(new URL('mushaf/index.html', site));
await copyFile(new URL('index.html', import.meta.url), new URL('index.html', site));
await copyFile(new URL('favicon.ico', demo), new URL('favicon.ico', site));

for (const folder of ['demo', 'tafsir']) {
  const dir = new URL(folder + '/', site);
  await mkdir(dir, { recursive: true });
  await copyFile(new URL('favicon.ico', demo), new URL('favicon.ico', dir));
  await writeFile(new URL('main.js', dir), "import '../" + runtime + "';\n");
}
for (const name of ['index.html', 'demo.js', 'preview.png'])
  await copyFile(new URL(name, demo), new URL('demo/' + name, site));
await copyFile(new URL('tafsir.html', demo), new URL('tafsir/index.html', site));

// Only publish plain text and checked verse references, never third-party
// markup. A source or corpus change must be reviewed before deployment.
const data = new URL('tafsir/tafsir/', site);
await mkdir(data, { recursive: true });
for (const verse of [254, 255, 256]) {
  const result = await loadCommentary(verse);
  if (!result.passages) throw new Error('Review the Ibn Ashour mapping for 2:' + verse);
  await writeFile(new URL(verse + '.json', data), JSON.stringify(result));
  console.log('Verified 2:' + verse + ' with ' + result.passages.quotes.length + ' Madina quotations.');
}
