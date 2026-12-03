#!/usr/bin/env python3
"""Finite collection controller. Default run/status are offline; no scheduler installation."""
import argparse
from contextlib import contextmanager
import datetime as dt
import json
import math
import os
from pathlib import Path
import re
import signal
import stat
import time
import uuid

import stats_batch as batch
from opening_stats import Stop, Transport, atomic, canonical, digest, load

ROOT = Path(__file__).resolve().parents[1]
POLICY_KEYS = {'maxRunPositions', 'maxRunAttempts', 'maxRunSeconds', 'maxRunFailures',
               'datasetDailyPositions', 'datasetDailyAttempts', 'datasetDailyFailures',
               'globalDailyPositions', 'globalDailyAttempts', 'globalDailyFailures'}
ERRORS = {'AUTH_401', 'AUTH_403', 'RATE_LIMIT', 'NETWORK', 'HTTP_5XX', 'HTTP_4XX',
          'VALIDATION_OR_IO', 'UNCERTAIN_ATTEMPT', 'HTTP_OTHER'}
REASONS = ERRORS | {'COMPLETE', 'RUN_POSITIONS', 'RUN_ATTEMPTS', 'RUN_TIME', 'RUN_FAILURES',
                    'DAY_POSITIONS', 'DAY_ATTEMPTS', 'DAY_FAILURES', 'GLOBAL_DAY_POSITIONS',
                    'GLOBAL_DAY_ATTEMPTS', 'GLOBAL_DAY_FAILURES', 'COOLDOWN', 'CLOCK_ROLLBACK',
                    'AUTH_MISSING', 'AUTH_CONFIG', 'INVALID_CACHE', 'RECOVERED_IDLE',
                    'RECOVERED_SNAPSHOT', 'SIGINT', 'SIGTERM', 'INTERRUPTED', 'ATTEMPT_BUDGET', 'RETRY_BUDGET', 'BOOTSTRAP_DAY'}


def iso(value):
    return dt.datetime.fromtimestamp(value, dt.timezone.utc).isoformat()


def day(value):
    return iso(value)[:10]


def natural(value):
    return type(value) is int and value >= 0


def policy(value):
    if not isinstance(value, dict) or set(value) != POLICY_KEYS or any(not natural(v) or not v for v in value.values()):
        raise Stop('Invalid collection policy')
    return value


def seal(value):
    return dict(value, sha256=digest(canonical(value)))


def unseal(path):
    value = load(path)
    payload = {k: v for k, v in value.items() if k != 'sha256'}
    if value.get('sha256') != digest(canonical(payload)):
        raise Stop('Collection checksum mismatch')
    return payload


def identity(value, prefix):
    return isinstance(value, str) and re.fullmatch(prefix + r'[a-f0-9]{64}', value)


