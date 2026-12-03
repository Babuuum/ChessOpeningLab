"""Synthetic Explorer fixtures: no network or credentials required."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('stats', Path(__file__).parents[1] / 'tools/opening_stats.py')
s = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(s)
KEY = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -'
POSITION = dict(id='position-' + s.digest(KEY), positionKey=KEY, fen=KEY + ' 0 1',
                legalMoves={'e2e4': {'san': 'e4', 'apiUcis': ['e2e4']},
                            'd2d4': {'san': 'd4', 'apiUcis': ['d2d4']}}, catalogMoves=['e2e4', 'd2d4'])
BODY = dict(white=10, draws=5, black=5, moves=[dict(uci='e2e4', san='e4', white=6, draws=2, black=2)])


def config(**changes):
    value = s.cohort('lichess', 'test', '2025-01', '2025-12', ['rapid'], [1600], 12, 'a' * 64, origin='fixture')
    return dict(value, **changes)


class Clock:
    def __init__(self):
        self.now = 1700000000
        self.sleeps = []

    def time(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds


class Fake:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.calls = []

    def get(self, source, params):
        self.calls.append((source, params))
        value = next(self.responses)
        if isinstance(value, BaseException):
            raise value
        return value


class StatisticsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / 'cache'
        self.clock = Clock()

    def collector(self, responses=(), cfg=None):
        return s.Collector(self.root, cfg or config(), Fake(responses), self.clock.time, self.clock.sleep)

    def normalized(self, body=BODY):
        return s.normalize(body, POSITION, config(), 'dataset-test', '2026-01-01T00:00:00+00:00')

    def test_counts_percentages_and_unknown_missing_move(self):
        value = self.normalized()
        move = value['moves'][0]
        self.assertEqual(move['total'], 10)
        self.assertEqual(s.percentages(move), dict(white=60, draws=20, black=20))
        self.assertEqual(value['positionCounts']['total'], 20)
        self.assertEqual(value['coverage']['missingCatalogMoves'], ['d2d4'])
        self.assertEqual(value['coverage']['completeness'], 'unknown')
        self.assertEqual(len(value['moves']), 1)  # no fabricated zero row for d4

    def test_no_games_and_no_returned_continuations_are_distinct(self):
        zero = self.normalized(dict(white=0, draws=0, black=0, moves=[]))
        missing = self.normalized(dict(white=10, draws=0, black=0, moves=[]))
        self.assertEqual(s.percentages(zero['positionCounts']), dict(white=None, draws=None, black=None))
        self.assertNotEqual(zero['positionCounts'], missing['positionCounts'])
        self.assertEqual(zero['coverage']['missingCatalogMoves'], ['d2d4', 'e2e4'])

    def test_invalid_counts_san_uci_duplicates(self):
        for field in ('white', 'draws', 'black'):
            for invalid in (-1, True, 0.5, '2', 2**54):
                with self.subTest(field=field, invalid=invalid), self.assertRaises(s.Stop):
                    self.normalized(dict(BODY, **{field: invalid}))
        for moves in ([dict(BODY['moves'][0], uci='e2e5')],
                      [dict(BODY['moves'][0], san='SECRET_CANARY')], BODY['moves'] * 2):
            with self.assertRaises(s.Stop):
                self.normalized(dict(BODY, moves=moves))

    def test_filters_source_label_and_fixture_isolation(self):
        base = self.collector().dataset_id
        for change in (dict(source='masters'), dict(ratings=[1800]), dict(speeds=['blitz']),
                       dict(since='2024-01'), dict(label='next'), dict(origin='network')):
            self.assertNotEqual(base, self.collector(cfg=config(**change)).dataset_id)
        a = s.cohort('lichess', 'a', '2025-01', '2025-12', ['blitz', 'rapid', 'rapid'], [1800, 1600], 12, 'hash')
        b = s.cohort('lichess', 'a', '2025-01', '2025-12', ['rapid', 'blitz'], [1600, 1800], 12, 'hash')
        self.assertEqual(a, b)
        with self.assertRaises(s.Stop):
            s.cohort('masters', 'a', '2025-01', '2025-12', ['rapid'], [], 12, 'hash')

    def test_atomic_save_read_permissions_and_idempotence(self):
        collector = self.collector([(200, {}, BODY)])
        first = collector.run([POSITION], 1)
        self.assertEqual((first['completed'], first['requests'], first['coveredCatalogMoves']), (1, 1, 1))
        snapshot = collector.directory / (POSITION['id'] + '.json')
        before = snapshot.read_bytes()
        second = s.Collector(self.root, config()).run([POSITION], 1)
        self.assertEqual((second['cacheHits'], second['requests']), (1, 0))
        self.assertEqual(before, snapshot.read_bytes())
        self.assertEqual(snapshot.stat().st_mode & 0o777, 0o600)
        self.assertEqual(collector.directory.stat().st_mode & 0o777, 0o700)
        self.assertFalse(list(self.root.rglob('.pending-*')))

    def test_corrupt_cached_snapshot_is_rejected(self):
        collector = self.collector([(200, {}, BODY)])
        collector.run([POSITION], 1)
        path = collector.directory / (POSITION['id'] + '.json')
        value = s.load(path)
        value['moves'][0]['total'] = 999
        s.atomic(path, value)
        with self.assertRaises(s.Stop):
            s.Collector(self.root, config()).run([POSITION], 1)

    def test_atomic_failure_preserves_previous_file(self):
        path = self.root / 'sample.json'
        s.atomic(path, {'old': True})
        with patch.object(s.os, 'replace', side_effect=OSError('failure')):
            with self.assertRaises(OSError):
                s.atomic(path, {'new': True})
        self.assertEqual(s.load(path), {'old': True})
        self.assertFalse(list(self.root.glob('.pending-*')))

    def test_401_403_no_retry_and_no_response_leak(self):
        for status in (401, 403):
            collector = self.collector([(status, {}, {'secret': 'SECRET_CANARY'})])
            with self.assertRaises(s.Stop) as error:
                collector.run([POSITION], 1)
            self.assertEqual(collector.requests, 1)
            self.assertNotIn('SECRET_CANARY', str(error.exception))
            self.assertNotIn('SECRET_CANARY', ''.join(p.read_text() for p in self.root.rglob('*.json')))

    def test_429_cooldown_persists_across_run_and_dataset(self):
        collector = self.collector([(429, {'Retry-After': '120'}, None)])
        with self.assertRaises(s.Stop):
            collector.run([POSITION], 1)
        self.assertEqual(collector.requests, 1)
        second = self.collector([(200, {}, BODY)], cfg=config(label='second'))
        second.run([POSITION], 1)
        self.assertEqual(self.clock.sleeps, [120])
        self.assertEqual(s.retry_after({'Retry-After': '1'}, self.clock.time()), 60)
        self.assertEqual(s.retry_after({'Retry-After': 'Tue, 14 Nov 2023 22:15:20 GMT'}, 1700000000), 120)

    def test_network_and_5xx_retry_bounded_and_sequential(self):
        collector = self.collector([(0, {}, None), (503, {}, None), (200, {}, BODY)])
        collector.run([POSITION], 1)
        self.assertEqual(collector.requests, 3)
        self.assertEqual(self.clock.sleeps, [4, 8])
        failed = self.collector([(500, {}, None)] * 3, cfg=config(label='failed'))
        with self.assertRaises(s.Stop):
            failed.run([POSITION], 1)
        self.assertEqual(failed.requests, 3)

    def test_interrupt_resume_without_duplicate_position(self):
        other = dict(POSITION, id='position-' + s.digest(KEY.replace(' w ', ' b ')),
                     positionKey=KEY.replace(' w ', ' b '), fen=KEY.replace(' w ', ' b ') + ' 0 1')
        first = self.collector([(200, {}, BODY), KeyboardInterrupt()])
        with self.assertRaises(KeyboardInterrupt):
            first.run([POSITION, other], 2)
        self.assertEqual(s.load(first.directory / 'checkpoint.json')['completed'], 1)
        second = self.collector([(200, {}, BODY)])
        summary = second.run([POSITION, other], 2)
        self.assertEqual((summary['completed'], summary['cacheHits'], summary['requests']), (2, 1, 1))

    def test_explicit_limit_and_missing_auth(self):
        collector = self.collector([(200, {}, BODY)])
        for limit in (0, 21):
            with self.assertRaises(s.Stop):
                collector.run([POSITION], limit)
        with self.assertRaises(s.Stop):
            s.Collector(self.root, config()).run([POSITION], 1)
        self.assertEqual(collector.requests, 0)

    def test_lock_prevents_concurrent_collectors(self):
        self.root.mkdir()
        with open(self.root / 'collector.lock', 'w') as stream:
            s.fcntl.flock(stream, s.fcntl.LOCK_EX | s.fcntl.LOCK_NB)
            with self.assertRaises(s.Stop):
                self.collector().run([POSITION], 1)

    def test_token_header_only_redirect_disabled_metadata_whitelist(self):
        token = 'SECRET_CANARY'
        transport = s.Transport(token)
        class Response:
            status = 200
            headers = __import__('email.message', fromlist=['Message']).Message()
            headers['Content-Type'] = 'application/json'
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, size): return json.dumps(dict(BODY, topGames=[{'player': token}])).encode()
        with patch.object(transport.opener, 'open', return_value=Response()) as mocked:
            status, _, body = transport.get('lichess', {'fen': KEY + ' 0 1'})
        request = mocked.call_args.args[0]
        self.assertEqual(status, 200)
        self.assertEqual(request.get_header('Authorization'), 'Bearer ' + token)
        self.assertNotIn(token, request.full_url)
        self.assertIsNone(s.NoRedirect().redirect_request(None, None, 302, '', {}, 'https://evil.invalid'))
        self.assertNotIn(token, s.canonical(self.normalized(body)))
        with self.assertRaises(s.Stop): s.Transport(token + '\n')

    def test_transport_network_errors_and_http_errors_are_sanitized(self):
        import urllib.error
        transport = s.Transport('SECRET_CANARY')
        from http.client import IncompleteRead
        for error in (urllib.error.URLError('SECRET_CANARY'), IncompleteRead(b'SECRET_CANARY')):
            with patch.object(transport.opener, 'open', side_effect=error):
                self.assertEqual(transport.get('lichess', {}), (0, {}, None))
        for status in (302, 401, 403, 429, 503):
            error = urllib.error.HTTPError('https://explorer.lichess.org/lichess', status, 'SECRET_CANARY', {}, None)
            with patch.object(transport.opener, 'open', side_effect=error):
                result = transport.get('lichess', {})
            self.assertEqual(result, (status, {}, None))
            self.assertTrue(error.closed)
            self.assertNotIn('SECRET_CANARY', repr(result))

    def test_transport_rejects_non_json_oversize_and_invalid_json(self):
        from email.message import Message
        transport = s.Transport('SECRET_CANARY')
        class Response:
            status = 200
            def __init__(self, content_type, raw):
                self.headers = Message()
                self.headers['Content-Type'] = content_type
                self.raw = raw
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, size): return self.raw[:size]
        for content_type, raw in [('text/html', b'SECRET_CANARY'),
                                  ('application/json', b'!' * (s.MAX_BODY + 1)),
                                  ('application/json', b'SECRET_CANARY')]:
            with patch.object(transport.opener, 'open', return_value=Response(content_type, raw)):
                with self.assertRaises(s.Stop) as error:
                    transport.get('lichess', {})
            self.assertNotIn('SECRET_CANARY', str(error.exception))

    def test_manifest_identity_and_transposition_dedup(self):
        path = self.root / 'manifest.json'
        value = dict(schemaVersion=1, catalog={}, positions=[POSITION])
        s.atomic(path, value)
        self.assertEqual(s.manifest(path)['positions'][0]['positionKey'], KEY)
        s.atomic(path, dict(value, positions=[POSITION, dict(POSITION)]))
        with self.assertRaises(s.Stop): s.manifest(path)
        s.atomic(path, dict(value, positions=[dict(POSITION, fen=KEY + ' 10 5')]))
        with self.assertRaises(s.Stop): s.manifest(path)

    def test_castling_alias_maps_to_standard_uci(self):
        position = dict(POSITION, legalMoves={'e1g1': {'san': 'O-O', 'apiUcis': ['e1g1', 'e1h1']}}, catalogMoves=['e1g1'])
        body = dict(BODY, moves=[dict(uci='e1h1', san='O-O', white=2, draws=1, black=1)])
        value = s.normalize(body, position, config(), 'test', 'date')
        self.assertEqual(value['moves'][0]['uci'], 'e1g1')
        self.assertEqual(value['moves'][0]['apiUci'], 'e1h1')

class ManifestIntegrationTests(unittest.TestCase):
    def test_real_catalog_manifest_legal_moves_and_transposition(self):
        import subprocess
        repo = Path(__file__).parents[1]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'pilot.json'
            result = subprocess.run(['node', 'tools/prepare_stats_pilot.mjs', str(path)], cwd=repo,
                                    capture_output=True, text=True, check=True)
            metrics = json.loads(result.stdout)
            value = s.manifest(path)
            self.assertEqual((metrics['positions'], metrics['catalogPositions'], metrics['catalogEdges']), (10, 7983, 8192))
            self.assertEqual(sum(len(p['catalogMoves']) for p in value['positions']), 123)
            qgd = [p for p in value['positions'] if "Queen's Gambit Declined" in p['labels']]
            self.assertEqual(len(qgd), 1)
            self.assertIn('QGD transposed: c4 e6 d4 d5', qgd[0]['labels'])
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)


if __name__ == '__main__':
    unittest.main()
