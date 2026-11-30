"""Offline regression checks; Docker is mocked, no containers or ports are used."""
import importlib.util
import json
import os
import shutil
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('bundle', ROOT / 'release-bundle.py')
bundle = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bundle)


class RuntimeGuardTests(unittest.TestCase):
    def test_absent_and_each_forbidden_tool(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            for tool in (None, 'node', 'npm'):
                if tool:
                    binary = path / tool
                    binary.write_text('#!/bin/sh\nexit 0\n')
                    binary.chmod(0o700)
                result = subprocess.run(['/bin/sh', str(ROOT / 'check-runtime-tools.sh')],
                                        env={'PATH': folder}, capture_output=True)
                self.assertEqual(result.returncode, 0 if tool is None else 1, tool)
                if tool:
                    binary.unlink()


class BuildContextTests(unittest.TestCase):
    def test_build_context_is_readable_under_strict_parent_umask(self):
        # Real git archive + extraction; only Docker is stubbed (no daemon/network).
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            repo = root / 'repo'
            repo.mkdir()
            (repo / 'infra').mkdir()
            shutil.copyfile(ROOT / 'build-image.sh', repo / 'infra' / 'build-image.sh')
            files = ('Dockerfile', 'infra/Caddyfile', 'infra/check-runtime-tools.sh',
                     'frontend/src/openings/data.json',
                     'frontend/data/chess-openings/source.lock.json',
                     'frontend/public/nested/asset.svg')
            for name in files:
                path = repo / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('fixture\n')
            def git(*args):
                return subprocess.check_output(['git', '-C', str(repo), *args], text=True).strip()
            git('init', '-q')
            git('add', '--', 'infra/build-image.sh', *files)
            git('-c', 'user.name=Release test', '-c', 'user.email=release-test@example.invalid',
                '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'fixture')
            revision = git('rev-parse', 'HEAD')
            bindir = root / 'bin'
            bindir.mkdir()
            docker = bindir / 'docker'
            docker.write_text("""#!/bin/sh
case "$1 $2" in
  'info ') exit 0 ;;
  'image inspect')
    case \"$*\" in *--format*) printf '%s\\n' 'sha256:test-fixture'; exit 0;; *) exit 1;; esac
    ;;
  'build --pull')
    for arg do context=$arg; done
    printf '%s' "$context" > "$CONTEXT_RECEIPT"
    exec python3 - "$context" <<'PYCODE'
import pathlib, stat, sys
root = pathlib.Path(sys.argv[1])
assert stat.S_IMODE(root.parent.stat().st_mode) == 0o700, 'Build parent must stay private'
for path in [root, *root.rglob('*')]:
    mode = stat.S_IMODE(path.stat().st_mode)
    if not mode & stat.S_IROTH or (path.is_dir() and not mode & stat.S_IXOTH):
        raise SystemExit(f'Not readable/traversable by runtime UID: {path.relative_to(root)} {mode:o}')
PYCODE
    ;;
  *) exit 2 ;;
esac
""")
            docker.chmod(0o755)
            receipt = root / 'context-path'
            env = {**os.environ, 'PATH': str(bindir) + os.pathsep + os.environ['PATH'],
                   'CONTEXT_RECEIPT': str(receipt), 'TARGET_PLATFORM': 'linux/amd64',
                   'NODE_IMAGE': 'node:22.23.5-bookworm-slim@sha256:' + 'a' * 64,
                   'CADDY_IMAGE': 'caddy:2.11.9-alpine@sha256:' + 'b' * 64}
            result = subprocess.run(['sh', '-c', 'umask 077; exec sh "$1" "$2"',
                                     'sh', str(repo / 'infra' / 'build-image.sh'), revision],
                                    env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertFalse(Path(receipt.read_text()).exists(), 'Temporary context must be cleaned')


class BundleTests(unittest.TestCase):
    def test_cross_host_bundle_and_tamper_rejection(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            evidence = root / 'acceptance.txt'
            evidence.write_text('Owner verified image smoke, runtime and recovery; test fixture\n')
            current_id = 'sha256:' + 'a' * 64

            def docker(*args):
                if args[:3] == ('docker', 'image', 'inspect'):
                    return json.dumps([{'Id': current_id, 'Os': 'linux', 'Architecture': 'amd64',
                                        'Config': {'Labels': {'org.opencontainers.image.revision': 'b' * 40}}}])
                self.assertEqual(args[:4], ('docker', 'image', 'save', '--output'))
                Path(args[4]).write_bytes(b'synthetic image archive')
                return ''

            with patch.object(bundle, 'run', side_effect=docker):
                previous = root / 'previous'
                bundle.package(current_id, evidence, previous)
                (previous / '.env.home').write_text('SECRET=must-not-travel')
                current_id = 'sha256:' + 'c' * 64
                candidate = root / 'candidate'
                bundle.package(current_id, evidence, candidate, previous)
                self.assertEqual(bundle.verify(candidate)['imageId'], current_id)
                self.assertEqual(bundle.verify(candidate / 'rollback')['imageId'], 'sha256:' + 'a' * 64)
                self.assertFalse((candidate / 'rollback' / '.env.home').exists())
                self.assertTrue((candidate / 'TRANSFER.sha256').exists())
                (candidate / 'rollback' / 'Caddyfile').write_text('corrupted')
                with self.assertRaisesRegex(ValueError, 'Checksum mismatch'):
                    bundle.verify(candidate / 'rollback')

    def test_missing_manifest_is_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaises(FileNotFoundError):
                bundle.verify(Path(folder))


if __name__ == '__main__':
    unittest.main()
