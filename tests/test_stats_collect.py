"""COLLECT C1..C6: fake transport/clock, private temp cache, real signals/process crashes."""
import importlib
import json
from pathlib import Path
import os
import signal
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
c = importlib.import_module('stats_collect')
b = importlib.import_module('stats_batch')
s = importlib.import_module('opening_stats')
sys.path.pop(0)
from test_stats_batch import Fake, generate


class Clock:
    def __init__(self): self.now, self.ticks = 1796299200, 0
    def time(self): return self.now
    def mono(self): return self.ticks
    def sleep(self, seconds): self.now += seconds; self.ticks += seconds


class CollectionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.shared = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.shared.cleanup)
        cls.catalog = Path(cls.shared.name) / 'catalog.json'
        source = json.loads((ROOT / 'frontend/src/openings/data.json').read_text())
        moves = max(source['openings'], key=lambda row: len(row['moves']))['moves'][:24]
        cls.catalog.write_text(json.dumps(dict(source=source['source'], openings=[dict(moves=moves)])))
        cls.plan_dir = Path(cls.shared.name) / 'plan'
        generate(cls.catalog, cls.plan_dir)
        cls.plan, cls.positions, _ = b.load_plan(cls.plan_dir, cls.catalog)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.cache = Path(self.temp.name) / 'cache'
        self.cache.mkdir()
        (self.cache / 'collector.lock').touch()
        self.config = s.cohort('lichess', 'controller-test', '2025-01', '2025-12', ['rapid'], [1600], 12, b.sha_file(self.catalog))
        self.dataset_id = 'stats-' + s.digest(s.canonical(self.config))
        s.atomic(self.cache / self.dataset_id / 'dataset.json', self.config)
        self.profile = s.load(ROOT / 'tools/statistics-policy.example.json')
        self.clock = Clock()
        self.fake = Fake(self.positions)

    def controller(self, dataset_id=None, init=False, **policy_changes):
        profile = dict(self.profile, **policy_changes) if init else None
        ctrl = c.Controller(self.cache, dataset_id or self.dataset_id, self.plan_dir, catalog=self.catalog,
                            profile=profile, clock=self.clock.time, monotonic=self.clock.mono, sleep=self.clock.sleep)
        if init:
            ctrl.init()
            self.clock.sleep(86400)  # Legacy-day spending is unknown until the next UTC day.
        return ctrl

    def execute(self, ctrl=None, **kwargs):
        return (ctrl or self.controller()).execute(transport=self.fake, **kwargs)

    def state(self): return c.unseal(self.cache / 'collection-control.json')

    def test_initialization_day_is_closed_and_missing_policy_guard_blocks(self):
        ctrl = c.Controller(self.cache, self.dataset_id, self.plan_dir, catalog=self.catalog, profile=self.profile,
                            clock=self.clock.time, monotonic=self.clock.mono, sleep=self.clock.sleep)
        ctrl.init()
        result = ctrl.execute(transport=self.fake)
        self.assertEqual((result['stopReason'], result['run']['attempts']), ('BOOTSTRAP_DAY', 0))
        self.assertFalse(self.fake.calls)
        ctrl.guard_path.unlink()
        with self.assertRaises(s.Stop): self.execute()
        with self.assertRaises(s.Stop): self.controller(init=True)

    def test_offline_status_without_token_is_read_only(self):
        before = {p: p.read_bytes() for p in self.cache.rglob('*') if p.is_file()}
        with patch.dict(os.environ, {}, clear=True):
            value = self.controller().status()
        self.assertFalse(value['initialized'])
        self.assertEqual(value['progress']['potentialRequests'], 24)
        self.assertEqual(before, {p: p.read_bytes() for p in self.cache.rglob('*') if p.is_file()})
        self.assertFalse(self.fake.calls)

    def test_new_positions_run_budget_and_persistent_resume(self):
        self.controller(init=True)
        first = self.execute(positions=2)
        self.assertEqual((len(first['run']['completed']), first['run']['attempts'], first['stopReason']), (2, 2, 'RUN_POSITIONS'))
        old = {fen for _, fen in self.fake.calls}
        self.fake = Fake(self.positions)
        self.clock.sleep(3)  # Existing global spacing survives process restart.
        second = self.execute(positions=1)
        self.assertEqual(second['attemptsToday'], 3)
        self.assertEqual(second['progress']['cachedPositions'], 3)
        self.assertNotIn(self.fake.calls[0][1], old)
        self.assertEqual(c.day(self.clock.time()), second['asOf'][:10])

    def test_daily_positions_cannot_reset_on_restart_or_cli_flags(self):
        self.controller(init=True, datasetDailyPositions=2)
        first = self.execute()
        self.assertEqual((len(first['run']['completed']), first['stopReason']), (2, 'DAY_POSITIONS'))
        self.fake = Fake(self.positions)
        second = self.execute()
        self.assertEqual((second['run']['attempts'], second['dailyRemaining']['datasetPositions']), (0, 0))
        with self.assertRaises(s.Stop): self.execute(positions=6)
        changed = c.Controller(self.cache, self.dataset_id, self.plan_dir, catalog=self.catalog, profile=dict(self.profile, datasetDailyPositions=100))
        with self.assertRaises(s.Stop): changed.status()
        with self.assertRaises(s.Stop): self.controller(init=True)
        self.assertFalse(self.fake.calls)

    def test_global_budget_shared_across_cohorts(self):
        self.controller(init=True, globalDailyPositions=1)
        self.execute()
        config = dict(self.config, label='other')
        other = 'stats-' + s.digest(s.canonical(config))
        s.atomic(self.cache / other / 'dataset.json', config)
        self.fake = Fake(self.positions)
        value = self.execute(self.controller(dataset_id=other))
        self.assertEqual((value['stopReason'], value['run']['attempts']), ('GLOBAL_DAY_POSITIONS', 0))
        self.assertFalse(self.fake.calls)

    def test_attempts_include_retries_and_persist(self):
        self.controller(init=True, globalDailyAttempts=2)
        self.fake = Fake(self.positions, [(503, {}, None), (0, {}, None)])
        first = self.execute()
        self.assertEqual((first['attemptsToday'], first['run']['attempts'], first['failuresToday']), (2, 2, 2))
        self.fake = Fake(self.positions)
        second = self.execute()
        self.assertEqual((second['run']['attempts'], second['stopReason']), (0, 'GLOBAL_DAY_ATTEMPTS'))

    def test_utc_rollover_and_clock_rollback(self):
        self.controller(init=True, globalDailyPositions=1)
        self.execute()
        self.clock.sleep(86400)
        next_day = self.execute()
        self.assertEqual((next_day['attemptsToday'], len(next_day['run']['completed'])), (1, 1))
        self.assertEqual(len(self.state()['days']), 2)
        self.clock.now -= 100
        with self.assertRaises(c.Limit): self.execute()

    def test_run_attempt_failure_and_time_limits(self):
        self.controller(init=True)
        self.fake = Fake(self.positions, [(503, {}, None), (503, {}, None)])
        value = self.execute(attempts=1)
        self.assertEqual(value['run']['attempts'], 1)
        self.assertEqual(value['stopReason'], 'ATTEMPT_BUDGET')
        self.clock.sleep(5)
        self.fake = Fake(self.positions, [(503, {}, None)])
        value = self.execute(failures=1)
        self.assertEqual((value['run']['attempts'], value['stopReason']), (1, 'RUN_FAILURES'))
        self.clock.sleep(5)
        self.fake = Fake(self.positions, [(503, {}, None)])
        value = self.execute(seconds=3)
        self.assertEqual(value['stopReason'], 'RUN_TIME')
        self.assertLessEqual(value['run']['attempts'], 1)

    def test_auth_failures_and_429_stop_and_preserve_cooldown(self):
        self.controller(init=True)
        for status, category in [(401, 'AUTH_401'), (403, 'AUTH_403'), (429, 'RATE_LIMIT')]:
            self.clock.sleep(3)
            self.fake = Fake(self.positions, [(status, {'Retry-After': '120'}, {'token': 'SECRET_CANARY'})])
            value = self.execute()
            self.assertEqual((value['run']['attempts'], value['stopReason']), (1, category))
        self.fake = Fake(self.positions)
        value = self.execute()
        self.assertEqual((value['run']['attempts'], value['stopReason']), (0, 'COOLDOWN'))
        self.assertTrue(value['cooldownActive'])
        self.assertNotIn('SECRET_CANARY', s.canonical(value) + (self.cache / 'collection-control.json').read_text())
        self.clock.sleep(121)
        self.assertFalse(self.controller().status()['cooldownActive'])

    def test_daily_failure_limit_persists(self):
        self.controller(init=True, globalDailyFailures=1)
        self.fake = Fake(self.positions, [(0, {}, None)])
        first = self.execute()
        self.assertEqual((first['run']['attempts'], first['stopReason']), (1, 'GLOBAL_DAY_FAILURES'))
        self.fake = Fake(self.positions)
        self.assertEqual(self.execute()['run']['attempts'], 0)

    def test_multiple_internal_batches_remain_at_most_five(self):
        self.controller(init=True, maxRunPositions=7)
        original = b.run
        with patch.object(b, 'run', wraps=original) as wrapped:
            value = self.execute(positions=7)
        self.assertEqual(len(value['run']['completed']), 7)
        self.assertEqual([call.args[3] for call in wrapped.call_args_list], [5, 2])

    def test_unmanaged_collectors_are_blocked_after_init(self):
        self.controller(init=True)
        result = b.run(self.cache, self.dataset_id, self.plan_dir, 1, 2, True, self.fake,
                       self.clock.time, self.clock.sleep, self.catalog)
        self.assertEqual((result['status'], result['requests']), ('BLOCKED', 0))
        self.assertFalse(self.fake.calls)

    def test_init_partial_or_deleted_ledger_fails_closed(self):
        ctrl = self.controller(init=True)
        ctrl.path.unlink()
        with self.assertRaises(s.Stop): self.controller(init=True)
        with self.assertRaises(s.Stop): self.execute()
        self.assertFalse(self.fake.calls)

    def test_corrupt_state_snapshot_catalog_and_dataset(self):
        ctrl = self.controller(init=True)
        self.execute(positions=1)
        before = ctrl.path.read_bytes()
        ctrl.path.write_text('{broken')
        with self.assertRaises(s.Stop): self.execute()
        self.assertEqual(ctrl.path.read_text(), '{broken')
        ctrl.path.write_bytes(before)
        snap = next((self.cache / self.dataset_id).glob('position-*.json'))
        snap.write_text('{broken')
        with self.assertRaises(s.Stop): self.execute()
        snap.unlink()
        s.atomic(self.cache / self.dataset_id / 'dataset.json', dict(self.config, ratings=[1800]))
        with self.assertRaises(s.Stop): self.execute()
        s.atomic(self.cache / self.dataset_id / 'dataset.json', self.config)
        other = Path(self.temp.name) / 'changed-catalog.json'
        other.write_text('{}')
        changed = c.Controller(self.cache, self.dataset_id, self.plan_dir, catalog=other)
        with self.assertRaises(s.Stop): changed.status()

    def test_real_signals_persist_and_restore_handlers(self):
        self.controller(init=True)
        for sig in (signal.SIGINT, signal.SIGTERM):
            # Fresh isolated ledger per signal; an uncertain attempt must not be auto-reset.
            if sig == signal.SIGTERM:
                self.setUp()  # A separate temporary cache; never clear a live reservation.
            ctrl = self.controller(init=True) if sig == signal.SIGTERM else self.controller()
            class Signalling:
                def get(self, source, params): signal.raise_signal(sig)
            previous = signal.getsignal(sig)
            with ctrl.signals(): result = ctrl.execute(transport=Signalling())
            self.assertEqual(result['stopReason'], 'SIGTERM' if sig == signal.SIGTERM else 'SIGINT')
            self.assertEqual(result['run']['attempts'], 1)
            self.assertTrue(result['recoveryRequired'])
            self.assertEqual(signal.getsignal(sig), previous)
            with b.cache_lock(self.cache): pass

    def test_uncertain_attempt_blocks_restart_even_another_dataset(self):
        self.controller(init=True)
        class Crash(BaseException): pass
        class Transport:
            def get(self, source, params): raise Crash()
        with self.assertRaises(Crash): self.controller().execute(transport=Transport())
        self.fake = Fake(self.positions)
        with self.assertRaises(c.Limit): self.execute()
        self.assertEqual(self.state()['lastError'], 'UNCERTAIN_ATTEMPT')
        self.assertFalse(self.fake.calls)
        self.assertEqual(self.controller().status()['attemptsToday'], 1)
        config = dict(self.config, label='other-after-crash')
        other = 'stats-' + s.digest(s.canonical(config))
        s.atomic(self.cache / other / 'dataset.json', config)
        changed = self.controller(dataset_id=other)
        with self.assertRaises(c.Limit): self.execute(changed)
        self.assertEqual(changed.status()['pendingRecovery']['datasetId'], self.dataset_id)
        self.assertFalse(self.fake.calls)

    def test_actual_process_crash_after_snapshot_before_journal(self):
        self.controller(init=True)
        script = """
import os,sys
from stats_collect import Controller
from test_stats_batch import Fake
from stats_batch import load_plan
plan, positions, batches = load_plan(sys.argv[3], sys.argv[4])
c = Controller(sys.argv[1], sys.argv[2], sys.argv[3], catalog=sys.argv[4], clock=lambda: float(sys.argv[5]))
c.committed = lambda *args: os._exit(77)
c.execute(transport=Fake(positions), positions=1)
"""
        env = dict(os.environ, PYTHONPATH=str(ROOT / 'tools') + os.pathsep + str(ROOT / 'tests'))
        child = subprocess.run([sys.executable, '-B', '-c', script, str(self.cache), self.dataset_id, str(self.plan_dir), str(self.catalog), str(self.clock.now)], env=env, capture_output=True)
        self.assertEqual(child.returncode, 77, child.stderr)
        # Align fake clock with the real child timestamp before conservative recovery.
        self.clock.now = self.state()['lastSeenAt'] + 2
        committed = self.state()['inFlight']['positionId']
        result = self.execute(positions=1)
        self.assertEqual(result['progress']['cachedPositions'], 2)
        self.assertNotEqual(self.fake.calls[0][1], next(p['fen'] for p in self.positions if p['id'] == committed))
        self.assertIn('RECOVERED_SNAPSHOT', [r['stopReason'] for r in self.state()['runs'].values()])

    def test_read_only_status_during_lock_and_token_file(self):
        self.controller(init=True)
        self.execute(positions=1)
        before = {p: p.read_bytes() for p in self.cache.rglob('*') if p.is_file()}
        with b.cache_lock(self.cache): result = self.controller().status()
        self.assertTrue(result['cacheBusy'])
        self.assertEqual(before, {p: p.read_bytes() for p in self.cache.rglob('*') if p.is_file()})
        token = Path(self.temp.name) / 'credential'
        token.write_text('SECRET_CANARY\n'); token.chmod(0o600)
        self.assertEqual(c.credential(token), 'SECRET_CANARY')
        token.chmod(0o644)
        with self.assertRaises(s.Stop): c.credential(token)

    def test_utc_midnight_completion_is_reserved_on_both_days(self):
        import datetime as dt
        self.clock.now = dt.datetime(2026, 12, 3, 23, 59, 59, tzinfo=dt.timezone.utc).timestamp()
        self.controller(init=True, globalDailyPositions=1)
        underlying = self.fake
        clock = self.clock
        class Crossing:
            def get(self, source, params):
                clock.sleep(2)
                return underlying.get(source, params)
        result = self.controller().execute(transport=Crossing(), positions=1)
        self.assertEqual((result['attemptsToday'], result['positionsReservedToday']), (0, 1))
        self.assertEqual(len(self.state()['days']), 2)
        self.assertEqual(self.execute()['run']['attempts'], 0)

    def test_hard_deadline_interrupts_a_blocked_transport(self):
        import time
        ctrl = self.controller(init=True)
        class Blocked:
            def get(self, source, params): time.sleep(10)
        started = time.monotonic()
        with ctrl.signals(): result = ctrl.execute(transport=Blocked(), seconds=1)
        self.assertLess(time.monotonic() - started, 3)
        self.assertEqual(result['stopReason'], 'RUN_TIME')
        self.assertTrue(result['recoveryRequired'])

    def test_latest_run_uses_durable_sequence_not_sorted_uuid_keys(self):
        from types import SimpleNamespace
        self.controller(init=True)
        with patch.object(c.uuid, 'uuid4', side_effect=[SimpleNamespace(hex='f'*32), SimpleNamespace(hex='0'*32)]):
            self.execute(positions=1)
            self.clock.sleep(3)
            value = self.execute(positions=2)
        self.assertEqual(value['lastRun']['newPositions'], 2)
        self.assertEqual(value['lastRun']['attempts'], 2)
        self.assertEqual(self.controller().status()['lastRun']['newPositions'], 2)

    def test_complete_cache_needs_no_token_and_no_daily_spend(self):
        from test_stats_batch import body
        self.controller(init=True)
        for p in self.positions:
            s.atomic(self.cache / self.dataset_id / (p['id'] + '.json'), s.normalize(body(p), p, self.config, self.dataset_id, c.iso(self.clock.now)))
        with patch.dict(os.environ, {}, clear=True):
            value = self.controller().execute()
            again = self.controller().execute()
        self.assertEqual(value['stopReason'], 'COMPLETE')
        self.assertEqual((value['run']['attempts'], again['run']['attempts'], again['attemptsToday']), (0, 0, 0))
        self.assertEqual(again['progress']['cachedPositions'], 24)

    def test_two_controller_processes_share_lock_and_no_spend(self):
        self.controller(init=True)
        script = "import fcntl,sys; f=open(sys.argv[1], 'rb'); fcntl.flock(f, fcntl.LOCK_EX); print('LOCKED', flush=True); input()"
        before = (self.cache / 'collection-control.json').read_bytes()
        with subprocess.Popen([sys.executable, '-c', script, str(self.cache / 'collector.lock')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as child:
            try:
                self.assertEqual(child.stdout.readline().strip(), 'LOCKED')
                with self.assertRaises(s.Stop): self.execute()
                self.assertTrue(self.controller().status()['cacheBusy'])
            finally: child.communicate('release\n')
        self.assertEqual(before, (self.cache / 'collection-control.json').read_bytes())
        self.assertFalse(self.fake.calls)

    def test_systemd_templates_have_no_secret_or_automatic_retry(self):
        import configparser
        parser = configparser.ConfigParser(interpolation=None)
        parser.read(ROOT / 'tools/systemd/chessopening-stats.service.example')
        service = parser['Service']
        self.assertEqual(service['Type'], 'oneshot')
        self.assertEqual(service['Restart'], 'no')
        self.assertEqual(service['KillSignal'], 'SIGTERM')
        self.assertIn('--credential-file=%d/lichess-token', service['ExecStart'])
        self.assertNotIn('EnvironmentFile', service)
        self.assertNotIn('SECRET_CANARY', s.canonical(dict(service)))
        parser.read(ROOT / 'tools/systemd/chessopening-stats.timer.example')
        self.assertEqual(parser['Timer']['Persistent'], 'false')
        self.assertIn('UTC', parser['Timer']['OnCalendar'])

    def test_hard_deadline_also_bounds_preflight_without_starting_http(self):
        import time
        ctrl = self.controller(init=True)
        with patch.object(ctrl, 'audit', side_effect=lambda: time.sleep(10)):
            with self.assertRaises(KeyboardInterrupt):
                with ctrl.signals(seconds=1): ctrl.execute(transport=self.fake, seconds=1)
        self.assertEqual(ctrl.reason, 'RUN_TIME')
        self.assertFalse(self.fake.calls)
        self.assertFalse(self.state()['runs'])
        with b.cache_lock(self.cache): pass

    def test_transport_timeout_is_bounded_by_remaining_time(self):
        ctrl = self.controller(init=True)
        class Response:
            status = 200
            def __init__(self, value):
                from email.message import Message
                self.headers = Message(); self.headers['Content-Type'] = 'application/json'
                self.value = value
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, size): return json.dumps(self.value).encode()
        from test_stats_batch import body
        first = self.positions[0]
        with patch.object(s.urllib.request.OpenerDirector, 'open', return_value=Response(body(first))) as opened:
            result = ctrl.execute(positions=1, seconds=3, token=lambda: 'SECRET_CANARY')
        self.assertEqual(result['run']['attempts'], 1)
        self.assertLessEqual(opened.call_args.kwargs['timeout'], 3)
        self.assertNotIn('SECRET_CANARY', (self.cache / 'collection-control.json').read_text())


if __name__ == '__main__': unittest.main()
