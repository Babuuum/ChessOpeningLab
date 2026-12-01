# UX-01/02 Acceptance Fix + SEC-02

2026-12-01. **BLOCKED**: targeted/full E2E and fresh audit acceptance cannot run in
this environment. Available typecheck/lint/unit/build checks pass. No commit/push,
production, Docker, deployment, opening-data or chess-rule changes.

## Baseline / preservation

Branch feat/mvp-0.1-home; HEAD 4332e6acb550b9c7266626f880eb2c9317bbc367.
AGENTS.md and repo-local .codex/config.toml absent. Applied review-diff, quality-gate,
security-check; diagnose-failure additionally for focus investigation. Existing dirty
UX work preserved; baseline diff and untracked hashes saved in /tmp/chess-ux-sec02.

The initial dirty lockfile **already** changed cross-spawn 7.0.6 → 7.1.2. It was
retained byte-for-byte, not attributed to this session or replaced with another version.
Original six failure traces/error contexts and Playwright report were copied to
/tmp/chess-ux-sec02/previous-test-results and previous-playwright-report before runs.

## E2E-01 — confirmed test expectation error

After e4, black is to move. Existing chess.js/preview returns both:

- black e7-e5: current-turn legal move, red lane for white orientation, no dashed ring;
- white e4-e5: hypothetical turn-change preview, blue lane with dashed outer ring.

Both destinations are e5, so global absence of stroke-dasharray in its SVG was false.
The supplied traces/error context show this exact state; unit reproduction confirms
both categories and rejection of an actual out-of-turn e4-e5 attempt.

Changed only expectations: parse the rendered background SVG and assert real red
filled marker without dashes, conditional blue marker with dashed outer ring, current
turn and visible unavailable-now legend. After black e7-e5, e5 markers must disappear.
The existing unit case now explicitly checks both categories and rejected white move.
No highlight rendering or chess rules changed. This does not hide a UI defect.

## E2E-02 — focus provenance guard; browser root cause remains conditional

Inspected all four supplied mobile promotion failures, trace action sequence, frame
snapshots/error contexts, current promotion effect and HEAD baseline. The effect,
trap, cleanup and captured returnFocus logic are unchanged from HEAD. The new toggle
is an external focusable control absent from HEAD.

Observed trace sequence: click toggle → tap board squares → open promotion → click
choice → dialog gone and board inactive. A timestamped activeElement identity was
not recorded in those traces, so its exact tag/control before/after cannot honestly
be reconstructed. Desktop result is owner-provided PASS; targeted reproduction here
is blocked before browser startup. No cleanup/touch race is asserted as proven.

Code finding: attempt() remembers any active external control as the return target.
Board pointer input previously did not explicitly focus its tabindex=-1 wrapper. If
mobile taps leave focus on the toggle, cleanup intentionally restores that toggle
rather than board. This is a plausible explanation matching the supplied failures,
not a confirmed live activeElement timeline.

Minimal guard: actual pointerdown capture focuses board with preventScroll, without
preventDefault/stopPropagation or gesture changes. Real board input therefore has a
board/descendant focus origin before promotion. DOM/assistive clicks without pointer
input can still preserve an explicitly focused external control. Cleanup, keyboard
Tab/Shift-Tab trap and Escape unchanged; no timeout increase or removed focus check.

Existing four promotion tests now deliberately begin with the outside toggle focused,
assert board-contained focus before opening, assert dialog's first button focused,
and retain final board focus/FEN assertions. Diagnostic JSON attachments record focus
before board input, before dialog, opened and closed. Existing Escape/trap/external
assistive-return regression remains unchanged. No new test cases: 34 total expected.
Need permitted desktop/mobile execution to confirm the candidate fix and focus
snapshots; E2E-02 is not declared fully resolved on static reasoning alone.

## SEC-02 — compatible dev-only lock update preserved

npm explain cross-spawn succeeds: root dev eslint@9.39.5 → cross-spawn@^7.0.6,
resolved 7.1.2. typescript-eslint@8.73.0 also reaches ESLint through peer dependencies;
there is one installed cross-spawn entry, dev:true. The only changed lock entry vs
HEAD is cross-spawn version/resolved/integrity; manifest, production packages and
all other dependency entries unchanged. No force fix, overrides or exclusions.

Official [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)
confirms affected 7.x >=7.0.0 <7.1.0, patched 7.1.0; 7.1.2 lies outside that range.
Advisory concerns Windows batch invocation; this is not used as a reason to waive
remediation or audit. Existing compatible update retained; dry-run and fresh audit
failed DNS, so zero known vulnerabilities is **not** newly established here.

