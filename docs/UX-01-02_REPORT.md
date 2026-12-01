# UX-01 / UX-02 — check halo and all-move previews

2026-12-01. **BLOCKED** for full acceptance: implementation and available checks pass;
normal npm ci and browser assertions are blocked by environment restrictions.
No observed test assertion failure remains. No commit/push/deployment performed.

## Preflight and test design

Branch `feat/mvp-0.1-home`, HEAD `4332e6acb550b9c7266626f880eb2c9317bbc367`.
Initial inventory: only untracked docs/REL-04_REPORT.md, preserved untouched.
AGENTS.md and repo-local .codex/config.toml absent, including ancestor AGENTS.md.
Read core/preview, App/squareStyles, CSS, opening/training integration, existing
unit/Playwright tests and configs, package scripts, existing roadmap and library
square-style rendering. Applied test-architect before edits, quality-gate for
execution and review-diff in a separate read-only self-review pass.

Pre-edit matrix (all mandatory, initially PLANNED):

| Requirement / ID | Oracle and level | Risk / fixtures / evidence |
|---|---|---|
| UX01-1 | chess.js check true → attacked side's king glows, including mate; defense/history/side changes update it. Unit + desktop/mobile E2E. | High presentation correctness; fixed FEN and actual Qh5+/g6 and Fool's Mate sequences; compare king square, computed CSS, game status. |
| UX01-2 | Selection and destination markers preserve halo. Unit + E2E. | Medium composition risk; select the checked king with all moves on/off; assert both outline and box-shadow. |
| UX02-1 | OFF/ON/OFF, move/history/restart/orientation updates. Unit + E2E. | High stale-state risk; fresh games and page, e4/e5, memoization follows GameState; exact marker/category/style and FEN assertions. |
| UX02-2 | Conditional moves distinguishable; no unsafe inactive-side data while in check. Unit + E2E. | High misleading-data risk; reuse existing preview safety, compare conditional flags, dashed rings, legal turn; no new move rules. |
| UX02-3 | Intersections retain both colors; captures differ from quiet moves; no state mutation. Unit. | Medium; synthetic knight/pawn overlap and EP fixture, exact categories and encoded SVG lanes, FEN/history snapshots. |
| UX02-4 | Keyboard toggle, touch/drag/promotion, training and mobile width remain functional. Existing regressions + E2E extensions. | High interaction risk; current promotion and both-color training scenarios run with all moves enabled, wrong move rejected without mutation; console/width checks. |

Unit isolation: fresh in-memory games, no services. E2E isolation: fresh Playwright
page/context and test-only Vite listener, no production side effects. Browser needs
Chrome and permitted localhost; discovery cannot prove rendering/interactions.
Execution commands come from package.json and playwright.config.ts; see gate below.
Implementation handoff was limited to presentation, tests and canonical roadmap;
review handoff checks these AC against final diff and actual/missing evidence.

## Implementation / UX

- boardHighlights is a pure presentation helper, using existing position/preview.
  The attacked king is located only when chess.js game.isCheck() is true; no custom
  check detector. Red inset shadow is composed last, separate from backgrounds and
  selection outlines. No animation. Mate retains the shadow with zero legal moves.
- Toggle uses native button keyboard activation, dynamic Russian name and aria-pressed.
  Default OFF; ON persists through in-session moves/restart/orientation/mode changes,
  OFF restores selected-piece-only markers. Reload resets the preference.
- Aggregate previews are destination unions, not attack maps or training advice.
  Blue allies and red opponents are relative to selected side; left/right lanes in
  each square keep both categories visible. Dot = quiet move, hollow ring = capture,
  additional dashed outer ring = conditional/unavailable-now preview. When quiet and
  capture share a color/destination (e.g. EP plus knight move), separate vertical lanes
  retain both symbols. Different pieces with identical categories are deduplicated.
- CSS backgrounds use locally generated encoded SVG (existing CSP allows data: images).
  No extra interactive DOM elements, event handlers on squares or pointer interception.
  Actual pieces/click/drag/touch/promotion keep their existing paths.
- Under check, existing preview suppresses the entire inactive-side preview; only
  legal check responses remain. The legend explains this limitation and the halo.
  Training legend distinguishes legal chess moves from accepted repertoire paths.