def validate_state(value, guard):
    expected = {'schemaVersion', 'guardSha256', 'days', 'runs', 'activeRun', 'inFlight',
                'lastSeenAt', 'lastSuccessAt', 'lastError'}
    if set(value) != expected or value['schemaVersion'] != 1 or value['guardSha256'] != digest(canonical(guard)):
        raise Stop('Incompatible collection journal')
    if type(value['lastSeenAt']) not in (int, float) or not math.isfinite(value['lastSeenAt']) or value['lastSeenAt'] < 0:
        raise Stop('Invalid journal clock')
    if value['lastError'] is not None and value['lastError'] not in ERRORS:
        raise Stop('Invalid error category')
    attempts = 0
    for date, counters in value['days'].items():
        if dt.date.fromisoformat(date).isoformat() != date or set(counters) != {'attempts', 'positions', 'failures', 'datasets'}:
            raise Stop('Invalid day journal')
        if not natural(counters['attempts']) or not natural(counters['failures']):
            raise Stop('Invalid day counters')
        all_positions, total = set(), 0
        for dataset_id, row in counters['datasets'].items():
            if not identity(dataset_id, 'stats-') or set(row) != {'attempts', 'positions', 'failures'} or not natural(row['attempts']) or not natural(row['failures']):
                raise Stop('Invalid dataset counters')
            if len(set(row['positions'])) != len(row['positions']) or any(not identity(p, 'position-') for p in row['positions']):
                raise Stop('Invalid position reservations')
            all_positions.update(dataset_id + ':' + p for p in row['positions'])
            total += row['attempts']
        if len(set(counters['positions'])) != len(counters['positions']) or set(counters['positions']) != all_positions or total != counters['attempts'] or sum(r['failures'] for r in counters['datasets'].values()) != counters['failures']:
            raise Stop('Inconsistent global counters')
        attempts += counters['attempts']
    run_attempts = 0
    for run_id, run in value['runs'].items():
        if set(run) != {'planId', 'datasetId', 'startedAt', 'endedAt', 'attempts', 'completed', 'cachedPositions', 'errors', 'stopReason', 'remaining', 'coverage', 'limits', 'lastError', 'lastSuccessfulAt', 'sequence'}:
            raise Stop('Invalid run fields')
        if not natural(run['sequence']) or run['sequence'] < 1: raise Stop('Invalid run sequence')
        if any(not natural(run[k]) for k in ('cachedPositions', 'remaining', 'coverage')) or set(run['limits']) != {'positions', 'attempts', 'seconds', 'failures'} or any(not natural(v) or not v for v in run['limits'].values()):
            raise Stop('Invalid run limits/progress')
        if not re.fullmatch(r'[a-f0-9]{32}', run_id) or not identity(run['datasetId'], 'stats-') or not identity(run['planId'], 'plan-'):
            raise Stop('Invalid run identity')
        if not natural(run['attempts']) or len(set(run['completed'])) != len(run['completed']) or any(not identity(p, 'position-') for p in run['completed']):
            raise Stop('Invalid run counters')
        if run['lastError'] is not None and run['lastError'] not in ERRORS:
            raise Stop('Invalid run error category')
        if run['stopReason'] is not None and run['stopReason'] not in REASONS:
            raise Stop('Invalid stop reason')
        if any(k not in ERRORS or not natural(v) for k, v in run['errors'].items()):
            raise Stop('Invalid run errors')
        for timestamp in (run['startedAt'], run['endedAt'], run['lastSuccessfulAt']):
            if timestamp is not None and dt.datetime.fromisoformat(timestamp).utcoffset() != dt.timedelta(0):
                raise Stop('Invalid run date')
        run_attempts += run['attempts']
    if sorted(r['sequence'] for r in value['runs'].values()) != list(range(1, len(value['runs'])+1)):
        raise Stop('Inconsistent run sequence')
    if attempts != run_attempts or (value['activeRun'] is not None and value['activeRun'] not in value['runs']):
        raise Stop('Inconsistent attempt ledger')
    flight = value['inFlight']
    if flight is not None:
        if set(flight) != {'runId', 'datasetId', 'planId', 'positionId', 'reservedAt', 'phase', 'errorCounted'} or flight['runId'] not in value['runs'] or flight['phase'] not in {'RESERVED', 'RESPONSE', 'UNCERTAIN'} or type(flight['errorCounted']) is not bool:
            raise Stop('Invalid in-flight reservation')
        run = value['runs'][flight['runId']]
        if flight['datasetId'] != run['datasetId'] or flight['planId'] != run['planId'] or not identity(flight['positionId'], 'position-') or dt.datetime.fromisoformat(flight['reservedAt']).utcoffset() != dt.timedelta(0):
            raise Stop('Invalid in-flight identity')
    if value['lastSuccessAt'] is not None and dt.datetime.fromisoformat(value['lastSuccessAt']).utcoffset() != dt.timedelta(0):
        raise Stop('Invalid success date')
    return value


class Limit(Stop):
    pass