## Actual checks / exit codes

Frontend commands from frontend; Git commands from root. Targeted E2E attempted
before code edits, again after changes, then full suite. Same webServer prerequisite
blocks all browser assertions; no failure was converted into a claimed PASS.

| Command | Exit / result |
|---|---|
| npm explain cross-spawn | 0 PASS, installed 7.1.2 dev chain above |
| npm audit fix --dry-run --json --fetch-retries=0 --fetch-timeout=15000 | 1 BLOCKED: registry DNS EAI_AGAIN |
| npm ci | 1 BLOCKED: esbuild postinstall spawnSync EPERM |
| npm audit --omit=dev | 1 BLOCKED: DNS EAI_AGAIN, no returned vulnerability inventory |
| npm audit | 1 BLOCKED: same DNS failure |
| npm run typecheck | 0 PASS |
| npm run lint | 0 PASS |
| npm test | 0 PASS: 155 tests, 5 files |
| npm run build | 0 PASS: Vite build, 39 modules |
| Targeted E2E: --grep 'UX02 toggle\|C04 promotion UI chooses\|promotion traps focus' --workers=1 | 1 BLOCKED: webServer cannot start |
| npm run test:e2e -- --forbid-only (dedicated /tmp output) | 1 BLOCKED: diagnostic log confirms localhost connect EPERM |
| npm run test:e2e -- --list | Discovery only, 34 cases; not an assertion pass |
| git diff --check; git status --short; new-file whitespace | 0 PASS |

Following failed ci, same-lock tooling was restored by npm ci --ignore-scripts
--offline --no-audit --logs-dir /tmp/chess-ux-sec02/npm-logs (exit 0). This is only
for available checks and does not satisfy ordinary npm ci. npm fetch retries/timeouts
bounded through config environment; no sandbox elevation/bypass. No pre-commit config.
Evidence logs/results.json under /tmp/chess-ux-sec02 are temporary local artifacts.
Owner's prior 27 PASS/6 FAIL/1 SKIP is baseline evidence, not the result of this patch.

## Read-only review / acceptance gaps

Separate final review checked this session's incremental changes plus retained UX
context, parser expectations for both marker lanes, pointer-only focus scope,
unchanged trap/cleanup, production dependency inventory and lock preservation.
No additional static correctness finding identified. Critical remaining evidence:
permitted instrumented mobile/desktop focus run, 33 E2E PASS/1 intended SKIP, normal
npm ci and fresh zero full/prod audit. No external independent acceptance claimed.

## Changed files

This session: frontend/src/App.tsx (pointer focus/comment),
frontend/src/chess/highlights.test.ts (strengthened existing case),
frontend/tests/highlights.spec.ts (separate SVG categories),
frontend/tests/chess.spec.ts (focus precondition/snapshots/assertions), this report.
Pre-existing lockfile 7.1.2 update and all other UX/roadmap/untracked work preserved.
No changes to highlight renderer, rules, opening data, training, Docker or server.

## How to verify

From an ordinary Fedora terminal permitting registry, lifecycle processes and Chrome:

```bash
cd ~/PycharmProjects/ChessOpeningLab/frontend
npm ci
npm explain cross-spawn
npm audit fix --dry-run
npm audit --omit=dev
npm audit
npm run test:e2e -- --forbid-only --grep 'UX02 toggle|C04 promotion UI chooses|promotion traps focus' --workers=1 --output=/tmp/chess-sec02-targeted
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e -- --forbid-only
cd ..
git diff --check
git status --short
```

Stop on an assertion failure, inspect focus JSON attachments/traces, retain assertion
and timeout. Verify both colors' check halos, marker semantics, promotion choices,
Escape/Tab/external control return, history/restart and training. Expect 33 PASS plus
one existing mobile mouse-drag SKIP at unchanged 34 cases, not just discovery.

## Risks / edge cases

Focus is now established on real board pointer input; assistive DOM activation must
continue returning to its external initiating control. Touch/drag/promotion behavior
requires actual browser verification. Original activeElement evidence is incomplete;
the report deliberately does not claim a proven mobile race or completed E2E-02 fix.
Newly recorded diagnostic data is local application UI focus only, no secrets.
Audit acceptance remains pending despite the installed version being outside this
specific advisory range. Production is unchanged; do not publish before acceptance.
