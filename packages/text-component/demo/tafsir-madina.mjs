import { createHash } from 'node:crypto';
import { quranText } from '../../../apps/site-angular/src/app/services/quran_text_madina.ts';

// One entry per ﴿…﴾ in source order: surah:ayah:first-last (one-based,
// inclusive). The first quotation on each page is the complete ayah.
// Explicit references select the cited verse even for repeated wording.
// Unreferenced passages were reviewed in the context of the current ayah.
// Recheck BOTH sides before changing a digest. The first pins the whole
// commentary (including references), the second pins the ranges and exact
// Madina strings, including waqf signs and combining grapheme joiners.
const reviewed = {
  254: {
    source: '31a3313c4042b8fad67e41d06ede5a255775fdcf565c89d50d3f4478135305a3',
    madina: 'e1daa7529322f300dca7dabea995f95abc7e003aeb018fb5d73b37566022f598',
    ranges: [
      '2:254:1-21', '2:245:1-7', '2:244:1-9', '2:245:1-11', '9:41:4-9',
      '2:245:1-7', '2:254:5-6', '2:254:7-11', '31:33:5-18', '26:88:1-6',
      '2:255:20-26', '21:28:7-11', '17:79:7-12', '2:255:20-26', '21:28:7-11',
      '34:23:1-8', '2:254:19-21', '2:254:12-18', '41:6:15-16', '41:7:1-4',
    ],
  },
  255: {
    source: '729df9080577135691dfa56bdb5dc36a969afac43c7a99037288c5b51ab79a41',
    madina: '9cea7a138a0a11535e8923de113deeb942420ed2fc700f735d91b8f7b332484e',
    ranges: [
      '2:255:1-50', '2:255:20-26', '2:255:2-5', '2:255:2-5', '2:163:1-7',
      '19:42:4-11', '2:255:1-5', '2:164:24-28', '13:33:1-8', '2:255:8-12',
      '2:255:1-7', '2:255:13-19', '2:255:20-26', '2:255:13-19', '10:18:11-14',
      '39:3:10-16', '2:245:1-7', '2:255:20-24', '2:254:12-18', '2:255:27-37',
      '2:255:6-12', '2:255:20-26', '2:255:6-12', '2:255:20-26', '2:255:33-37',
      '2:255:27-30', '2:216:21-25', '2:255:36-37', '2:255:38-40', '72:26:1-7',
      '72:27:1-5', '2:255:41-44', '23:86:1-8', '71:15:1-8', '71:16:1-7',
      '67:5:1-5', '71:16:5-7', '2:255:45-47', '2:255:41-42', '2:255:48-50',
      '2:255:1-7',
    ],
  },
  256: {
    source: '61384059b4de67845cc508a954050a77c52a4cb6ebd78740ec32b82cb660e280',
    madina: 'ed1aae71fb940563f2c5552c163434337dea60d41807f15f965c2cf448d508e3',
    ranges: [
      '2:256:1-24', '2:244:1-9', '1:4:1-3', '4:176:42-46', '9:29:1-29',
      '9:73:1-7', '9:36:26-31', '2:194:1-17', '9:29:23-25', '2:256:1-4',
      '2:193:1-8', '9:29:23-25', '9:73:1-5', '2:256:1-4', '2:256:1-4',
      '4:94:10-21', '2:256:5-9', '2:256:1-4', '2:256:10-18', '2:256:5-9',
      '2:256:13-14', '43:43:1-4', '3:195:1-3', '2:256:19-21',
    ],
  },
};

const digest = text => createHash('sha256').update(text).digest('hex');

// Follow the printed verse markers across line and page boundaries.
// Only the basmala of al-Fatiha is numbered. Never normalize the tokens.
function indexMushaf(pages) {
  const ayahs = new Map();
  let surah = 0, ayah = 1, words = [];
  for (const line of pages.flat()) {
    if (line.startsWith('سُورَةُ ')) {
      if (words.length) throw new Error('Unterminated ayah before ' + line);
      surah++;
      ayah = 1;
      continue;
    }
    if (line === 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ') continue;
    for (const word of line.split(/ +/)) {
      if (!word.startsWith('۝')) {
        words.push(word);
        continue;
      }
      const number = word.slice(1).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
      if (Number(number) !== ayah || !words.length) throw new Error('Bad verse marker ' + word);
      ayahs.set(surah + ':' + ayah, { words, marker: word });
      ayah++;
      words = [];
    }
  }
  if (surah !== 114 || ayahs.size !== 6236 || words.length) throw new Error('Incomplete Madina Mushaf');
  return ayahs;
}

const mushaf = indexMushaf(quranText);

export function madinaPassages(verse, text) {
  const page = reviewed[verse];
  if (!page || digest(text) !== page.source) return null;
  const sources = text.match(/﴿[^﴾]+﴾/gu) ?? [];
  if (sources.length !== page.ranges.length) return null;
  const ranges = page.ranges.map(ref => {
    const [surah, ayah, first, last] = ref.split(/[:-]/).map(Number);
    const words = mushaf.get(surah + ':' + ayah).words;
    if (first < 1 || last < first || last > words.length) throw new Error('Invalid range ' + ref);
    return [ref, words.slice(first - 1, last).join(' ')];
  });
  if (digest(JSON.stringify(ranges)) !== page.madina) return null;
  const { words, marker } = mushaf.get('2:' + verse);
  return {
    ayah: '﴿' + words.join(' ') + ' ' + marker + '﴾',
    quotes: ranges.map(([ref, passage], i) => ({ ref, original: sources[i], madina: '﴿' + passage + '﴾' })),
  };
}
