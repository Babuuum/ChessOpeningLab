#!/usr/bin/env python3
"""Bounded, sequential Opening Explorer collector; standard library only."""
import argparse
import datetime as dt
import fcntl
import hashlib
from http.client import HTTPException
import json
import os
from pathlib import Path
import re
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from email.utils import parsedate_to_datetime

SCHEMA = 1
MAX_POSITIONS = 20
MAX_BODY = 2 * 1024 * 1024


class Stop(Exception):
    """Safe public diagnostic, never includes transport bodies or credentials."""


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def atomic(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix='.pending-')
    try:
        with os.fdopen(fd, 'w') as stream:
            stream.write(canonical(value) + '\n')
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
        directory_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory_fd)
        finally:
            os.close(directory_fd)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def load(path):
    try:
        return json.loads(Path(path).read_text())
    except (ValueError, OSError):
        raise Stop('Invalid local JSON; restore or inspect cache offline') from None


def count(value):
    if type(value) is not int or not 0 <= value <= 9007199254740991:
        raise Stop('Invalid count')
    return value


def counts(value):
    try:
        result = {k: count(value[k]) for k in ('white', 'draws', 'black')}
    except (KeyError, TypeError):
        raise Stop('Missing counts') from None
    result['total'] = count(sum(result.values()))
    return result


def percentages(value):
    total = value['total']
    return {k: 100 * value[k] / total if total else None for k in ('white', 'draws', 'black')}


def cohort(source, label, since, until, speeds, ratings, moves, catalog_sha, origin='network'):
    for date in (since, until):
        if not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])', date):
            raise Stop('Period must use YYYY-MM')
    if since > until or source not in ('lichess', 'masters') or not 1 <= moves <= 64:
        raise Stop('Invalid cohort')
    if not re.fullmatch(r'[A-Za-z0-9._-]{1,80}', label):
        raise Stop('Invalid dataset label')
    allowed_speeds = {'ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'}
    if not set(speeds) <= allowed_speeds or not set(ratings) <= {0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500}:
        raise Stop('Unsupported filter')
    if source == 'masters' and (speeds or ratings):
        raise Stop('Masters does not support speed/rating filters')
    if source == 'lichess' and (not speeds or not ratings):
        raise Stop('Explicit Lichess buckets required')
    return dict(schemaVersion=SCHEMA, source=source, label=label, origin=origin,
                variant='standard', since=since, until=until, speeds=sorted(set(speeds)),
                ratings=sorted(set(ratings)), movesLimit=moves, catalogDataSha256=catalog_sha)


def manifest(path):
    value = load(path)
    try:
        positions = value['positions']
        if value['schemaVersion'] != SCHEMA or not 1 <= len(positions) <= MAX_POSITIONS:
            raise Stop('Manifest must contain 1..20 positions')
        seen = set()
        for position in positions:
            key = position['positionKey']
            if len(key.split()) != 4 or position['fen'] != key + ' 0 1' or position['id'] != 'position-' + digest(key):
                raise Stop('Invalid position identity')
            if position['id'] in seen:
                raise Stop('Duplicate position (transposition)')
            seen.add(position['id'])
            if not set(position['catalogMoves']) <= position['legalMoves'].keys():
                raise Stop('Catalog move is not legal')
            aliases = set()
            for uci, move in position['legalMoves'].items():
                if not re.fullmatch(r'[a-h][1-8][a-h][1-8][qrbn]?', uci) or not move['san'] or uci not in move['apiUcis']:
                    raise Stop('Invalid move manifest')
                for alias in move['apiUcis']:
                    if alias in aliases:
                        raise Stop('Ambiguous move encoding')
                    aliases.add(alias)
    except (KeyError, TypeError, AttributeError):
        raise Stop('Invalid manifest') from None
    return value


