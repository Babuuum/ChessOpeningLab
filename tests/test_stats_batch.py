"""Batch AC B1..B5: isolated synthetic cohorts; all HTTP is mocked."""
import importlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
b = importlib.import_module('stats_batch')
s = importlib.import_module('opening_stats')
sys.path.pop(0)


class Clock:
    def __init__(self): self.now, self.pauses = 1700000000, []
    def time(self): return self.now
    def sleep(self, delay): self.pauses.append(delay); self.now += delay


class Fake:
    def __init__(self, positions, replies=()):
        self.positions = {p['fen']: p for p in positions}
        self.replies, self.calls = list(replies), []
    def get(self, source, params):
        self.calls.append((source, params['fen']))
        if self.replies:
            reply = self.replies.pop(0)
            if isinstance(reply, BaseException): raise reply
            if reply is not None: return reply
        position = self.positions[params['fen']]
        return 200, {}, body(position)


def body(position, zero=False):
    uci = position['catalogMoves'][0]
    return dict(white=20, draws=10, black=10, moves=[dict(uci=uci, san=position['legalMoves'][uci]['san'], white=0 if zero else 2, draws=0 if zero else 1, black=0 if zero else 1)])


def generate(catalog, output):
    script = """
import { planFromData } from './tools/prepare_stats_batches.mjs';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const { files } = planFromData(readFileSync(process.argv[1]));
mkdirSync(process.argv[2]);
for (const [file, content] of files) writeFileSync(process.argv[2] + '/' + file, content);
"""
    subprocess.run(['node', '--input-type=module', '-e', script, str(catalog), str(output)], cwd=ROOT, capture_output=True, check=True)


class BatchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.shared = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.shared.cleanup)
        cls.catalog = Path(cls.shared.name) / 'catalog.json'
        source = json.loads((ROOT / 'frontend/src/openings/data.json').read_text())
        moves = max(source['openings'], key=lambda row: len(row['moves']))['moves'][:24]
        cls.catalog.write_text(json.dumps(dict(source=source['source'], openings=[dict(moves=moves), dict(moves=moves)])))
        cls.plan_dir = Path(cls.shared.name) / 'plan'
        generate(cls.catalog, cls.plan_dir)
        cls.plan, cls.positions, cls.batches = b.load_plan(cls.plan_dir, cls.catalog)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.cache = Path(self.temp.name) / 'cache'
        self.cache.mkdir()
        (self.cache / 'collector.lock').touch()
        self.config = s.cohort('lichess', 'isolated-test', '2025-01', '2025-12', ['rapid'], [1600], 12, b.sha_file(self.catalog))
        self.dataset_id = 'stats-' + s.digest(s.canonical(self.config))
        self.directory = self.cache / self.dataset_id
        s.atomic(self.directory / 'dataset.json', self.config)
        self.clock = Clock()
        self.transport = Fake(self.positions)

    def run_batch(self, execute=True, limit=5, budget=10, **kwargs):
        return b.run(self.cache, self.dataset_id, self.plan_dir, limit, budget, execute,
                     transport=self.transport, clock=self.clock.time, sleep=self.clock.sleep, catalog=self.catalog, **kwargs)

    def seed(self, positions=None):
        for p in positions if positions is not None else self.positions:
            s.atomic(self.directory / (p['id'] + '.json'), s.normalize(body(p), p, self.config, self.dataset_id, '2026-01-01T00:00:00+00:00'))

    def journal(self): return self.directory / 'plans' / (self.plan['planId'] + '.json')

    def test_cross_process_lock(self):
        script = "import fcntl,sys; f=open(sys.argv[1], 'rb'); fcntl.flock(f, fcntl.LOCK_EX); print('LOCKED', flush=True); input()"
        with subprocess.Popen([sys.executable, '-c', script, str(self.cache / 'collector.lock')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as child:
            try:
                self.assertEqual(child.stdout.readline().strip(), 'LOCKED')
                with self.assertRaises(s.Stop): self.run_batch()
                self.assertFalse(self.transport.calls)
            finally:
                child.communicate('release\n')

    def test_missing_auth_and_invalid_attempt_budget(self):
        for budget in (0, 16):
            with self.assertRaises(s.Stop): self.run_batch(budget=budget)
        with patch.dict(b.os.environ, {}, clear=True):
            value = b.run(self.cache, self.dataset_id, self.plan_dir, 1, 2, True, catalog=self.catalog)
        self.assertEqual((value['status'], value['requests'], value['stopReason']), ('BLOCKED', 0, 'AUTH_MISSING'))
        resumed = self.run_batch(execute=False)
        self.assertEqual(resumed['states']['BLOCKED'], 1)

    def test_invalid_rate_state_never_bypasses_cooldown(self):
        for timestamp in ('bad', float('nan'), -1, True):
            s.atomic(self.cache / 'rate.json', {'nextRequestAt': timestamp})
            with self.assertRaises(s.Stop): self.run_batch()
        self.assertFalse(self.transport.calls)

    def test_graph_aliases_batch_boundaries_and_seals(self):
        self.assertEqual((self.plan['requiredPositions'], self.plan['terminalPositions']), (24, 1))
        self.assertEqual([len(batch) for batch in self.batches], [20, 4])
        self.assertEqual(len({p['positionKey'] for p in self.positions}), 24)
        self.assertEqual(sum(len(p['catalogMoves']) for p in self.positions), 24)
        with tempfile.TemporaryDirectory() as directory:
            other = Path(directory) / 'plan'
            generate(self.catalog, other)
            self.assertEqual({p.name: p.read_bytes() for p in self.plan_dir.iterdir()}, {p.name: p.read_bytes() for p in other.iterdir()})

    def test_dry_run_no_http_no_cache_write_and_optional_audit(self):
        before = {p: p.read_bytes() for p in self.cache.rglob('*') if p.is_file()}
        report = Path(self.temp.name) / 'audit.json'
        result = self.run_batch(execute=False, report=report)
        self.assertEqual((result['status'], result['requests'], result['potentialRequests']), ('DRY_RUN', 0, 24))
        self.assertEqual(self.transport.calls, [])
        self.assertEqual(before, {p: p.read_bytes() for p in self.cache.rglob('*') if p.is_file()})
        self.assertEqual(len(s.load(report)['positions']), 24)

    def test_repeat_cached_with_no_auth_or_requests(self):
        self.seed()
        with patch.dict(b.os.environ, {}, clear=True):
            value = self.run_batch()
        self.assertEqual((value['status'], value['requests'], value['cachedPositions']), ('COMPLETE', 0, 24))
        self.assertEqual(value, self.run_batch())

    def test_position_limit_across_batch_boundary(self):
        self.seed(self.positions[:19])
        value = self.run_batch(limit=5, budget=15)
        self.assertEqual((value['requests'], value['newPositions'], value['cachedPositions']), (5, 5, 24))
        self.assertEqual(value['completeBatches'], 2)
        for invalid_limit in (0, 6, 100):
            with self.assertRaises(s.Stop): self.run_batch(limit=invalid_limit)

    def test_attempt_budget_includes_retries_and_all_batches(self):
        self.seed(self.positions[:19])
        self.transport = Fake(self.positions, [(503, {}, None), None])
        value = self.run_batch(budget=2)
        self.assertEqual((value['status'], value['requests'], value['newPositions']), ('BLOCKED', 2, 1))
        self.assertEqual(len(self.transport.calls), 2)
        self.assertEqual(value['states']['BLOCKED'], 1)

    def test_interrupt_resume_snapshot_is_authoritative(self):
        self.transport = Fake(self.positions, [None, KeyboardInterrupt()])
        first = self.run_batch()
        self.assertEqual((first['status'], first['newPositions']), ('INTERRUPTED', 1))
        self.assertEqual(first['states']['BLOCKED'], 1)
        self.transport = Fake(self.positions)
        second = self.run_batch(limit=1)
        self.assertEqual((second['cachedPositions'], second['requests']), (2, 1))
        self.assertEqual(self.transport.calls[0][1], self.positions[1]['fen'])

    def test_crash_after_snapshot_before_checkpoint_recovers(self):
        real_save = b.save_state
        calls = 0
        def fail_once(path, state):
            nonlocal calls
            calls += 1
            if calls == 2: raise OSError('synthetic disk error')
            return real_save(path, state)
        with patch.object(b, 'save_state', side_effect=fail_once):
            value = self.run_batch(limit=1)
        self.assertEqual(value['status'], 'BLOCKED')
        self.transport = Fake(self.positions)
        second = self.run_batch(limit=1)
        self.assertEqual(second['cachedPositions'], 2)
        self.assertNotEqual(self.transport.calls[0][1], self.positions[0]['fen'])

    def test_auth_failures_stop_every_batch_and_do_not_leak(self):
        for code in (401, 403):
            with self.subTest(code=code):
                self.transport = Fake(self.positions, [(code, {}, {'secret': 'SECRET_CANARY'})])
                result = self.run_batch()
                self.assertEqual((result['status'], result['requests'], result['states']['BLOCKED']), ('BLOCKED', 1, 1))
                self.assertNotIn('SECRET_CANARY', s.canonical(result) + self.journal().read_text())

    def test_429_shared_cooldown_across_dataset_and_package(self):
        self.transport = Fake(self.positions, [(429, {'Retry-After': '120'}, None)])
        value = self.run_batch()
        self.assertEqual(value['requests'], 1)
        self.assertEqual(len(self.transport.calls), 1)
        config = dict(self.config, label='other-cohort')
        other = 'stats-' + s.digest(s.canonical(config))
        s.atomic(self.cache / other / 'dataset.json', config)
        transport = Fake(self.positions)
        result = b.run(self.cache, other, self.plan_dir, 1, 2, True, transport, self.clock.time, self.clock.sleep, self.catalog)
        self.assertEqual(result['requests'], 1)
        self.assertEqual(self.clock.pauses, [120])

    def test_network_and_5xx_retry_budget(self):
        self.transport = Fake(self.positions, [(0, {}, None), (503, {}, None), None])
        value = self.run_batch(limit=1, budget=3)
        self.assertEqual((value['newPositions'], value['requests']), (1, 3))
        self.assertEqual(self.clock.pauses, [4, 8])

    def test_global_lock_blocks_all_other_collectors(self):
        with b.cache_lock(self.cache):
            with self.assertRaises(s.Stop): self.run_batch()
            with self.assertRaises(s.Stop): s.Collector(self.cache, self.config).run(self.positions[:1], 1)
            with self.assertRaises(s.Stop): b.aggregate(self.cache, self.dataset_id, self.plan_dir, Path(self.temp.name) / 'out', self.catalog)

    def test_snapshot_corruption_is_invalid_never_redownloaded(self):
        self.seed(self.positions[:1])
        path = self.directory / (self.positions[0]['id'] + '.json')
        path.write_text('{broken')
        value = self.run_batch()
        self.assertEqual((value['status'], value['states']['INVALID'], value['requests']), ('INVALID', 1, 0))
        self.assertEqual(path.read_text(), '{broken')
        self.assertEqual(s.load(self.journal())['positions'][self.positions[0]['id']]['status'], 'INVALID')

    def test_corrupt_checkpoint_is_not_replaced(self):
        self.run_batch(limit=1)
        value = s.load(self.journal())
        value['positions'][self.positions[0]['id']]['coveredCatalogMoves'] = 999
        s.atomic(self.journal(), value)
        before = self.journal().read_bytes()
        with self.assertRaises(s.Stop): self.run_batch()
        self.assertEqual(before, self.journal().read_bytes())

    def test_source_filters_and_plan_corruption_stop_before_http(self):
        s.atomic(self.directory / 'dataset.json', dict(self.config, ratings=[1800]))
        with self.assertRaises(s.Stop): self.run_batch()
        self.assertFalse(self.transport.calls)
        with tempfile.TemporaryDirectory() as directory:
            import shutil
            target = Path(directory) / 'plan'
            shutil.copytree(self.plan_dir, target)
            (target / 'batch-0000.json').write_text('{}')
            with self.assertRaises(s.Stop): b.load_plan(target, self.catalog)

    def test_top_n_unknown_zero_known(self):
        p = dict(self.positions[0])
        p['catalogMoves'] = ['a2a3', 'h2h3', 'g1f3']
        value = dict(moves=[dict(uci='a2a3', total=0), dict(uci='g1f3', total=3)], fetchedAt='date')
        cov = b.coverage(p, value)
        self.assertEqual(cov['moves'], {'a2a3': 'ZERO', 'h2h3': 'UNKNOWN', 'g1f3': 'KNOWN'})
        self.assertEqual((cov['coveredCatalogMoves'], cov['missingCatalogMoves']), (2, 1))
        self.assertAlmostEqual(cov['coverageFraction'], 2/3)

    def test_merge_completed_batches_is_idempotent_and_cache_read_only(self):
        self.seed()
        before = {p: p.read_bytes() for p in self.cache.rglob('*') if p.is_file()}
        output = Path(self.temp.name) / 'aggregate'
        result = b.aggregate(self.cache, self.dataset_id, self.plan_dir, output, self.catalog)
        self.assertEqual((result['exportedPositions'], len(result['chunks'])), (24, 2))
        ids = [p for chunk in result['chunks'] for p in chunk['positions']]
        self.assertEqual(len(set(ids)), 24)
        for chunk in result['chunks']:
            self.assertEqual(b.sha_file(output / chunk['file']), chunk['sha256'])
            value = s.load(output / chunk['file'])
            self.assertLessEqual(len(value['positions']), 20)
            self.assertNotIn('apiUci', s.canonical(value))
        self.assertEqual(result, b.aggregate(self.cache, self.dataset_id, self.plan_dir, output, self.catalog))
        self.assertEqual(before, {p: p.read_bytes() for p in self.cache.rglob('*') if p.is_file()})

    def test_aggregate_publish_failure_preserves_previous_index(self):
        self.seed()
        output = Path(self.temp.name) / 'aggregate'
        b.aggregate(self.cache, self.dataset_id, self.plan_dir, output, self.catalog)
        before = (output / 'index.json').read_bytes()
        real_atomic = b.atomic
        def fail_index(path, value):
            if Path(path).name == 'index.json': raise OSError('synthetic publish failure')
            return real_atomic(path, value)
        with patch.object(b, 'atomic', side_effect=fail_index):
            with self.assertRaises(OSError): b.aggregate(self.cache, self.dataset_id, self.plan_dir, output, self.catalog)
        self.assertEqual(before, (output / 'index.json').read_bytes())
        for chunk in s.load(output / 'index.json')['chunks']:
            self.assertTrue((output / chunk['file']).is_file())

    def test_aggregate_rejects_cache_output_and_incompatible_index(self):
        self.seed()
        with self.assertRaises(s.Stop): b.aggregate(self.cache, self.dataset_id, self.plan_dir, self.cache, self.catalog)
        output = Path(self.temp.name) / 'aggregate'
        b.aggregate(self.cache, self.dataset_id, self.plan_dir, output, self.catalog)
        path = output / 'index.json'
        value = s.load(path)
        value['datasetId'] = 'stats-' + '0' * 64
        s.atomic(path, value)
        before = path.read_bytes()
        with self.assertRaises(s.Stop): b.aggregate(self.cache, self.dataset_id, self.plan_dir, output, self.catalog)
        self.assertEqual(before, path.read_bytes())

    def test_merge_skips_incomplete_batches(self):
        self.seed(self.positions[:21])
        result = b.aggregate(self.cache, self.dataset_id, self.plan_dir, Path(self.temp.name) / 'out', self.catalog)
        self.assertEqual((result['exportedPositions'], len(result['chunks'])), (20, 1))
        self.assertEqual(result['progress']['cachedPositions'], 21)


class FullPlanTests(unittest.TestCase):
    def test_full_source_replay_deterministic_check_and_existing_pilot(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / 'plan'
            first = subprocess.run(['node', 'tools/prepare_stats_batches.mjs', str(target)], cwd=ROOT, capture_output=True, text=True, check=True)
            check = subprocess.run(['node', 'tools/prepare_stats_batches.mjs', '--check', str(target)], cwd=ROOT, capture_output=True, text=True, check=True)
            self.assertEqual(json.loads(first.stdout)['planId'], json.loads(check.stdout)['planId'])
            plan, positions, batches = b.load_plan(target)
            self.assertEqual((plan['catalog']['positions'], len(positions), plan['terminalPositions'], len(batches)), (7983, 5579, 2404, 279))
            self.assertEqual(sum(len(p['catalogMoves']) for p in positions), 8192)
            cache = ROOT / '.local-data/opening-stats'
            dataset_id = 'stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9'
            if (cache / dataset_id / 'dataset.json').exists():
                before = (cache / dataset_id / 'checkpoint.json').read_bytes()
                result = b.run(cache, dataset_id, target, 5, 10)
                self.assertEqual(result['requests'], 0)
                self.assertEqual(before, (cache / dataset_id / 'checkpoint.json').read_bytes())
                # The owner's live cache grows. Keep the exact pilot oracle in an isolated
                # copy of its ten manifest positions, never remove real collected snapshots.
                import shutil
                pilot_cache = Path(directory) / 'pilot-cache'
                (pilot_cache / dataset_id).mkdir(parents=True)
                (pilot_cache / 'collector.lock').touch()
                shutil.copyfile(cache / dataset_id / 'dataset.json', pilot_cache / dataset_id / 'dataset.json')
                pilot = s.manifest(ROOT / '.local-data/stats-pilot.json')
                for position in pilot['positions']:
                    name = position['id'] + '.json'
                    shutil.copyfile(cache / dataset_id / name, pilot_cache / dataset_id / name)
                isolated = b.run(pilot_cache, dataset_id, target, 5, 10)
                self.assertEqual((isolated['cachedPositions'], isolated['coveredCatalogMoves'], isolated['requests']), (10, 84, 0))


if __name__ == '__main__':
    unittest.main()
