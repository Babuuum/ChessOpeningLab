"""Independent OCI byte fixtures. No daemon, build, network or deployment."""
import gzip
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

if __package__:
    from . import portable_image as p
else:
    import portable_image as p

REV = 'a' * 40
LABEL = 'org.opencontainers.image.revision'
TARGET = 'linux/amd64'
MEDIA = 'application/vnd.oci.image.'
PLATFORM = dict(os='linux', architecture='amd64')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def digest(data):
    return 'sha256:' + sha(data)


def encode(obj):
    return json.dumps(obj, indent=1).encode() + b'\n'


def tar(entries):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode='w') as archive:
        for name, data in entries:
            info = tarfile.TarInfo(name)
            if data is None:
                info.type = tarfile.SYMTYPE
                info.linkname = 'index.json'
                data = b''
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def fixture(change=lambda key, obj: None, duplicate=False, bad_gzip=b''):
    entries = [('oci-layout', b'{"imageLayoutVersion":"1.0.0"}')]

    def blob(data, kind):
        entries.append(('blobs/sha256/' + sha(data), data))
        return dict(mediaType=MEDIA + kind, size=len(data), digest=digest(data))

    raw = tar([('one', b'hello')])
    expanded = tar([('two', b'x' * 200000)])
    compressed = gzip.compress(expanded, mtime=0) + bad_gzip
    layers = [blob(raw, 'layer.v1.tar'), blob(compressed, 'layer.v1.tar+gzip')]
    ids = [digest(raw), digest(expanded)]
    config = dict(**PLATFORM, config={'Labels': {LABEL: REV}},
                  rootfs=dict(type='layers', diff_ids=ids))
    change('config', config)
    data = encode(config)
    if duplicate:
        data = b'{"os":"windows",' + data[1:]
    c = blob(data, 'config.v1+json')
    manifest = dict(schemaVersion=2, config=c, layers=layers)
    change('manifest', manifest)
    m = blob(encode(manifest), 'manifest.v1+json')
    m['platform'] = PLATFORM.copy()
    index = dict(schemaVersion=2, manifests=[m])
    change('index', index)
    entries.append(('index.json', encode(index)))
    change('entries', entries)
    return tar(entries), (c['digest'], m['digest'], digest(encode(index))), ids


def verify(data):
    return p.verify(io.BytesIO(data), sha(data), REV, TARGET)