def normalize(body, position, config, dataset_id, fetched):
    try:
        overall = counts(body)
        raw_moves = body['moves']
        if not isinstance(raw_moves, list) or len(raw_moves) > config['movesLimit']:
            raise Stop('Invalid move list')
        aliases = {alias: (uci, move['san']) for uci, move in position['legalMoves'].items() for alias in move['apiUcis']}
        moves, seen = [], set()
        for raw in raw_moves:
            api_uci = raw['uci']
            if api_uci not in aliases:
                raise Stop('Response contains an unrecognized legal move')
            uci, san = aliases[api_uci]
            if raw['san'] != san or uci in seen:
                raise Stop('Invalid SAN or duplicate move')
            seen.add(uci)
            moves.append(dict(uci=uci, apiUci=api_uci, san=san, **counts(raw)))
        return dict(schemaVersion=SCHEMA, datasetId=dataset_id, positionId=position['id'],
                    positionKey=position['positionKey'], fetchedAt=fetched, source=config['source'],
                    filters={k: config[k] for k in ('variant', 'since', 'until', 'speeds', 'ratings')},
                    positionCounts=overall,
                    moves=sorted(moves, key=lambda m: m['uci']),
                    coverage=dict(completeness='unknown', catalogMoves=len(position['catalogMoves']),
                                  returnedCatalogMoves=len(set(position['catalogMoves']) & seen),
                                  missingCatalogMoves=sorted(set(position['catalogMoves']) - seen)))
    except (KeyError, TypeError, AttributeError):
        raise Stop('Invalid Explorer response') from None


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Transport:
    def __init__(self, token, timeout=20):
        if not re.fullmatch(r'[A-Za-z0-9_]{1,4096}', token):
            raise Stop('Invalid token format')
        self.token = token
        self.timeout = timeout
        self.opener = urllib.request.build_opener(NoRedirect())

    def get(self, source, params):
        request = urllib.request.Request('https://explorer.lichess.org/' + source + '?' + urllib.parse.urlencode(params),
                                        headers={'Authorization': 'Bearer ' + self.token,
                                                 'User-Agent': 'ChessOpeningLab-DATA02A/1.0 (local research pilot)',
                                                 'Accept': 'application/json'})
        try:
            with self.opener.open(request, timeout=self.timeout() if callable(self.timeout) else self.timeout) as response:
                raw = response.read(MAX_BODY + 1)
                if len(raw) > MAX_BODY or response.headers.get_content_type() != 'application/json':
                    raise Stop('Invalid HTTP payload')
                try:
                    return response.status, dict(response.headers), json.loads(raw)
                except (ValueError, RecursionError):
                    raise Stop('Invalid response JSON') from None
        except urllib.error.HTTPError as error:
            result = error.code, dict(error.headers), None
            error.close()
            return result
        except (urllib.error.URLError, OSError, TimeoutError, HTTPException):
            return 0, {}, None


def retry_after(headers, now):
    value = next((v for k, v in headers.items() if k.lower() == 'retry-after'), '')
    try:
        delay = float(value)
    except (ValueError, TypeError):
        try:
            delay = parsedate_to_datetime(value).timestamp() - now
        except (ValueError, TypeError, OverflowError):
            delay = 60
    return max(60, delay) if delay < float('inf') else 60


