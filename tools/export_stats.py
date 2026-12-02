#!/usr/bin/env python3
"""Offline, read-only cache export to an explicitly local frontend artifact."""
import argparse
import datetime as dt
import fcntl
import json
from pathlib import Path

from opening_stats import Stop, atomic, canonical, cohort, digest, load, manifest, normalize


def export(cache, manifest_path, dataset_id, catalog_path):
    data = manifest(manifest_path)
    catalog_hash = digest(Path(catalog_path).read_text())
    if data['catalog']['dataSha256'] != catalog_hash:
        raise Stop('Manifest/catalog checksum mismatch')
    if not dataset_id.startswith('stats-') or len(dataset_id) != 70 or any(c not in '0123456789abcdef' for c in dataset_id[6:]):
        raise Stop('Invalid dataset ID')
    directory = Path(cache) / dataset_id
    # Existing collector lock only: the source cache is never created/modified.
    with open(Path(cache) / 'collector.lock', 'rb') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        config = load(directory / 'dataset.json')
        expected = cohort(config['source'], config['label'], config['since'], config['until'],
                          config['speeds'], config['ratings'], config['movesLimit'], catalog_hash)
        if config != expected or dataset_id != 'stats-' + digest(canonical(config)):
            raise Stop('Only matching normalized network datasets can be exported')
        positions = []
        coverage = dict(positions=0, returnedMoves=0, catalogMoves=0, coveredCatalogMoves=0, missingCatalogMoves=0)
        for position in data['positions']:
            snapshot = load(directory / (position['id'] + '.json'))
            timestamp = dt.datetime.fromisoformat(snapshot['fetchedAt'])
            if timestamp.utcoffset() != dt.timedelta(0):
                raise Stop('Expected UTC fetch date')
            body = dict(snapshot['positionCounts'], moves=[dict(m, uci=m['apiUci']) for m in snapshot['moves']])
            valid = normalize(body, position, config, dataset_id, snapshot['fetchedAt'])
            if snapshot != valid:
                raise Stop('Invalid snapshot identity, filters, counts or coverage')
            # Explicit whitelist. No raw HTTP data, labels, player data, token or API headers.
            positions.append(dict(positionKey=valid['positionKey'], fetchedAt=valid['fetchedAt'],
                                  positionCounts=valid['positionCounts'],
                                  moves=[{key: move[key] for key in ('uci', 'white', 'draws', 'black', 'total')}
                                         for move in valid['moves']]))
            coverage['positions'] += 1
            coverage['returnedMoves'] += len(valid['moves'])
            coverage['catalogMoves'] += valid['coverage']['catalogMoves']
            coverage['coveredCatalogMoves'] += valid['coverage']['returnedCatalogMoves']
            coverage['missingCatalogMoves'] += len(valid['coverage']['missingCatalogMoves'])
        return dict(schemaVersion=1, datasetId=dataset_id,
                    dataset={key: config[key] for key in ('source', 'variant', 'since', 'until', 'speeds', 'ratings', 'movesLimit', 'catalogDataSha256')},
                    coverage=coverage, positions=positions)


def main():
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', default=str(root / '.local-data/opening-stats'))
    parser.add_argument('--manifest', default=str(root / '.local-data/stats-pilot.json'))
    parser.add_argument('--dataset-id', required=True)
    args = parser.parse_args()
    try:
        value = export(args.cache, args.manifest, args.dataset_id, root / 'frontend/src/openings/data.json')
        target = root / 'frontend/src/statistics/pilot.generated.json'
        atomic(target, value)
        print(canonical(dict(status='EXPORTED_LOCAL_ONLY', **value['coverage'], bytes=target.stat().st_size)))
        return 0
    except (Stop, OSError, KeyError, TypeError, ValueError, AttributeError):
        # Do not echo arbitrary cache content/exception text.
        print(json.dumps({'status': 'BLOCKED', 'reason': 'Invalid, incomplete, locked or unavailable cache; no export written'}))
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
