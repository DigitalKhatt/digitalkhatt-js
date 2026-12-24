// Local preview only. Read the plain commentary from the public verse page
// without forwarding its HTML, scripts, cookies or unrelated resources.
export async function serveCommentary(verse, res) {
  if (!/^25[456]$/.test(verse)) return res.writeHead(404).end();
  try {
    const source = await fetch('https://tafsir.app/ibn-aashoor/2/' + verse, {
      signal: AbortSignal.timeout(15000),
    });
    if (!source.ok) throw new Error('tafsir.app HTTP ' + source.status);
    const html = await source.text();
    const text = html.match(/<div\b[^>]*\bid=["']?preloaded-text["']?\s*>([^<]+)<\/div>/i)?.[1];
    if (!text?.includes('﴿')) throw new Error('Commentary missing from verse page');
    const { madinaPassages } = await import('./tafsir-madina.mjs');
    const passages = madinaPassages(verse, text);
    // Never apply the old ordinal mapping to an edited source.
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-cache',
    }).end(JSON.stringify({ text, passages }));
  } catch (error) {
    console.error('Cannot load commentary for 2/' + verse, error.message);
    res.writeHead(502).end();
  }
}
