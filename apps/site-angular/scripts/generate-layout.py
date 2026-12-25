"""Generate web corpora and page layouts for Madina or original IndoPak."""
import argparse
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
from web_corpus import EDITIONS, SERVICES, corpus_bytes, encode, export_text, web_corpus, words

HERE = Path(__file__).resolve().parent


def geometry(settings):
    g = {k: settings['pageLayout'][k] for k in
         ('pageWidth', 'pageHeight', 'leftMargin', 'rightMargin', 'topSpace', 'lineSpacing')}
    width = g['pageWidth'] - g['leftMargin'] - g['rightMargin']
    if (any(type(v) is not int or v < 0 for v in g.values()) or not g['lineSpacing']
            or width <= 0 or width != settings.get('textWidth', width) or settings.get('emScale', 1) != 1):
        raise ValueError('Invalid page geometry or inconsistent text width')
    if 'paperWidthMM' in settings['pageLayout']:
        g['paperWidthMM'] = settings['pageLayout']['paperWidthMM']
    return g, width


def measured_rows(db, name, table, g, limit):
    rows = db.execute(f'SELECT page,line,type,is_centered,range_start,range_end '
                      f'FROM {table} ORDER BY page,line')
    metrics = db.execute('SELECT page,line,target_fu,baseline_fu,spacing_change_fu '
                         'FROM layout_line_metrics WHERE layout=? ORDER BY page,line', (name,))
    for row, (page, line, target, baseline, delta) in zip(rows, metrics, strict=True):
        if row[:2] != (page, line) or any(type(v) is not int for v in (target, baseline, delta)):
            raise ValueError(f'Missing or invalid {name} metrics at {row[:2]}')
        if line == 1:
            previous = g['topSpace'] - g['lineSpacing']
            shift = 0
        # Store structural gaps independently so reflow can discard proof-only
        # spacing without losing the extra space on the opening spread.
        gap = baseline - previous - g['lineSpacing'] - delta
        shift += delta
        if (abs(delta) > limit or baseline <= previous or
                (line == 1 and baseline != g['topSpace']) or
                (line == (8 if page <= 2 else 15) and shift)):
            raise ValueError(f'Invalid {name} baseline at {page}:{line}')
        previous = baseline
        yield (*row, target, gap, delta)


def layout_pages(rows, source, g, full, overrides):
    pages, next_word, surah = [], 1, 0
    basmalas = set()
    for p, l, kind, centered, start, end, target, gap, delta in rows:
        if p == len(pages) + 1:
            pages.append([])
            baseline = g['topSpace'] - g['lineSpacing']
        if not pages or p != len(pages) or l != len(pages[-1]) + 1:
            raise ValueError(f'Non-contiguous page or line at {p}:{l}')
        extra = overrides.pop(f'{p}:{l}', {})
        if extra.get('type', kind) != kind:
            raise ValueError(f'Wrong line type for override at {p}:{l}')
        gap = extra.get('gapBefore', gap)
        if type(gap) is not int:
            raise ValueError(f'Invalid baseline gap at {p}:{l}')
        baseline += g['lineSpacing'] + gap + delta
        if gap < 0 or baseline >= g['pageHeight']:
            raise ValueError(f'Line outside page at {p}:{l}')
        if kind == 'ayah':
            if (start != next_word or not end or not start <= end <= len(source)
                    or source[start-1][1] != surah or source[end-1][1] != surah):
                raise ValueError(f'Invalid word range at {p}:{l}')
            if target is None:
                # The original database records alignment, not a measured width.
                target = int(full * extra.get('widthRatio', 1) + 0.5)
            elif target < full and not centered:
                raise ValueError(f'Unexpected short optimizer target at {p}:{l}')
            if not 0 < target <= full:
                raise ValueError(f'Invalid target at {p}:{l}')
            next_word = end + 1
            entry = [start, end]
            if target == full:
                target = 0
        else:
            if kind == 'surah_name':
                surah += 1
            elif kind == 'basmallah' and surah not in basmalas:
                basmalas.add(surah)
            else:
                raise ValueError(f'Invalid heading at {p}:{l}')
            if start != surah or end:
                raise ValueError(f'Invalid heading reference at {p}:{l}')
            entry = [kind, surah]
            if target is None:
                target = int(full * extra.get('widthRatio', 0) + 0.5)
            if not 0 <= target <= full:
                raise ValueError(f'Invalid heading width at {p}:{l}')
        if target or gap or delta:
            entry.append(target)
        if gap or delta:
            entry.append(gap)
        if delta:
            entry.append(delta)
        pages[-1].append(entry)
    if (next_word != len(source) + 1 or surah != 114 or
            basmalas != set(range(2, 115)) - {9} or overrides):
        raise ValueError('Incomplete Mushaf or unused line overrides')
    return pages


