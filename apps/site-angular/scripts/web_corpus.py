"""Native text export and stable identities shared by generation and text-only refresh."""
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile

SERVICES = Path(__file__).resolve().parent.parent/'src/app/services'
# Native text column, original SQLite layout and web layout filename.
EDITIONS = {
    'madina': ('dk_v2', 'qpc_v2_layout', 'v2'),
    'oldmadina': ('dk_v1', 'qpc_v1_layout', 'v1'),
    'indopak': ('dk_indopak', 'indopak_15_lines_layout', 'original'),
}


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def digest(value):
    return hashlib.sha256(encode(value).encode()).hexdigest()


def words(path, font):
    with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as db:
        return db.execute('SELECT word_number_all,surah_number,ayah_number,word_number,is_ayah_marker,'
                          f'{EDITIONS[font][0]} FROM words ORDER BY word_number_all').fetchall()


def structure_fingerprint(source):
    # Exclude the spelling. The five identity fields must stay in the same order.
    for index, row in enumerate(source, 1):
        if row[0] != index or any(type(x) is not int for x in row[:5]) or row[4] not in (0, 1):
            raise ValueError(f'Invalid database word identity at position {index}')
    return digest([row[:5] for row in source])


def export_text(database, font, exporter):
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory)/'corpus.json'
        subprocess.run([exporter, '--database', database, '--column', EDITIONS[font][0],
                        '--output', path], check=True)
        return json.loads(path.read_text(encoding='utf-8'))


def text_id(corpus):
    headings = {key: corpus[key] for key in ('titles', 'basmalas')}
    return digest([headings, corpus['words']])


def web_corpus(source, text):
    tokens = text['words']
    if len(tokens) != len(source) or len(text['titles']) != 114 or len(text['basmalas']) != 114:
        raise ValueError('Native export is incomplete')
    if sum(row[4] for row in source) != 6236:
        raise ValueError('Incomplete verse markers')
    for row, token in zip(source, tokens):
        # Old Madina 38:24 puts a sajda sign before the marker.
        if not token or token.count('۝') != row[4]:
            raise ValueError(f'Invalid text or verse marker at word {row[0]}')
    return dict(id=text_id(text), structureFingerprint=structure_fingerprint(source), **text)


def corpus_bytes(corpus):
    header = {key: value for key, value in corpus.items() if key != 'words'}
    tokens = corpus['words']
    groups = [encode(tokens[i:i+16])[1:-1] for i in range(0, len(tokens), 16)]
    return (encode(header)[:-1] + ',"words":[\n' + ',\n'.join(groups) + '\n]}\n').encode()
