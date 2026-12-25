"""Refresh native Quran text while preserving the existing web page layouts."""
import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile

from web_corpus import (EDITIONS, SERVICES, corpus_bytes, export_text, structure_fingerprint,
                        text_id, web_corpus, words)


def differences(previous, current, source):
    changes = {}
    for field, kind in [('words', 'word'), ('titles', 'surah_name'), ('basmalas', 'basmallah')]:
        for i, (before, after) in enumerate(zip(previous[field], current[field], strict=True), 1):
            if before == after:
                continue
            item = dict(type=kind, before=before, after=after)
            if kind == 'word':
                index, surah, ayah, number, marker, _ = source[i-1]
                item.update(id=index, surah=surah, ayah=ayah, word=number, marker=bool(marker))
            else:
                item['surah'] = i
            changes[kind, i] = item
    return changes


def affected_lines(layout, source, changes):
    # Walk each layout independently. V2, V4 and the optimizer may put the
    # same word on different pages. Never split a token on display spaces.
    hits = []
    next_word, surah, need_basmala = 1, 0, False
    for page, rows in enumerate(layout['pages'], 1):
        if not rows:
            raise ValueError(f'Empty page {page}')
        for line, row in enumerate(rows, 1):
            if not 2 <= len(row) <= 5 or any(type(n) is not int for n in row[1:]):
                raise ValueError(f'Invalid layout row at {page}:{line}')
            start, end = row[:2]
            if need_basmala:
                if (start, end) != ('basmallah', surah):
                    raise ValueError(f'Expected basmala at {page}:{line}')
                need_basmala = False
                keys = [(start, end)]
            elif start == 'surah_name' and end == surah + 1:
                surah = end
                need_basmala = surah not in (1, 9)
                keys = [(start, end)]
            else:
                if (type(start) is not int or start != next_word or not start <= end <= len(source)
                        or source[start-1][1] != surah or source[end-1][1] != surah):
                    raise ValueError(f'Invalid word range at {page}:{line}')
                next_word = end + 1
                keys = (('word', i) for i in range(start, end+1))
            for key in keys:
                if key in changes:
                    hits.append(dict(page=page, line=line, type=key[0], index=key[1]))
    if next_word != len(source)+1 or surah != 114 or need_basmala:
        raise ValueError('Incomplete word or surah coverage')
    return hits


def plan(directory, font, database, exporter):
    path = directory/'corpus.json'
    previous = json.loads(path.read_bytes())
    if text_id(previous) != previous['id']:
        raise ValueError(f'{font}: existing corpus checksum mismatch')
    source = words(database, font)
    identity = structure_fingerprint(source)
    if previous.get('structureFingerprint') != identity:
        raise ValueError(f'{font}: word identities or verse boundaries differ. Regenerate the layouts.')
    current = web_corpus(source, export_text(database, font, exporter))
    changes = differences(previous, current, source)
    updates = {}
    layouts = {}
    if changes:
        updates[path] = corpus_bytes(current)
    for file in sorted(directory.glob('*.json')):
        if file == path:
            continue
        raw = file.read_bytes()
        layout = json.loads(raw)
        if 'pages' not in layout:
            continue
        if layout.get('corpus') != previous['id'] or layout.get('structureFingerprint') != identity:
            raise ValueError(f'{file}: layout and existing corpus do not match')
        if len(layout['pages']) != (610 if font == 'indopak' else 604):
            raise ValueError(f'{file}: unexpected page count')
        hits = affected_lines(layout, source, changes)
        layouts[file.stem] = dict(id=layout['id'], pages=sorted({h['page'] for h in hits}), hits=hits)
        if changes:
            # Preserve geometry, line breaks, adaptive spacing and file formatting byte-for-byte.
            updated = raw.replace(previous['id'].encode(), current['id'].encode(), 1)
            if json.loads(updated) != {**layout, 'corpus': current['id']}:
                raise ValueError(f'{file}: cannot update corpus reference safely')
            updates[file] = updated
    required = {'v2', 'v4', 'optimized'} if font == 'madina' else {EDITIONS[font][2]}
    if not required.issubset(layouts):
        raise ValueError(f'{font}: missing layouts {sorted(required - layouts.keys())}')
    return updates, dict(column=EDITIONS[font][0], structureFingerprint=identity,
                         before=previous['id'], after=current['id'],
                         changes=list(changes.values()), layouts=layouts)


def replace_files(updates, root):
    # Validate every selected edition first, then stage on the same filesystem.
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        saved = {}
        for i, (path, payload) in enumerate(updates.items()):
            backup = Path(tmp)/f'{i}.old'
            backup.write_bytes(path.read_bytes())
            staged = Path(tmp)/f'{i}.new'
            staged.write_bytes(payload)
            saved[path] = staged, backup
        replaced = []
        try:
            for path, (staged, backup) in saved.items():
                staged.replace(path)
                replaced.append(path)
        except BaseException:
            for path in reversed(replaced):
                saved[path][1].replace(path)
            raise


def refresh(database, exporter, fonts, root, dry_run):
    updates, reports = {}, {}
    # Keep the identity check and all native exports on one consistent SQLite snapshot.
    with tempfile.TemporaryDirectory() as tmp:
        snapshot = Path(tmp)/'source.sqlite'
        with closing(sqlite3.connect(database.resolve().as_uri()+'?mode=ro', uri=True)) as source, \
                closing(sqlite3.connect(snapshot)) as copy:
            source.backup(copy)
        for font in fonts:
            files, reports[font] = plan(root/font, font, snapshot, exporter)
            updates.update(files)
    if updates and not dry_run:
        replace_files(updates, root)
    return reports


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', type=Path, required=True)
    parser.add_argument('--exporter', type=Path, required=True)
    parser.add_argument('--font', choices=[*EDITIONS, 'all'], default='madina')
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--report', type=Path, help='Write details to a new JSON file')
    args = parser.parse_args()
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        if args.report.exists():
            parser.error('Choose a new report filename')
    fonts = EDITIONS if args.font == 'all' else [args.font]
    reports = refresh(args.database, args.exporter, fonts, SERVICES, args.dry_run)
    for font, result in reports.items():
        print(f"{font}: structure verified, {len(result['changes'])} changed text entries")
        for name, layout in result['layouts'].items():
            pages = ', '.join(map(str, layout['pages'])) or 'none'
            print(f'  {name} affected pages: {pages}')
    if args.report:
        with args.report.open('x', encoding='utf-8') as stream:
            json.dump(dict(dryRun=args.dry_run, editions=reports), stream, ensure_ascii=False, indent=2)
            stream.write('\n')
        print(f'Report: {args.report}')
    if args.dry_run:
        print('Dry run. No web files changed.')
    elif any(result['changes'] for result in reports.values()):
        print('Updated web text and references. Review the affected pages for justification and clearance.')
    else:
        print('No web files changed.')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, subprocess.CalledProcessError) as exc:
        sys.exit(f'Corpus refresh failed: {exc}')