def madina_layouts(args):
    path = args.run/'layout.sqlite' if args.run.is_dir() else args.run
    source = words(path, 'madina')
    if args.database and words(args.database, 'madina') != source:
        raise ValueError('Optimizer and source database have different Madina words')
    with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='layout_metadata'").fetchone():
            raise ValueError('This snapshot predates embedded metadata. Regenerate it with the optimizer.')
        meta, payload = db.execute('SELECT metadata_json,corpus_json FROM layout_metadata WHERE id=1').fetchone()
        meta = json.loads(meta)
        if meta['schemaVersion'] != 1 or meta['font'] != 'madina' or meta['column'] != 'dk_v2':
            raise ValueError('Expected a version 1 Madina layout snapshot')
        if hashlib.sha256(payload.encode()).hexdigest() != meta['corpusSha256']:
            raise ValueError('Snapshot corpus checksum mismatch')
        g, full = geometry(dict(pageLayout=meta['geometry'], **meta['shaping']))
        constraints = meta['constraints']
        interline = meta['interline']
        limit = interline['exceptionalLimit'] if interline['enabled'] else 0
        if constraints['adaptive_interline'] != interline['enabled'] or (
                limit and limit != constraints['interline_limit']):
            raise ValueError('Inconsistent adaptive interline settings')
        common = dict(fontFingerprint=meta['fontFingerprint'])
        name = args.name or 'optimized'
        rows = measured_rows(db, 'optimized', 'optimized_layout', g, limit)
        pages = layout_pages(rows, source, g, full, {})
        layouts = [(name, meta['id'], pages, dict(**common, constraints=constraints, interline=interline))]
        if name == 'optimized':
            ref = measured_rows(db, 'v4', 'qpc_v4_layout', g, 0)
            original = layout_pages(ref, source, g, full, {})
            layouts.append(('v4', 'qpc_v4_layout', original, common))
        if any(list(map(len, pages)) != [8, 8] + [15] * 602 for _, _, pages, _ in layouts):
            raise ValueError('Expected a 604-page Madina layout')
    return source, g, layouts, json.loads(payload)


def original_layout(args, source):
    _, table, name = EDITIONS[args.font]
    profile = json.loads((HERE/'original-layouts.json').read_text())
    profile['pageLayout'].update(profile['geometryOverrides'].get(args.font, {}))
    g, full = geometry(profile)
    overrides = json.loads(args.overrides.read_text()) if args.overrides else profile['overrides']
    with closing(sqlite3.connect(args.database.resolve().as_uri() + '?mode=ro', uri=True)) as db:
        rows = db.execute('SELECT page,line,type,is_centered,range_start,range_end '
                          f'FROM {table} ORDER BY page,line').fetchall()

    # Use the original reader's widths independently of the database's
    # is_centered flag. Keep both so that no alignment information is lost.
    for page, ratios in profile['lineRatios'][args.font].items():
        for line, ratio in ratios.items():
            slot = overrides.setdefault(f'{page}:{line}', {})
            slot.setdefault('widthRatio', ratio)
    centered = [[p, l] for p, l, kind, center, _, _ in rows if kind == 'ayah' and center]
    pages = layout_pages(((*row, None, 0, 0) for row in rows), source, g, full, overrides)
    return g, [(name, table, pages, dict(centeredAyahLines=centered))]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run', nargs='?', type=Path, help='Self-contained Madina layout.sqlite or its directory')
    parser.add_argument('--font', choices=EDITIONS, default='madina')
    parser.add_argument('--database', type=Path)
    parser.add_argument('--exporter', type=Path)
    parser.add_argument('--output', type=Path, help='Output directory for this font')
    parser.add_argument('--overrides', type=Path)
    parser.add_argument('--name', help='Name for an alternate Madina optimization')
    args = parser.parse_args()
    if not args.run and not (args.database and args.exporter):
        parser.error('Original editions require --database and --exporter')
    if args.run and args.overrides:
        parser.error('Optimized layouts already contain all measured widths and gaps')
    if args.run and args.font != 'madina':
        parser.error('Only Madina accepts an optimizer run')
    if args.name is not None and (not args.run or args.name.lower() in ('corpus', 'v2', 'v4') or
                                  not args.name.replace('-', '_').isidentifier()):
        parser.error('Use --name with an optimizer run and a name other than corpus, v2 or v4')

    if args.run:
        source, g, layouts, corpus = madina_layouts(args)
    else:
        source = words(args.database, args.font)
        g, layouts = original_layout(args, source)
        corpus = export_text(args.database, args.font, args.exporter)
    corpus = web_corpus(source, corpus)
    output = args.output or SERVICES/args.font
    output.mkdir(parents=True, exist_ok=True)
    corpus_path = output/'corpus.json'
    if corpus_path.exists():
        if json.loads(corpus_path.read_text(encoding='utf-8')) != corpus:
            raise ValueError('Corpus changed. Refresh compatible text or regenerate all layouts in a fresh directory.')
    else:
        corpus_path.write_bytes(corpus_bytes(corpus))

    for name, layout_id, rows, details in layouts:
        info = dict(id=layout_id, corpus=corpus['id'], structureFingerprint=corpus['structureFingerprint'],
                    geometry=g, **details)
        (output/f'{name}.json').write_text(encode(info)[:-1] + ',"pages":[\n' +
                                           ',\n'.join(map(encode, rows)) + '\n]}\n', encoding='utf-8')
        print(f'{name}: {len(rows)} pages, {sum(map(len, rows))} lines, {len(source)} words')


if __name__ == '__main__':
    main()
