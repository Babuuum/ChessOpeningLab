# REL-FIX-03 — Docker runtime permissions / LAN deployment

2026-11-30. **BLOCKED**. Local fix and regression prepared; rollout stopped before
Git publication or remote changes because mandatory gates and access failed.
The current request authorizes commit/push/deployment after successful checks;
no further approval was inferred from historical runbook wording or requested here.

## Preflight and reproduction

- Repository `/home/babuuum/PycharmProjects/ChessOpeningLab`, branch
  `feat/mvp-0.1-home`, baseline HEAD `1818f80d1641bd3a75103d4463c9e8893b3f5ee3`.
  Starting worktree and index clean; no existing work overwritten.
- AGENTS.md and `.codex/config.toml` absent; no additional instructions found in
  `.agents`/`.codex` or ancestor AGENTS.md files. Read Dockerfile, build helper,
  Caddyfile, Compose, HOME_RELEASE and existing infrastructure tests.
- Applied diagnose-failure, quality-gate and committer. No staging/commit/push:
  owner explicitly requires successful mandatory checks before those operations.
- User-supplied server: babuuum@192.168.0.150, Ubuntu 24.04, amd64, Docker 29,
  checkout `~/projects/chessopeninglab`. Actual server state NOT_VERIFIED.
- SSH read-only preflight failed, exit 255, before authentication:
  `Bad owner or permissions on /etc/ssh/ssh_config.d/20-systemd-ssh-proxy.conf`.
  No SSH config override, host-key bypass, password injection or global changes.
- Local Docker client 29.9.2 / Compose 5.6.0 present; daemon access fails with
  permission denied on docker.sock. No permissions escalation attempted.

Confirmed locally using **real git archive of the exact baseline** and `tar -xf`
under `umask 077`: Caddyfile and runtime guard become 0600; frontend/public becomes
0700. Git stores file executable bits, while extraction applies the caller's mask.
Docker COPY preserves these restrictive context permissions. Root-owned copied
files then cannot be read/traversed by runtime UID 10001. The resulting container
crash is owner-provided evidence; real affected image could not be inspected here.

## Minimal fix / regression

1. `infra/build-image.sh`: set process-local `umask 022` before temporary context
   creation/extraction. Files become readable and nested directories traversable;
   mktemp's enclosing directory remains private, 0700. No host/session umask change.
2. `Dockerfile`: after USER 10001, assert actual UID; read Caddyfile, guard and
   index.html; invoke guard; read every nested static path and traverse directories;
   run `caddy validate`. An unreadable runtime input now fails the image build.
   Existing non-root/read-only/capability/security configuration retained.
3. `infra/test_release.py`: new regression uses a disposable Git fixture and real
   archive/extraction, calls the real build helper under parent umask 077. Docker
   only is stubbed to inspect context permissions. Checks every nested file/directory,
   private outer directory and cleanup. Before fix: FAIL, context mode 0700.
   After fix: PASS, including existing guard/bundle regressions.

This is not a real Docker build test. Actual USER/readability/Caddy validation is
encoded in Dockerfile and still must execute on the authorized Docker host.
No production dependencies, Caddy/Compose configuration or application changes.

## Sequential Fedora Quality Gate

Full commands ran sequentially from frontend except the last two from repository
root. Exit codes captured independently in `/tmp/chess-rel-fix-03/results.json`.
Npm fetch retries disabled and timeout bounded to 15s through npm config environment.

| Command | Exit | Result |
|---|---:|---|
| `npm ci` | 1 | BLOCKED: esbuild postinstall spawnSync EPERM |
| `npm audit --omit=dev` | 1 | BLOCKED: registry DNS EAI_AGAIN, no audit inventory |
| `npm audit` | 1 | BLOCKED: same DNS failure, no vulnerability count established |
| `npm run typecheck` | 0 | PASS |
| `npm run lint` | 0 | PASS |
| `npm test` | 0 | PASS: 147 tests, 4 files |
| `npm run build` | 0 | PASS: static Vite build |
| `npm run import:openings -- --check` | 0 | PASS: 3865 valid rows, 100 selected, byte integrity |
| `npm run test:e2e -- --forbid-only` | 1 | BLOCKED: webServer cannot start; browser assertions NOT_RUN; diagnostic repeat confirms localhost connect EPERM |
| `python3 -B -m unittest discover -s infra -p 'test_*.py' -v` | 0 | PASS: 4 tests |
| `git diff --check` | 0 | PASS |