class Controller:
    def __init__(self, cache, dataset_id, plan_dir, *, catalog=ROOT / 'frontend/src/openings/data.json',
                 profile=None, clock=time.time, monotonic=time.monotonic, sleep=time.sleep):
        self.cache, self.dataset_id, self.plan_dir = Path(cache), dataset_id, Path(plan_dir)
        self.catalog, self.profile = catalog, profile
        self.clock, self.monotonic, self.real_sleep = clock, monotonic, sleep
        self.guard_path, self.path = self.cache / 'collection-policy.json', self.cache / 'collection-control.json'
        self.reason, self.run_id = None, None

    def read(self):
        if not self.guard_path.exists() and not self.path.exists():
            self.guard, self.state = None, None
            self.policy = policy(self.profile) if self.profile else None
            return
        self.guard = unseal(self.guard_path)
        if set(self.guard) != {'schemaVersion', 'policy', 'accountingStartedAt', 'firstCollectionDay'} or self.guard['schemaVersion'] != 1:
            raise Stop('Invalid policy guard')
        started = dt.datetime.fromisoformat(self.guard['accountingStartedAt'])
        if started.utcoffset() != dt.timedelta(0) or self.guard['firstCollectionDay'] != (started.date() + dt.timedelta(days=1)).isoformat():
            raise Stop('Invalid accounting boundary')
        self.policy = policy(self.guard['policy'])
        if self.profile is not None and policy(self.profile) != self.policy:
            raise Stop('Persisted policy cannot be overridden by run flags')
        self.state = validate_state(unseal(self.path), self.guard)

    def save(self):
        self.state['lastSeenAt'] = max(self.state['lastSeenAt'], self.clock())
        validate_state(self.state, self.guard)
        atomic(self.path, seal(self.state))

    def init(self):
        with batch.cache_lock(self.cache):
            if self.guard_path.exists() or self.path.exists():
                raise Stop('Collection control already exists; no reset allowed')
            self.policy = policy(self.profile)
            self.guard = dict(schemaVersion=1, policy=self.policy, accountingStartedAt=iso(self.clock()),
                              firstCollectionDay=(dt.datetime.fromtimestamp(self.clock(), dt.timezone.utc).date()+dt.timedelta(days=1)).isoformat())
            # Guard first: a power loss between these writes must block, never reinitialize budgets.
            atomic(self.guard_path, seal(self.guard))
            self.state = dict(schemaVersion=1, guardSha256=digest(canonical(self.guard)), days={}, runs={},
                              activeRun=None, inFlight=None, lastSeenAt=self.clock(), lastSuccessAt=None, lastError=None)
            self.save()
        return {'status': 'INITIALIZED_OFFLINE', 'policy': self.policy}

    def audit(self):
        self.plan, self.positions, self.batches = batch.load_plan(self.plan_dir, self.catalog)
        self.config = batch.dataset(self.cache, self.dataset_id, self.plan['catalog']['dataSha256'])
        rate_path = self.cache / 'rate.json'
        self.rate = load(rate_path) if rate_path.exists() else {'nextRequestAt': 0}
        timestamp = self.rate.get('nextRequestAt')
        if set(self.rate) != {'nextRequestAt'} or type(timestamp) not in (int, float) or not math.isfinite(timestamp) or timestamp < 0:
            raise Stop('Invalid shared rate state')
        self.batch_path, self.batch_state, self.values = batch.scan(self.cache, self.dataset_id, self.plan, self.positions, self.config)
        self.progress = batch.summary(self.plan, self.batch_state, self.values, self.batches)
        if self.progress['states']['INVALID']:
            raise Stop('Invalid snapshot; collection stopped')

    def counters(self, create=False, when=None, dataset_id=None):
        date, dataset_id = day(self.clock() if when is None else when), dataset_id or self.dataset_id
        days = self.state['days'] if self.state else {}
        if create:
            counters = days.setdefault(date, dict(attempts=0, positions=[], failures=0, datasets={}))
            row = counters['datasets'].setdefault(dataset_id, dict(attempts=0, positions=[], failures=0))
        else:
            counters = days.get(date, dict(attempts=0, positions=[], failures=0, datasets={}))
            row = counters['datasets'].get(dataset_id, dict(attempts=0, positions=[], failures=0))
        return counters, row

    def report(self, busy=False):
        self.read()
        self.audit()
        counters, row = self.counters()
        runs = sorted((r for r in self.state['runs'].values() if r['datasetId'] == self.dataset_id), key=lambda r: r['sequence']) if self.state else []
        last = runs[-1] if runs else None
        remaining = self.progress['potentialRequests']
        cap = min(self.policy['datasetDailyPositions'], self.policy['globalDailyPositions']) if self.policy else None
        return dict(schemaVersion=1, status='OFFLINE_STATUS', initialized=self.state is not None,
                    accountingStartedAt=self.guard['accountingStartedAt'] if self.guard else None,
                    firstCollectionDay=self.guard['firstCollectionDay'] if self.guard else None,
                    asOf=iso(self.clock()), utcDay=day(self.clock()), timezone='UTC', cacheBusy=busy, policy=self.policy,
                    clockRollback=bool(self.state and self.clock() < self.state['lastSeenAt']),
                    progress=self.progress, attemptsToday=counters['attempts'], datasetAttemptsToday=row['attempts'],
                    positionsReservedToday=len(counters['positions']), failuresToday=counters['failures'],
                    dailyRemaining=dict(globalAttempts=max(0, self.policy['globalDailyAttempts']-counters['attempts']),
                                        datasetAttempts=max(0, self.policy['datasetDailyAttempts']-row['attempts']),
                                        globalPositions=max(0, self.policy['globalDailyPositions']-len(counters['positions'])),
                                        datasetPositions=max(0, self.policy['datasetDailyPositions']-len(row['positions']))) if self.policy else None,
                    cooldownUntil=self.rate['nextRequestAt'], cooldownActive=self.rate['nextRequestAt'] > self.clock(),
                    lastSuccessfulRequest=max((r['lastSuccessfulAt'] for r in runs if r['lastSuccessfulAt']), default=None),
                    lastError=next((r['lastError'] for r in reversed(runs) if r['lastError']), None),
                    globalLastError=self.state['lastError'] if self.state else None,
                    lastRun=dict(startedAt=last['startedAt'], endedAt=last['endedAt'], attempts=last['attempts'], newPositions=len(last['completed']),
                                 cachedPositions=last['cachedPositions'], errors=last['errors']) if last else None,
                    lastStop=last['stopReason'] if last else None,
                    recoveryRequired=bool(self.state and (self.state['inFlight'] or self.state['activeRun'])),
                    pendingRecovery={k: self.state['inFlight'][k] for k in ('runId', 'datasetId', 'planId', 'positionId', 'reservedAt', 'phase')} if self.state and self.state['inFlight'] else None,
                    forecast=dict(minimumSpacingSeconds=max(0, remaining-1)*2,
                                  idealQuotaDays=math.ceil(remaining/cap) if cap else None,
                                  assumptions='At most daily position cap, one successful attempt/position; ignores retries, latency, manual approval and downtime'))

    def status(self):
        try:
            with batch.cache_lock(self.cache):
                return self.report()
        except Stop as error:
            if str(error) != 'Collector cache lock is busy':
                raise
            # Immutable snapshots + atomic journals may be inspected during a run, never repaired here.
            return self.report(busy=True)

    def fail(self, reason):
        self.reason = reason
        raise Limit(reason)

    def time_left(self):
        left = self.limits['seconds'] - (self.monotonic() - self.started)
        if left <= 0: self.fail('RUN_TIME')
        return left

    def sleep(self, seconds):
        if seconds >= self.time_left(): self.fail('RUN_TIME')
        self.real_sleep(seconds)

    def charge_position(self, position_id, when=None, dataset_id=None):
        dataset_id = dataset_id or self.dataset_id
        counters, row = self.counters(True, when, dataset_id)
        key = dataset_id + ':' + position_id
        if position_id not in row['positions']:
            if len(row['positions']) >= self.policy['datasetDailyPositions']: self.fail('DAY_POSITIONS')
            if len(counters['positions']) >= self.policy['globalDailyPositions']: self.fail('GLOBAL_DAY_POSITIONS')
            row['positions'].append(position_id)
            counters['positions'].append(key)

    def before(self, position):
        self.time_left()
        if self.clock() < self.state['lastSeenAt']: self.fail('CLOCK_ROLLBACK')
        run = self.state['runs'][self.run_id]
        counters, row = self.counters(True)
        if run['attempts'] >= self.limits['attempts']: self.fail('RUN_ATTEMPTS')
        if sum(run['errors'].values()) >= self.limits['failures']: self.fail('RUN_FAILURES')
        for value, maximum, reason in [(counters['attempts'], self.policy['globalDailyAttempts'], 'GLOBAL_DAY_ATTEMPTS'),
                                       (row['attempts'], self.policy['datasetDailyAttempts'], 'DAY_ATTEMPTS'),
                                       (counters['failures'], self.policy['globalDailyFailures'], 'GLOBAL_DAY_FAILURES'),
                                       (row['failures'], self.policy['datasetDailyFailures'], 'DAY_FAILURES')]:
            if value >= maximum: self.fail(reason)
        self.charge_position(position['id'])
        counters['attempts'] += 1
        row['attempts'] += 1
        run['attempts'] += 1
        self.state['inFlight'] = dict(runId=self.run_id, datasetId=self.dataset_id, planId=self.plan['planId'],
                                      positionId=position['id'], reservedAt=iso(self.clock()), phase='RESERVED', errorCounted=False)
        self.save()  # Reserve durably before any socket operation.

    def error(self, category, run_id=None):
        run = self.state['runs'][run_id or self.run_id]
        counters, row = self.counters(True, dataset_id=run['datasetId'])
        counters['failures'] += 1
        row['failures'] += 1
        run['errors'][category] = run['errors'].get(category, 0) + 1
        self.state['lastError'] = category
        run['lastError'] = category

    def after(self, position, status):
        if status == 200:
            self.state['lastSuccessAt'] = iso(self.clock())
            self.state['runs'][self.run_id]['lastSuccessfulAt'] = iso(self.clock())
            self.state['inFlight']['phase'] = 'RESPONSE'
        else:
            category = 'AUTH_401' if status == 401 else 'AUTH_403' if status == 403 else 'RATE_LIMIT' if status == 429 else 'NETWORK' if status == 0 else 'HTTP_5XX' if status >= 500 else 'HTTP_4XX' if 400 <= status < 500 else 'HTTP_OTHER'
            self.error(category)
            self.state['inFlight'] = None
            if status in (401, 403, 429): self.reason = category
        self.save()  # Collector has already persisted the cooldown/backoff.

    def committed(self, position, value):
        flight = self.state['inFlight']
        run = self.state['runs'][flight['runId']]
        # Also charge the completion day if an in-flight request crossed UTC midnight.
        fetched = dt.datetime.fromisoformat(value['fetchedAt']).timestamp()
        self.charge_position(position['id'], fetched, flight['datasetId'])
        run['lastSuccessfulAt'] = run['lastSuccessfulAt'] or value['fetchedAt']
        self.state['lastSuccessAt'] = self.state['lastSuccessAt'] or value['fetchedAt']
        if position['id'] not in run['completed']: run['completed'].append(position['id'])
        self.values[position['id']] = value
        self.batch_state['positions'][position['id']] = dict(status='COMPLETE', **batch.coverage(position, value))
        run['remaining'] = len(self.positions) - len(self.values)
        run['coverage'] = sum(row['coveredCatalogMoves'] for row in self.batch_state['positions'].values())
        self.state['inFlight'] = None
        self.save()

    def recover(self):
        flight = self.state['inFlight']
        if flight:
            value = self.values.get(flight['positionId']) if flight['datasetId'] == self.dataset_id and flight['planId'] == self.plan['planId'] else None
            if value is None or dt.datetime.fromisoformat(value['fetchedAt']) < dt.datetime.fromisoformat(flight['reservedAt']):
                if not flight['errorCounted']:
                    self.error('UNCERTAIN_ATTEMPT', flight['runId'])
                    flight['errorCounted'] = True
                flight['phase'] = 'UNCERTAIN'
                old = self.state['runs'][flight['runId']]
                old['stopReason'], old['endedAt'] = 'UNCERTAIN_ATTEMPT', iso(self.clock())
                self.state['activeRun'] = None
                self.save()
                self.fail('UNCERTAIN_ATTEMPT')
            position = next(p for p in self.positions if p['id'] == flight['positionId'])
            self.committed(position, value)
            self.state['runs'][flight['runId']]['stopReason'] = 'RECOVERED_SNAPSHOT'
        active = self.state['activeRun']
        if active:
            run = self.state['runs'][active]
            run['endedAt'] = iso(self.clock())
            run['stopReason'] = run['stopReason'] or 'RECOVERED_IDLE'
            self.state['activeRun'] = None
            self.save()

    def execute(self, *, positions=None, attempts=None, seconds=None, failures=None, transport=None, token=None):
        self.reason, self.run_id = None, None
        self.started = self.monotonic()
        with batch.cache_lock(self.cache):
            self.read()
            self.audit()  # Always validate rate, batch journal and all snapshots before spending.
            if self.state is None: raise Stop('Initialize durable collection policy before execution')
            if self.clock() < self.state['lastSeenAt']: self.fail('CLOCK_ROLLBACK')
            self.limits = dict(positions=positions or self.policy['maxRunPositions'], attempts=attempts or self.policy['maxRunAttempts'],
                               seconds=seconds or self.policy['maxRunSeconds'], failures=failures or self.policy['maxRunFailures'])
            for key, maximum in [('positions', 'maxRunPositions'), ('attempts', 'maxRunAttempts'), ('seconds', 'maxRunSeconds'), ('failures', 'maxRunFailures')]:
                supplied = locals()[key]
                if supplied is not None and (not natural(supplied) or supplied < 1): raise Stop('Invalid run limit')
                if self.limits[key] > self.policy[maximum]: raise Stop('Cannot raise persisted limits using run flags')
            self.recover()
            self.run_id = uuid.uuid4().hex
            run = dict(planId=self.plan['planId'], datasetId=self.dataset_id, startedAt=iso(self.clock()), endedAt=None,
                       attempts=0, completed=[], cachedPositions=len(self.values), errors={}, stopReason=None,
                       remaining=len(self.positions)-len(self.values), coverage=self.progress['coveredCatalogMoves'], limits=self.limits, lastError=None, lastSuccessfulAt=None, sequence=len(self.state['runs'])+1)
            self.state['runs'][self.run_id] = run
            self.state['activeRun'] = self.run_id
            self.save()
            try:
                if getattr(self, '_signals_enabled', False):
                    signal.setitimer(signal.ITIMER_REAL, self.time_left())
                self.time_left()
                if len(self.values) < len(self.positions) and day(self.clock()) < self.guard['firstCollectionDay']: self.fail('BOOTSTRAP_DAY')
                if len(self.values) < len(self.positions) and self.rate['nextRequestAt'] > self.clock(): self.fail('COOLDOWN')
                if transport is None and len(self.values) < len(self.positions):
                    try:
                        secret = token() if token else os.environ.get('LICHESS_API_TOKEN')
                    except (Stop, OSError, ValueError):
                        self.fail('AUTH_CONFIG')
                    if not secret: self.fail('AUTH_MISSING')
                    try: transport = Transport(secret, timeout=lambda: min(20, self.time_left()))
                    except Stop: self.fail('AUTH_CONFIG')
                while len(self.values) < len(self.positions):
                    self.time_left()
                    if len(run['completed']) >= self.limits['positions']: self.fail('RUN_POSITIONS')
                    if run['attempts'] >= self.limits['attempts']: self.fail('RUN_ATTEMPTS')
                    result = batch.run(self.cache, self.dataset_id, self.plan_dir,
                                       min(5, self.limits['positions']-len(run['completed'])),
                                       min(15, self.limits['attempts']-run['attempts']), True, transport,
                                       self.clock, self.sleep, self.catalog, lock_held=True,
                                       before_attempt=self.before, after_response=self.after, snapshot_committed=self.committed)
                    if result['status'] in {'BLOCKED', 'INVALID', 'INTERRUPTED'}:
                        if not self.reason: self.reason = result.get('stopReason', 'INTERRUPTED' if result['status'] == 'INTERRUPTED' else 'VALIDATION_OR_IO')
                        break
                    if not result['newPositions']: self.fail('VALIDATION_OR_IO')
                if not self.reason: self.reason = 'COMPLETE'
            except Limit:
                pass
            except KeyboardInterrupt:
                self.reason = self.reason or 'SIGINT'
            except (Stop, OSError, ValueError, KeyError, TypeError, AttributeError):
                self.reason = self.reason or 'VALIDATION_OR_IO'
            finally:
                if getattr(self, '_signals_enabled', False): signal.setitimer(signal.ITIMER_REAL, 0)
                if self.state['inFlight'] and self.reason == 'VALIDATION_OR_IO' and not self.state['inFlight']['errorCounted']:
                    self.error('VALIDATION_OR_IO')
                    self.state['inFlight']['errorCounted'] = True
                run['endedAt'], run['stopReason'] = iso(self.clock()), self.reason
                self.state['activeRun'] = None
                self.save()
            report = self.report()
            report.update(status='EXECUTED', runId=self.run_id, run=run, stopReason=self.reason)
            return report

    @contextmanager
    def signals(self, seconds=None):
        self.read()
        duration = self.policy['maxRunSeconds'] if seconds is None and self.policy else seconds if seconds is not None else 120
        if not natural(duration) or duration < 1 or (self.policy and duration > self.policy['maxRunSeconds']):
            raise Stop('Invalid signal deadline')
        def stop(signum, frame):
            self.reason = 'RUN_TIME' if signum == signal.SIGALRM else 'SIGTERM' if signum == signal.SIGTERM else 'SIGINT'
            raise KeyboardInterrupt
        if signal.getitimer(signal.ITIMER_REAL)[0]: raise Stop('Existing process alarm')
        previous = {sig: signal.signal(sig, stop) for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGALRM)}
        self._signals_enabled = True
        signal.setitimer(signal.ITIMER_REAL, duration)
        try: yield
        finally:
            signal.setitimer(signal.ITIMER_REAL, 0)
            self._signals_enabled = False
            for sig, handler in previous.items(): signal.signal(sig, handler)


