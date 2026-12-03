#!/usr/bin/env python3
"""Offline audit/merge and strictly bounded execution of sealed Explorer plans."""
import argparse
from contextlib import contextmanager, nullcontext
import datetime as dt
import fcntl
import hashlib
import json
import math
import os
from pathlib import Path
import time

from opening_stats import (Collector, Stop, Transport, atomic, canonical, cohort, digest,
                           load, manifest, normalize)

ROOT = Path(__file__).resolve().parents[1]
STATES = {'PENDING', 'CACHED', 'COMPLETE', 'BLOCKED', 'INVALID'}


def sha_file(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def load_plan(path, catalog=ROOT / 'frontend/src/openings/data.json'):
    path = Path(path)
    plan = load(path / 'plan.json')
    meta = {k: v for k, v in plan.items() if k != 'planId'}
    encoded = json.dumps(meta, separators=(',', ':'), ensure_ascii=False) + '\n'
    if plan['schemaVersion'] != 1 or plan['planId'] != 'plan-' + digest(encoded) or plan['catalog']['dataSha256'] != sha_file(catalog):
        raise Stop('Plan/catalog identity mismatch')
    if sha_file(path / 'graph.json') != plan['graphSha256']:
        raise Stop('Graph checksum mismatch')
    graph = load(path / 'graph.json')
    keys = [row['positionKey'] for row in graph]
    if keys != sorted(set(keys)) or len(keys) != plan['catalog']['positions']:
        raise Stop('Invalid graph identities')
    required = {row['positionKey']: row['catalogMoves'] for row in graph if row['catalogMoves']}
    if len(required) != plan['requiredPositions'] or len(graph) - len(required) != plan['terminalPositions'] or sum(len(row['catalogMoves']) for row in graph) != plan['catalog']['transitions']:
        raise Stop('Incomplete graph totals')
    positions, batches = [], []
    for number, entry in enumerate(plan['batches']):
        name = f'batch-{number:04d}.json'
        if entry['file'] != name or sha_file(path / name) != entry['sha256']:
            raise Stop('Batch checksum mismatch')
        batch = manifest(path / name)
        if batch['catalog'] != plan['catalog'] or len(batch['positions']) != entry['positions']:
            raise Stop('Batch catalog mismatch')
        if number < len(plan['batches']) - 1 and len(batch['positions']) != 20:
            raise Stop('Unexpected batch boundary')
        batches.append(batch['positions'])
        positions.extend(batch['positions'])
    actual = [p['positionKey'] for p in positions]
    if actual != sorted(required) or any(p['catalogMoves'] != required[p['positionKey']] for p in positions):
        raise Stop('Missing/duplicate required position or move')
    return plan, positions, batches


def dataset(cache, dataset_id, catalog_hash):
    if dataset_id != 'stats-' + dataset_id[6:] or len(dataset_id) != 70 or any(c not in '0123456789abcdef' for c in dataset_id[6:]):
        raise Stop('Invalid dataset ID')
    config = load(Path(cache) / dataset_id / 'dataset.json')
    expected = cohort(config['source'], config['label'], config['since'], config['until'],
                      config['speeds'], config['ratings'], config['movesLimit'], catalog_hash)
    if config != expected or dataset_id != 'stats-' + digest(canonical(config)):
        raise Stop('Incompatible dataset/source/filters')
    return config


@contextmanager
def cache_lock(cache):
    # Batch execution only uses an existing DATA-02A cohort/cache.
    with open(Path(cache) / 'collector.lock', 'rb') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Stop('Collector cache lock is busy') from None
        yield


def snapshot(cache, dataset_id, position, config):
    path = Path(cache) / dataset_id / (position['id'] + '.json')
    if not path.exists():
        return None
    value = load(path)
    timestamp = dt.datetime.fromisoformat(value['fetchedAt'])
    if timestamp.utcoffset() != dt.timedelta(0):
        raise Stop('Invalid snapshot date')
    body = dict(value['positionCounts'], moves=[dict(m, uci=m['apiUci']) for m in value['moves']])
    valid = normalize(body, position, config, dataset_id, value['fetchedAt'])
    if value != valid:
        raise Stop('Invalid cached snapshot')
    return valid


def coverage(position, value):
    moves = {m['uci']: m for m in value['moves']} if value else {}
    outcomes = {uci: ('UNKNOWN' if uci not in moves else 'ZERO' if moves[uci]['total'] == 0 else 'KNOWN') for uci in position['catalogMoves']}
    covered = sum(status != 'UNKNOWN' for status in outcomes.values())
    total = len(outcomes)
    return dict(catalogMoves=total, returnedMoves=len(moves), coveredCatalogMoves=covered,
                missingCatalogMoves=total-covered, coverageFraction=covered/total if total else None,
                fetchedAt=value['fetchedAt'] if value else None, moves=outcomes)


def save_state(path, state):
    payload = {k: v for k, v in state.items() if k != 'stateSha256'}
    atomic(path, dict(payload, stateSha256=digest(canonical(payload))))


def scan(cache, dataset_id, plan, positions, config):
    path = Path(cache) / dataset_id / 'plans' / (plan['planId'] + '.json')
    previous = load(path) if path.exists() else None
    ids = {p['id'] for p in positions}
    if previous is not None:
        payload = {k: v for k, v in previous.items() if k != 'stateSha256'}
        if previous.get('stateSha256') != digest(canonical(payload)):
            raise Stop('Global checkpoint checksum mismatch')
        if previous.get('schemaVersion') != 1 or previous.get('planId') != plan['planId'] or previous.get('datasetId') != dataset_id or set(previous['positions']) != ids or any(row['status'] not in STATES for row in previous['positions'].values()):
            raise Stop('Invalid/incompatible global checkpoint')
    state = dict(schemaVersion=1, planId=plan['planId'], datasetId=dataset_id, positions={})
    values = {}
    for position in positions:
        old = previous['positions'][position['id']]['status'] if previous else None
        try:
            value = snapshot(cache, dataset_id, position, config)
            if value is not None:
                values[position['id']] = value
                status = 'COMPLETE' if old == 'COMPLETE' else 'CACHED'
            else:
                status = 'BLOCKED' if old == 'BLOCKED' else 'PENDING'
        except (Stop, ValueError, TypeError, KeyError, AttributeError):
            status, value = 'INVALID', None
        state['positions'][position['id']] = dict(status=status, **coverage(position, value))
    return path, state, values


def summary(plan, state, values, batches):
    rows = list(state['positions'].values())
    statuses = {status: sum(row['status'] == status for row in rows) for status in sorted(STATES)}
    covered = sum(row['coveredCatalogMoves'] for row in rows)
    moves = plan['catalog']['transitions']
    average_bytes = sum(len((canonical(v) + '\n').encode()) for v in values.values()) / len(values) if values else None
    return dict(planId=plan['planId'], datasetId=state['datasetId'], totalPositions=plan['catalog']['positions'],
                requiredPositions=plan['requiredPositions'], terminalPositions=plan['terminalPositions'],
                batches=len(batches), completeBatches=sum(all(p['id'] in values for p in batch) for batch in batches),
                states=statuses, cachedPositions=len(values), potentialRequests=plan['requiredPositions']-len(values),
                returnedMoves=sum(len(value['moves']) for value in values.values()), catalogMoves=moves,
                coveredCatalogMoves=covered, missingCatalogMoves=moves-covered, coverageFraction=covered/moves if moves else None,
                estimates=dict(assumption='2s minimum spacing; no latency/retry/cooldown; snapshot mean from valid cache only',
                               cachedMeanSnapshotBytes=average_bytes,
                               fullSnapshotBytes=round(average_bytes * plan['requiredPositions']) if average_bytes else None,
                               remainingMinimumSpacingSeconds=max(0, plan['requiredPositions']-len(values)-1)*2))


def run(cache, dataset_id, plan_dir, position_limit, attempt_budget, execute=False,
        transport=None, clock=time.time, sleep=time.sleep, catalog=ROOT / 'frontend/src/openings/data.json', report=None,
        lock_held=False, before_attempt=None, after_response=None, snapshot_committed=None):
    if type(position_limit) is not int or not 1 <= position_limit <= 5 or type(attempt_budget) is not int or not 1 <= attempt_budget <= 15:
        raise Stop('Pilot limits: positions 1..5, attempts 1..15')
    plan, positions, batches = load_plan(plan_dir, catalog)
    with (nullcontext() if lock_held else cache_lock(cache)):
        rate_path = Path(cache) / 'rate.json'
        if rate_path.exists():
            rate = load(rate_path)
            timestamp = rate.get('nextRequestAt')
            if set(rate) != {'nextRequestAt'} or type(timestamp) not in (int, float) or not math.isfinite(timestamp) or timestamp < 0:
                raise Stop('Invalid shared rate state')
        config = dataset(cache, dataset_id, plan['catalog']['dataSha256'])
        state_path, state, values = scan(cache, dataset_id, plan, positions, config)
        if report is not None:
            save_state(report, state)
        result = summary(plan, state, values, batches)
        result.update(status='INVALID' if any(row['status'] == 'INVALID' for row in state['positions'].values()) else 'DRY_RUN', requests=0, newPositions=0)
        if not execute:
            return result
        save_state(state_path, state)
        if any(row['status'] == 'INVALID' for row in state['positions'].values()):
            result['status'] = 'INVALID'
            return result
        collector = Collector(cache, config, transport, clock, sleep, attempt_budget=attempt_budget,
                              before_attempt=before_attempt, after_response=after_response)
        pending = [p for p in positions if p['id'] not in values][:position_limit]
        current = None
        try:
            for current in pending:
                if collector.transport is None:
                    token = os.environ.get('LICHESS_API_TOKEN')
                    if not token:
                        raise Stop('Authorization unavailable')
                    collector.transport = Transport(token)
                value = normalize(collector.fetch(current), current, config, dataset_id,
                                  dt.datetime.fromtimestamp(clock(), dt.timezone.utc).isoformat())
                # Successful snapshots are the recovery source of truth, not the progress journal.
                atomic(Path(cache) / dataset_id / (current['id'] + '.json'), value)
                if snapshot_committed:
                    snapshot_committed(current, value)
                values[current['id']] = value
                state['positions'][current['id']] = dict(status='COMPLETE', **coverage(current, value))
                result['newPositions'] += 1
                save_state(state_path, state)
            result['status'] = 'COMPLETE' if len(values) == len(positions) else 'LIMIT_REACHED'
        except KeyboardInterrupt:
            if current and current['id'] not in values:
                state['positions'][current['id']]['status'] = 'BLOCKED'
            result['status'] = 'INTERRUPTED'
        except (Stop, OSError, ValueError, KeyError, TypeError, AttributeError) as error:
            reasons = {'HTTP attempt budget exhausted': 'ATTEMPT_BUDGET',
                       'HTTP 429: cooldown persisted; run stopped': 'RATE_LIMIT',
                       'HTTP 401: authorization denied; no retry': 'AUTH_401',
                       'HTTP 403: authorization denied; no retry': 'AUTH_403',
                       'Authorization unavailable': 'AUTH_MISSING',
                       'Network/server error: retry budget exhausted': 'RETRY_BUDGET'}
            result['stopReason'] = reasons.get(str(error), 'VALIDATION_OR_IO')
            if current and current['id'] not in values:
                state['positions'][current['id']]['status'] = 'BLOCKED'
            result['status'] = 'BLOCKED'
        finally:
            result.update(summary(plan, state, values, batches))
            result['requests'] = collector.requests
            save_state(state_path, state)
        return result


def aggregate(cache, dataset_id, plan_dir, output, catalog=ROOT / 'frontend/src/openings/data.json'):
    plan, positions, batches = load_plan(plan_dir, catalog)
    output = Path(output).resolve()
    cache = Path(cache).resolve()
    if output == cache or cache in output.parents or output in cache.parents:
        raise Stop('Aggregate output must not overwrite cache')
    with cache_lock(cache):
        config = dataset(cache, dataset_id, plan['catalog']['dataSha256'])
        _, state, values = scan(cache, dataset_id, plan, positions, config)
        if any(row['status'] == 'INVALID' for row in state['positions'].values()):
            raise Stop('Invalid snapshots: aggregate not published')
        public_config = {key: config[key] for key in ('source', 'variant', 'since', 'until', 'speeds', 'ratings', 'movesLimit', 'catalogDataSha256')}
        if (output / 'index.json').exists():
            previous = load(output / 'index.json')
            if previous.get('kind') != 'opening-statistics-shards' or previous.get('planId') != plan['planId'] or previous.get('datasetId') != dataset_id or previous.get('dataset') != public_config:
                raise Stop('Refusing to replace incompatible aggregate index')
        chunks = []
        for number, batch in enumerate(batches):
            if not all(p['id'] in values for p in batch):
                continue
            rows = []
            totals = dict(positions=len(batch), returnedMoves=0, catalogMoves=0, coveredCatalogMoves=0, missingCatalogMoves=0)
            for position in batch:
                value = values[position['id']]
                rows.append(dict(positionKey=value['positionKey'], fetchedAt=value['fetchedAt'], positionCounts=value['positionCounts'],
                                 moves=[{key: move[key] for key in ('uci', 'white', 'draws', 'black', 'total')} for move in value['moves']]))
                cov = coverage(position, value)
                for key in ('returnedMoves', 'catalogMoves', 'coveredCatalogMoves', 'missingCatalogMoves'):
                    totals[key] += cov[key]
            chunk = dict(schemaVersion=1, datasetId=dataset_id,
                         dataset={key: config[key] for key in ('source', 'variant', 'since', 'until', 'speeds', 'ratings', 'movesLimit', 'catalogDataSha256')},
                         coverage=totals, positions=rows)
            content_hash = digest(canonical(chunk) + '\n')
            name = f'batch-{number:04d}-{content_hash}.json'
            atomic(output / name, chunk)
            chunks.append(dict(file=name, sha256=content_hash, positions=[p['id'] for p in batch],
                               positionKeys=[p['positionKey'] for p in batch], coverage=totals))
        index = dict(schemaVersion=1, kind='opening-statistics-shards', planId=plan['planId'], datasetId=dataset_id,
                     dataset={key: config[key] for key in ('source', 'variant', 'since', 'until', 'speeds', 'ratings', 'movesLimit', 'catalogDataSha256')},
                     progress=summary(plan, state, values, batches), exportedPositions=sum(c['coverage']['positions'] for c in chunks), chunks=chunks)
        atomic(output / 'index.json', index)
        return index


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['run', 'aggregate'])
    parser.add_argument('--plan', default=str(ROOT / '.local-data/stats-batch-plan'))
    parser.add_argument('--cache', default=str(ROOT / '.local-data/opening-stats'))
    parser.add_argument('--dataset-id', required=True)
    parser.add_argument('--position-limit', type=int)
    parser.add_argument('--attempt-budget', type=int)
    parser.add_argument('--execute', action='store_true')
    parser.add_argument('--report')
    parser.add_argument('--output', default=str(ROOT / '.local-data/stats-batch-aggregate'))
    args = parser.parse_args()
    try:
        cache = Path(args.cache).resolve()
        if ROOT / '.git' == cache or ROOT / 'frontend' == cache or ROOT / '.git' in cache.parents or ROOT / 'frontend' in cache.parents:
            raise Stop('Unsafe cache path')
        if args.action == 'aggregate':
            output = Path(args.output).resolve()
            if ROOT / '.local-data' not in output.parents or output == cache or cache in output.parents or output in cache.parents or args.execute:
                raise Stop('Aggregate output must be separate local data')
            value = aggregate(cache, args.dataset_id, args.plan, output)
            print(canonical(dict(status='AGGREGATED_OFFLINE', exportedPositions=value['exportedPositions'], **value['progress'])))
            return 0
        report = Path(args.report).resolve() if args.report else None
        if report and (ROOT / '.local-data' not in report.parents or cache == report or cache in report.parents):
            raise Stop('Audit report must be separate local data')
        value = run(cache, args.dataset_id, args.plan, args.position_limit, args.attempt_budget, args.execute, report=report)
        print(canonical(value))
        return 130 if value['status'] == 'INTERRUPTED' else 2 if value['status'] in ('BLOCKED', 'INVALID') else 0
    except (Stop, OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        print('{"status":"BLOCKED","reason":"Invalid, incompatible or unavailable local plan/cache; inspect offline"}')
        return 2
    except KeyboardInterrupt:
        print('{"status":"INTERRUPTED"}')
        return 130


if __name__ == '__main__':
    raise SystemExit(main())
