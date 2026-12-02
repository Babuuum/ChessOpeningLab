"""Synthetic contract/security tests plus optional read-only real-cache integration."""
import importlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).parents[1] / 'tools'))
e = importlib.import_module('export_stats')
s = importlib.import_module('opening_stats')
sys.path.pop(0)
from test_opening_stats import POSITION, BODY


class ExportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.cache = self.root / 'cache'
        self.cache.mkdir()
        (self.cache / 'collector.lock').touch()
        self.catalog = self.root / 'catalog.json'
        self.catalog.write_text('{}\n')
        self.config = s.cohort('lichess', 'test', '2025-01', '2025-12', ['rapid'], [1600], 12, s.digest('{}\n'))
        self.dataset_id = 'stats-' + s.digest(s.canonical(self.config))
        self.directory = self.cache / self.dataset_id
        s.atomic(self.directory / 'dataset.json', self.config)
        self.manifest = self.root / 'manifest.json'
        s.atomic(self.manifest, dict(schemaVersion=1, catalog={'dataSha256': self.config['catalogDataSha256']}, positions=[POSITION]))
        self.snapshot = self.directory / (POSITION['id'] + '.json')
        s.atomic(self.snapshot, s.normalize(BODY, POSITION, self.config, self.dataset_id, '2026-01-01T00:00:00+00:00'))

    def export(self):
        return e.export(self.cache, self.manifest, self.dataset_id, self.catalog)

    def test_whitelist_coverage_and_no_cache_mutation(self):
        before = {p: p.read_bytes() for p in self.cache.rglob('*') if p.is_file()}
        result = self.export()
        self.assertEqual(result['coverage'], dict(positions=1, returnedMoves=1, catalogMoves=2, coveredCatalogMoves=1, missingCatalogMoves=1))
        self.assertEqual(set(result['positions'][0]['moves'][0]), {'uci', 'white', 'draws', 'black', 'total'})
        self.assertNotIn('apiUci', s.canonical(result))
        self.assertEqual(before, {p: p.read_bytes() for p in self.cache.rglob('*') if p.is_file()})
        self.assertEqual(result, self.export())

    def test_rejects_mixed_filters_identity_counts_and_private_fields(self):
        original = s.load(self.snapshot)
        for field, value in [('datasetId', 'wrong'), ('source', 'masters'), ('schemaVersion', 2),
                             ('filters', dict(original['filters'], ratings=[1800])), ('token', 'SECRET_CANARY')]:
            with self.subTest(field=field):
                s.atomic(self.snapshot, dict(original, **{field: value}))
                with self.assertRaises(s.Stop): self.export()
        changed = json.loads(json.dumps(original))
        changed['moves'][0]['total'] += 1
        s.atomic(self.snapshot, changed)
        with self.assertRaises(s.Stop): self.export()

    def test_rejects_fixture_source_and_mismatched_catalog(self):
        s.atomic(self.directory / 'dataset.json', dict(self.config, origin='fixture'))
        with self.assertRaises(s.Stop): self.export()
        s.atomic(self.directory / 'dataset.json', self.config)
        self.catalog.write_text('{"changed":true}')
        with self.assertRaises(s.Stop): self.export()

    def test_incomplete_cache_and_path_traversal_rejected(self):
        with self.assertRaises(s.Stop):
            e.export(self.cache, self.manifest, '../private', self.catalog)
        self.snapshot.unlink()
        with self.assertRaises(s.Stop): self.export()

    def test_real_pilot_contract_if_available(self):
        repo = Path(__file__).parents[1]
        real_cache = repo / '.local-data/opening-stats'
        real_dataset = 'stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9'
        if not (real_cache / real_dataset / 'dataset.json').exists():
            self.skipTest('Private pilot cache absent; run export on Fedora')
        value = e.export(real_cache, repo / '.local-data/stats-pilot.json', real_dataset, repo / 'frontend/src/openings/data.json')
        self.assertEqual(value['coverage'], dict(positions=10, returnedMoves=120, catalogMoves=123, coveredCatalogMoves=84, missingCatalogMoves=39))
        self.assertEqual(s.load(repo / 'frontend/src/statistics/pilot.generated.json'), value)


if __name__ == '__main__':
    unittest.main()