After failed npm ci left missing tool links, tooling was restored using the same
unchanged lockfile: `npm ci --ignore-scripts --offline --no-audit --logs-dir
/tmp/chess-rel-fix-03/npm-logs`, exit 0. This does **not** satisfy ordinary npm ci.
Infrastructure tests were rerun after final test refinements: 4 PASS. Shell syntax
check also PASS. Logs are temporary evidence outside Git, not release artifacts.
No dependencies changed; no advisory was declared resolved without fresh audit.

## Deployment result / missing evidence

| Item | Actual result |
|---|---|
| New Git commit SHA | NOT_CREATED; baseline unchanged, fix remains unstaged |
| Push / server pull | NOT_RUN: mandatory checks failed and SSH preflight denied |
| New / previous immutable image ID | NOT_VERIFIED: server inspection unavailable; no new image built |
| Base digests / actual architecture / image revision | NOT_VERIFIED; no invented digests |
| `chessopening-home-frontend-1` | Current state NOT_VERIFIED; owner reports previously working backup |
| `chessopening-preview-frontend-1` | Current state NOT_VERIFIED; owner reports restart loop |
| Image USER/readability / Caddy validate | NOT_RUN against real image; build-time gate added |
| Preview Healthy / health / release SHA | NOT_VERIFIED |
| Actual HTML no-store / hashed JS and CSS immutable | NOT_VERIFIED: existing `?Cache-Control no-store` retained unchanged |
| SSH tunnel 18083 → server 18082 | NOT_RUN, SSH unavailable |
| Production smoke desktop/mobile | NOT_RUN; no verified preview or tunnel |
| Main upgrade / restart / rollback | NOT_RUN; previous image/env unavailable for verification |
| LAN interface/CIDR/WAN forwarding checks | NOT_VERIFIED; bind/firewall/router left unchanged |
| Actually accessible site | NOT_VERIFIED; target remains http://192.168.0.150:8080 |

Read-only LAN health request also failed locally (curl exit 7, socket creation
denied: Operation not permitted); this
does not establish the current server/container state. Only SSH operation attempted
was read-only preflight; no container, Git,
env, image or service on Ubuntu was changed. No state recovery was necessary.
No tag, merge, force operations, image pruning or changes to unrelated services.

## How to verify / resume

Operator must restore normal SSH client usability through the approved host
administration process and provide an execution environment permitting npm lifecycle
processes, npm registry, localhost/Chrome and Docker. Do not bypass SSH configuration
or widen this session's sandbox. Then:

1. Rerun the exact sequential Quality Gate above; review full diff and verify branch.
2. Commit the scoped fix atomically and push origin/feat/mvp-0.1-home only after gates
   pass; record full SHA. Preserve/inspect any intervening workspace changes first.
3. SSH preflight: inspect clean server Git, main Healthy, actual image IDs/platform,
   ports and config without printing secrets; privately back up main env/image ID.
4. `git pull --ff-only`; verify intended SHA. Resolve real immutable base digests from
   registry, retain pins, then run build helper under `umask 077` for regression.
   Its new Dockerfile gate must pass as UID 10001; verify revision and linux/amd64.
5. Deploy **preview only**, project chessopening-preview, loopback port 18082. Require
   Healthy and no access errors. Forward local 18083 → server 18082 via SSH.
6. Inspect actual HTTP health/release/HTML/hashed JS **and CSS** headers. Run
   `EXPECTED_COMMIT=<new-full-SHA> SMOKE_BASE_URL=http://127.0.0.1:18083
   node frontend/scripts/smoke-production.mjs`; require desktop and mobile PASS.
7. Only then switch main FRONTEND_IMAGE, preserving bind/port and private backup;
   verify Healthy/SHA/smoke/restart. Rehearse rollback to retained previous image,
   verify it, then restore verified candidate and recheck. Never remove either image.
8. Publish on explicit server LAN IP only after assigned address, port, trusted CIDR
   and no WAN forwarding are confirmed. Otherwise retain loopback and report blocker.

## Changed files / risks

Changed: Dockerfile, infra/build-image.sh, infra/test_release.py, this report.
Real image/HTTP/restart/rollback validation remains required. Mocked context tests
cannot prove Caddy or image compatibility. Wider umask applies only inside build
helper and is enclosed in a private temp directory; env/secrets are not included.
LAN remains unauthenticated HTTP; no evidence of safe WAN isolation was obtained.