def credential(path):
    path = Path(path)
    info = path.stat()
    if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077 or info.st_size > 4096:
        raise Stop('Invalid credential file')
    return path.read_text().strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['init', 'run', 'status'])
    parser.add_argument('--cache', default=str(ROOT / '.local-data/opening-stats'))
    parser.add_argument('--plan', default=str(ROOT / '.local-data/stats-batch-plan'))
    parser.add_argument('--dataset-id', required=True)
    parser.add_argument('--policy')
    parser.add_argument('--execute', action='store_true')
    for key in ('positions', 'attempts', 'seconds', 'failures'): parser.add_argument('--' + key, type=int)
    parser.add_argument('--credential-file')
    args = parser.parse_args()
    try:
        cache = Path(args.cache).resolve()
        if cache == ROOT or ROOT / 'frontend' == cache or ROOT / 'frontend' in cache.parents or ROOT / '.git' == cache or ROOT / '.git' in cache.parents:
            raise Stop('Unsafe cache')
        controller = Controller(cache, args.dataset_id, args.plan, profile=load(args.policy) if args.policy else None)
        if args.action == 'init':
            if args.execute or not args.policy: raise Stop('Explicit offline policy file required')
            controller.audit()
            value = controller.init()
        elif args.action == 'run' and args.execute:
            with controller.signals(args.seconds):
                value = controller.execute(positions=args.positions, attempts=args.attempts, seconds=args.seconds, failures=args.failures,
                                           token=(lambda: credential(args.credential_file)) if args.credential_file else None)
        else:
            if args.execute: raise Stop('Status never executes network')
            value = controller.status()
        print(canonical(value))
        reason = value.get('stopReason')
        return 143 if reason == 'SIGTERM' else 130 if reason == 'SIGINT' else 2 if reason in ERRORS | {'AUTH_MISSING', 'AUTH_CONFIG'} else 0
    except (Stop, OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        print('{"schemaVersion":1,"status":"BLOCKED","reason":"Invalid, uncertain, locked or unavailable control/cache state; inspect offline"}')
        return 2
    except KeyboardInterrupt:
        reason = controller.reason if 'controller' in locals() else 'SIGINT'
        print(canonical(dict(schemaVersion=1, status='INTERRUPTED', stopReason=reason)))
        return 0 if reason == 'RUN_TIME' else 143 if reason == 'SIGTERM' else 130


if __name__ == '__main__':
    raise SystemExit(main())