class Collector:
    def __init__(self, root, config, transport=None, clock=time.time, sleep=time.sleep, attempt_budget=None, before_attempt=None, after_response=None):
        self.root, self.config, self.transport = Path(root), config, transport
        self.clock, self.sleep = clock, sleep
        self.dataset_id = 'stats-' + digest(canonical(config))
        self.directory = self.root / self.dataset_id
        self.requests = 0
        self.attempt_budget = attempt_budget
        self.before_attempt, self.after_response = before_attempt, after_response

    def fetch(self, position):
        if ((self.root / 'collection-policy.json').exists() or (self.root / 'collection-control.json').exists()) and self.before_attempt is None:
            raise Stop('Managed cache requires collection controller')
        params = dict(fen=position['fen'], since=self.config['since'], until=self.config['until'],
                      moves=self.config['movesLimit'], topGames=0)
        if self.config['source'] == 'lichess':
            params.update(variant='standard', speeds=','.join(self.config['speeds']),
                          ratings=','.join(map(str, self.config['ratings'])), recentGames=0)
        for attempt in range(3):
            if self.attempt_budget is not None and self.requests >= self.attempt_budget:
                raise Stop('HTTP attempt budget exhausted')
            state = load(self.root / 'rate.json') if (self.root / 'rate.json').exists() else {}
            delay = max(0, state.get('nextRequestAt', 0) - self.clock())
            if delay:
                self.sleep(delay)
            if self.before_attempt:
                self.before_attempt(position)
            atomic(self.root / 'rate.json', {'nextRequestAt': self.clock() + 2})
            self.requests += 1
            status, headers, body = self.transport.get(self.config['source'], params)
            if status == 200:
                if self.after_response: self.after_response(position, status)
                return body
            if status == 429:
                atomic(self.root / 'rate.json', {'nextRequestAt': self.clock() + retry_after(headers, self.clock())})
                if self.after_response: self.after_response(position, status)
                raise Stop('HTTP 429: cooldown persisted; run stopped')
            if status in (401, 403):
                if self.after_response: self.after_response(position, status)
                raise Stop(f'HTTP {status}: authorization denied; no retry')
            if status == 0 or 500 <= status <= 599:
                atomic(self.root / 'rate.json', {'nextRequestAt': self.clock() + 2 ** (attempt + 2)})
                if self.after_response: self.after_response(position, status)
                if attempt < 2:
                    continue
                raise Stop('Network/server error: retry budget exhausted')
            if self.after_response: self.after_response(position, status)
            raise Stop(f'HTTP {status}: request stopped')
        raise Stop('Retry budget exhausted')

    def run(self, positions, limit):
        if not 1 <= limit <= MAX_POSITIONS:
            raise Stop('Limit must be 1..20')
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        with open(self.root / 'collector.lock', 'a', opener=lambda p, f: os.open(p, f, 0o600)) as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise Stop('Another collector owns this cache') from None
            self.directory.mkdir(exist_ok=True, mode=0o700)
            meta = self.directory / 'dataset.json'
            if meta.exists() and load(meta) != self.config:
                raise Stop('Dataset metadata mismatch')
            atomic(meta, self.config)
            summary = dict(datasetId=self.dataset_id, origin=self.config['origin'], planned=min(limit, len(positions)),
                           completed=0, cacheHits=0, requests=0, returnedMoves=0, coveredCatalogMoves=0,
                           catalogMoves=0, snapshotBytes=0, status='RUNNING')
            started = self.clock()
            try:
                for position in positions[:limit]:
                    target = self.directory / (position['id'] + '.json')
                    if target.exists():
                        snapshot = load(target)
                        # Revalidate consumed fields, identity and derived coverage on every cache hit.
                        body = dict(snapshot['positionCounts'], moves=[dict(m, uci=m['apiUci']) for m in snapshot['moves']])
                        expected = normalize(body, position, self.config, self.dataset_id, snapshot['fetchedAt'])
                        if snapshot != expected:
                            raise Stop('Invalid cached snapshot')
                        summary['cacheHits'] += 1
                    else:
                        if self.transport is None:
                            raise Stop('LICHESS_API_TOKEN is required for uncached positions')
                        snapshot = normalize(self.fetch(position), position, self.config, self.dataset_id,
                                             dt.datetime.fromtimestamp(self.clock(), dt.timezone.utc).isoformat())
                        atomic(target, snapshot)
                    summary['completed'] += 1
                    summary['returnedMoves'] += len(snapshot['moves'])
                    summary['coveredCatalogMoves'] += snapshot['coverage']['returnedCatalogMoves']
                    summary['catalogMoves'] += snapshot['coverage']['catalogMoves']
                    summary['snapshotBytes'] += target.stat().st_size
                    atomic(self.directory / 'checkpoint.json', summary)
                summary['status'] = 'COMPLETE'
            except (Stop, KeyboardInterrupt, OSError, KeyError, TypeError, ValueError):
                summary['status'] = 'INTERRUPTED_OR_BLOCKED'
                raise
            finally:
                summary['requests'] = self.requests
                summary['elapsedSeconds'] = round(self.clock() - started, 3)
                atomic(self.directory / 'checkpoint.json', summary)
            return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', required=True)
    parser.add_argument('--cache', default='.local-data/opening-stats')
    parser.add_argument('--limit', type=int, required=True)
    parser.add_argument('--dataset', required=True)
    parser.add_argument('--source', choices=['lichess', 'masters'], default='lichess')
    parser.add_argument('--since', required=True)
    parser.add_argument('--until', required=True)
    parser.add_argument('--speeds', default='')
    parser.add_argument('--ratings', default='')
    parser.add_argument('--moves', type=int, default=12)
    args = parser.parse_args()
    try:
        data = manifest(args.manifest)
        cache = Path(args.cache).resolve()
        repo = Path(__file__).resolve().parents[1]
        if cache == repo or any(cache == repo / name or repo / name in cache.parents for name in ('frontend', '.git')):
            raise Stop('Cache must be outside frontend/Git internals')
        try:
            ratings = [int(x) for x in args.ratings.split(',') if x]
        except ValueError:
            raise Stop('Ratings must be numeric buckets') from None
        config = cohort(args.source, args.dataset, args.since, args.until,
                        [x for x in args.speeds.split(',') if x], ratings, args.moves, data['catalog']['dataSha256'])
        token = os.environ.get('LICHESS_API_TOKEN')
        collector = Collector(cache, config, Transport(token) if token else None)
        print(canonical(collector.run(data['positions'], args.limit)))
        return 0
    except Stop as error:
        print(canonical({'status': 'BLOCKED', 'reason': str(error)}))
        return 2
    except KeyboardInterrupt:
        print('{"status":"INTERRUPTED"}')
        return 130
    except (OSError, KeyError, TypeError, ValueError):
        print('{"status":"BLOCKED","reason":"Local I/O or malformed state; inspect offline"}')
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