class Portable(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data, cls.keys, cls.ids = fixture()
        cls.proof = verify(cls.data)

    def inspect(self, image):
        return [dict(Id=image, Os='linux', Architecture='amd64',
                     Config={'Labels': {LABEL: REV}},
                     RootFS=dict(Type='layers', Layers=self.ids.copy()))]

    def test_exact_bytes_and_three_local_ids(self):
        self.assertEqual(len(set(self.keys)), 3)
        self.assertEqual(tuple(self.proof[k] for k in ('config', 'manifest', 'index')), self.keys)
        self.assertEqual(self.proof['diffIDs'], self.ids)
        self.assertNotEqual(self.proof['layers'][1], self.ids[1])
        for image in self.keys:
            result = p.check_loaded(self.proof, self.inspect(image), sha(self.data), image)
            self.assertEqual(result['engineID'], image)
            self.assertEqual(result['config'], self.keys[0])

    def test_expectations(self):
        for args in [('0'*64, REV, TARGET), (sha(self.data), REV[:7], TARGET),
                     (sha(self.data), 'b'*40, TARGET), (sha(self.data), REV, 'linux/arm64')]:
            with self.assertRaises(ValueError):
                p.verify(io.BytesIO(self.data), *args)

    def test_descriptor_chain(self):
        for stage, edit in [
            ('index', lambda i: i['manifests'][0].update(size=1)),
            ('index', lambda i: i['manifests'][0].update(digest=digest(b'other'))),
            ('index', lambda i: i['manifests'][0]['platform'].update(os='windows')),
            ('index', lambda i: i['manifests'].append(i['manifests'][0])),
            ('index', lambda i: i['manifests'][0].update(
                annotations={'vnd.docker.reference.type': 'attestation-manifest'})),
            ('manifest', lambda m: m['config'].update(size=True)),
            ('manifest', lambda m: m['config'].update(digest=digest(b'wrong'))),
            ('manifest', lambda m: m['layers'][0].update(size=17)),
            ('manifest', lambda m: m['layers'][1].update(mediaType='zstd')),
            ('manifest', lambda m: m['layers'].reverse()),
            ('config', lambda c: c.update(architecture='arm64')),
            ('config', lambda c: c['rootfs']['diff_ids'].pop()),
            ('config', lambda c: c['rootfs']['diff_ids'].reverse()),
            ('entries', lambda e: e.__setitem__(1, (e[1][0], b'x' + e[1][1][1:]))),
        ]:
            with self.subTest(stage=stage, edit=edit), self.assertRaises(ValueError):
                verify(fixture(lambda k, obj: edit(obj) if k == stage else None)[0])

    def test_no_fallback_or_conflicting_legacy(self):
        for remove in (True, False):
            def change(key, entries):
                if key == 'entries':
                    if remove:
                        entries.pop()
                    entries.append(('manifest.json', b'[{"Config":"another","Layers":[]}]'))
            with self.assertRaises(ValueError):
                verify(fixture(change)[0])

    def test_names_and_links(self):
        for entry in [('../index.json', b''), ('/index.json', b''), ('index.json', b''),
                      ('manifest.json', None), ('blobs//sha256/a', b'')]:
            with self.assertRaises(ValueError):
                verify(fixture(lambda k, e: e.append(entry) if k == 'entries' else None)[0])

    def test_duplicate_fields_and_gzip_tail(self):
        with self.assertRaisesRegex(ValueError, 'Duplicate'):
            verify(fixture(duplicate=True)[0])
        with self.assertRaisesRegex(ValueError, 'gzip'):
            verify(fixture(bad_gzip=b'junk')[0])

    def test_limits_and_trailer(self):
        for limit in ('MAX_ARCHIVE', 'MAX_ENTRIES', 'MAX_METADATA', 'MAX_STORED', 'MAX_EXPANDED'):
            with patch.object(p, limit, 1), self.assertRaises(ValueError):
                verify(self.data)
        for data in (self.data[:100], self.data + b'junk'):
            with self.assertRaises(ValueError):
                verify(data)

    def test_inspection_rejections(self):
        c, m, _ = self.keys
        good = self.inspect(c)
        for inspection, image in [([], c), (good * 2, c), (good, m),
                                  (self.inspect(digest(b'unrelated')), digest(b'unrelated'))]:
            with self.assertRaises(ValueError):
                p.check_loaded(self.proof, inspection, sha(self.data), image)
        for field in [dict(Architecture='arm64'), dict(Variant='v8'), dict(Os='windows'),
                      dict(Config={'Labels': {LABEL: 'f'*40}}),
                      dict(RootFS=dict(Type='layers', Layers=self.ids[::-1]))]:
            with self.assertRaises(ValueError):
                p.check_loaded(self.proof, [dict(good[0], **field)], sha(self.data), c)
        with self.assertRaises(ValueError):
            p.check_loaded(self.proof, good, '0'*64, c)

    def test_prior_identity(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / 'compose.yaml'
            path.write_bytes(b'old')
            c = self.keys[0]
            self.assertEqual(p.rollback(self.proof, c, path, sha(b'old')),
                             dict(configID=c, revision=REV, archiveSHA256=sha(self.data),
                                  composeSHA256=sha(b'old')))
            with self.assertRaises(ValueError):
                p.rollback(self.proof, self.keys[1], path, sha(b'old'))
            path.write_bytes(b'new')
            with self.assertRaises(ValueError):
                p.rollback(self.proof, c, path, sha(b'old'))

    def test_snapshot_and_source_drift(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / 'image.tar'
            path.write_bytes(self.data)
            args = SimpleNamespace(archive=path, command='load-portable', sha256=sha(self.data),
                                   revision=REV, platform=TARGET, prior_config_id=None,
                                   prior_compose=None, prior_compose_sha256=None)
            image = self.keys[1]

            def docker(cmd, **kwargs):
                if cmd == ['docker', 'image', 'load']:
                    path.write_bytes(b'changed')
                    self.assertEqual(kwargs['stdin'].read(), self.data)
                    return ('Loaded image ID: ' + image).encode()
                self.assertEqual(cmd, ['docker', 'image', 'inspect', image])
                return encode(self.inspect(image))

            with patch.object(p.subprocess, 'check_output', side_effect=docker) as mock:
                self.assertEqual(p.command(args)['engineID'], image)
                with self.assertRaises(ValueError):
                    p.command(args)
                self.assertEqual(mock.call_count, 2)

    def test_ambiguous_receipt(self):
        with patch.object(p.subprocess, 'check_output', return_value=b'Loaded image: tag'):
            with self.assertRaises(ValueError):
                p.controlled_load(io.BytesIO(self.data), self.proof)

    def test_offline_cli(self):
        with tempfile.TemporaryDirectory() as root:
            archive = Path(root) / 'image.tar'
            archive.write_bytes(self.data)
            inspect = Path(root) / 'inspect.json'
            inspect.write_bytes(encode(self.inspect(self.keys[0])))
            cmd = [sys.executable, str(Path(__file__).with_name('release-bundle.py')),
                   'verify-portable-loaded', str(archive), '--sha256', sha(self.data),
                   '--revision', REV, '--platform', TARGET, '--inspect', str(inspect),
                   '--loaded-id', self.keys[0], '--loaded-sha256', sha(self.data)]
            self.assertEqual(json.loads(subprocess.check_output(cmd))['engineID'], self.keys[0])
            for bad in (b'[{}]', b'[{"Id":1,"Id":2}]', b'x' * (p.MAX_METADATA + 1)):
                inspect.write_bytes(bad)
                result = subprocess.run(cmd, capture_output=True)
                self.assertEqual(result.returncode, 2)
                self.assertNotIn(b'Traceback', result.stderr)


if __name__ == '__main__':
    unittest.main()