- React memoization tracks state/selection/toggle. No change to chess rules,
  opening data/graph, accepted training moves, import pipeline, dependencies or infra.
- Updated the existing ChessOpening_Lab_ROADMAP_updated.md, no duplicate roadmap.
  Includes Full Opening Database, Statistics, Backend, Stockfish, Advanced Training,
  Accounts/Monetization, Release Audits, Codex Marketing Pipeline and Public Launch.
  DONE/PARTIAL/PLANNED reflect existing scope; UX remains PARTIAL until browser gate.

## Actual checks

Commands ran from frontend, except git diff from repository root.

| Command | Result |
|---|---|
| npm ci | BLOCKED, exit 1: esbuild postinstall spawnSync EPERM |
| npm ci --ignore-scripts --offline --no-audit --logs-dir /tmp/chess-ux0102/npm-logs | PASS exit 0, tooling recovery only; not a substitute for normal npm ci |
| npm run typecheck | PASS exit 0, final code/tests |
| npm run lint | PASS exit 0, final code/tests |
| npm test | PASS exit 0: 155 tests in 5 files (147 existing + 8 new) |
| npm run build | PASS exit 0, Vite 7.3.8, 39 modules |
| npm run test:e2e -- --forbid-only | BLOCKED exit 1 before assertions; diagnostic repeat confirms localhost connect EPERM |
| npm run test:e2e -- --list | PASS discovery only: 34 cases, 3 files; no browser acceptance claim |
| git diff --check + explicit whitespace check of new files | PASS |

No pre-commit config. No browser assertion results or physical mobile check from this
session. Existing mobile mouse-drag skip retained; touch paths still have tests.
Temporary logs: /tmp/chess-ux0102. Last typecheck/lint/unit/build reran after final
helper-test and legend updates; docs-only changes do not invalidate those results.

## Separate read-only self-review

Checked final tracked diff **and new files**, matrix coverage, state dependencies,
marker deduplication, cross-color/capture composition, king shadow precedence,
existing selected-piece CSS, touch/drag/promotion call paths, training rejection and
untouched rules/data/infra/lockfile. No new correctness issue identified in that pass.
This is self-review, not an external independent release audit. Required missing
browser evidence prevents a full READY_FOR_REVIEW acceptance claim.

## Changed files

- docs/ChessOpening_Lab_ROADMAP_updated.md — canonical stages/statuses.
- frontend/src/chess/highlights.ts — pure aggregation, rendering styles and check halo.
- frontend/src/chess/highlights.test.ts — eight unit regressions.
- frontend/src/App.tsx — toggle, memoized styles, explanatory legend.
- frontend/src/style.css — toggle/legend styles.
- frontend/tests/highlights.spec.ts — six desktop/mobile cases with computed CSS,
  real moves, check/mate/history/reset, keyboard activation, side colors and console.
- frontend/tests/chess.spec.ts — drag and four promotion scenarios with toggle ON.
- frontend/tests/openings.spec.ts — wrong/illegal move rejection, completion/restart
  and both training colors with toggle ON.
- This report. Existing untracked REL-04_REPORT.md not part of this task's edits.

## How to verify

In ordinary Fedora terminal with lifecycle processes, localhost and Chrome available:

```bash
cd ~/PycharmProjects/ChessOpeningLab/frontend
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e -- --forbid-only
cd ..
git diff --check
```

Manual: npm run dev from frontend, open http://127.0.0.1:5173. Explore → toggle all
moves → e4 f6 Qh5+ → select black king → g6 → history back/forward. Repeat with black
orientation. Play f3 e5 g4 Qh4#; halo remains at e1, including toggle OFF. Check captures,
overlapping destinations, restart and training both colors with the mode enabled.
No env variables required. Do not expose Vite to LAN to work around sandbox.

## Risks / edge cases

Conditional preview is hypothetical, not an attack map or a promise of future
legality; under check it is deliberately absent. Aggregate destinations do not show
which individual source piece reaches them; selection remains available for detail.
Rendering, contrast and mobile interaction/performance still require actual browser
acceptance. All-move calculation visits every piece using existing preview/history
replay; memoization limits recomputation but physical mobile profiling was not run.
No claim that SVG/computed styles were visually accepted solely from unit tests.
