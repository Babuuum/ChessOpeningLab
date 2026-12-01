# DATA-01 — Full Opening Database

Status: **BLOCKED** for full acceptance until ordinary npm ci, fresh audits, browser
E2E and browser performance/DOM measurements succeed. Implementation and available
Node/integrity results are recorded below; no commit/push/deployment performed.

## Preflight / scope

Branch feat/mvp-0.1-home; baseline HEAD 04a036b08d5359f1662c0fd787347140acd869e0.
Only pre-existing untracked docs/REL-04_REPORT.md; preserved unchanged. No AGENTS.md
or repo-local .codex/config.toml found, including ancestor AGENTS.md. Applied
test-architect, quality-gate, review-diff, security-check. Read current roadmap,
README, OPEN/import documentation, importer/checksums/catalog/graph/training, tests
and configs. No backend, engine, database, external statistics or production dependency.

## Before / after schema and source

Same pinned local lichess-org/chess-openings source, CC0-1.0, commit
3ba6b20d31b2e6125cb0e6a2e792f400717d9d39. a–e TSV, COPYING and source.lock unchanged;
no download performed. SHA256, byte length and Git blob SHA1 checked before parsing.

| Item | Before | DATA-01 |
|---|---|---|
| Runtime JSON version | 1 | 2 |
| Opening fields | id, eco, name, moves: UCI[] | Same fields/types |
| Lines | 100, selected 10 per family | 3865, all valid unique records |
| Families (literal roots) | 10 | 149 |
| IDs | opening-001 etc., ordinal | opening- + full 64-hex SHA-256 |
| Graph positions / directed transitions | 123 / 123 | 7983 / 8192 |
| Import report | sourceRows/validRows/duplicates/rejected/selected | sourceCommit/familyCount/families/sourceRows/validRows/uniqueRows/duplicates/rejectedRows/rejected/imported/idPolicy/selection |

Source counts: **3865 read, 3865 valid, 3865 unique, 0 duplicates, 0 rejected**.
Valid count includes syntactically/legal valid duplicate rows before deduplication.
Global duplicates = validRows − uniqueRows, including across file boundaries.
No generated JSON was edited manually; npm run import:openings generates both outputs.

Canonical identity is JSON.stringify([eco, exactName, UCI[]]) encoded UTF-8. Exact
triples deduplicate globally; ECO/name/UCI lexical sort is independent of input order.
Full SHA-256 avoids ordinal changes when another record is inserted; duplicate digest
for distinct records fails generation. Unit test forces a hash collision and checks
order/insertion invariance. Whitespace/PGN notation differences yielding the same UCI
line deduplicate; different ECO/name/move order remains a separate record.
Name/ECO/move changes intentionally create a new ID. Migration from ordinal IDs is a
schema change; the app has no persisted user progress or URL IDs to migrate.

## Grouping and full catalog

Exact source name prefix before the first colon is a display grouping, not a claim
of a universal historical taxonomy. Commas and similar-looking names do not merge.
Examples like King's Indian Attack, with Bf5 stay separate source roots. The original
full name and ECO are preserved on every row; 266 ECO/name keys occur more than once
with different lines/positions. SAN descriptions and stable row IDs distinguish them.

All 139 previously absent roots are added. Examples: Queen's Gambit, Queen's Gambit
Accepted, Nimzo-Indian, Pirc, Catalan, Grünfeld, Dutch, Réti, Scotch, Petrov's and
King's Gambit. Complete 149-root counts are in generated
[import-report.json](../frontend/data/chess-openings/import-report.json); the previous
10 roots remain and now contain all their confirmed variants.

| Required family | Lines |
|---|---:|
| Caro-Kann Defense | 110 |
| King's Indian Defense | 119 |
| Queen's Gambit | 1 |
| Queen's Gambit Accepted | 63 |
| Queen's Gambit Declined | 211 |
| Sicilian Defense | 400 |
| French Defense | 212 |
| Ruy Lopez | 235 |
| Italian Game | 187 |
| English Opening | 176 |

Search scans every record, case-insensitive, all query words required in ECO/name.
It resets paging, so a previously unmounted variant can be found immediately.
Searching "Scandinavian Defense" also legitimately finds Scandinavian-named branches
of other roots; use B01 to narrow to its 45-row family. No text similarity grouping.

Rendering is bounded by design: 10 family cards and 10 variants per expanded card,
maximum 100 variant rows. Pagination replaces rows; collapsed families mount zero
variants. Search auto-expands only the visible page's matching families. Controls are
native buttons, aria-expanded/aria-controls with unique IDs; row actions reference
SAN descriptions for identical titles. Keyboard collapse/paging and mobile wrapping
are covered by the prepared E2E. These bounds are code invariants, not measured browser
DOM counts; actual DOM results are BLOCKED below.

## Graph and measured optimizations

Existing key contract unchanged: board, turn, castling rights, legal EP; counters
ignored. All 37700 source plies traverse the graph. Every unique logical edge is
validated via chess.js once and reused across common prefixes/transpositions.
All line paths and terminal line IDs remain; multiple terminal names/line identities
are supported. This source has 0 nodes with multiple terminal aliases and 0 cyclic
source paths; synthetic alias/transposition/cycle fixtures exercise those contracts.

Only two measured bottlenecks optimized:

1. Full old buildIndex repeatedly replayed shared source prefixes (~5.2s). New
   buildIndex reuses validated position/UCI edges; independent full replay confirms
   every key/SAN/transition/terminal and exactly the same 7983/8192 graph size.
2. Old trainingPlan rebuilt reverse edges on every selection (median ~4.2ms, max
   ~24.1ms on 30 sampled targets). Reverse links are now built once with index.
   Per-target BFS distances still compute only ancestors; worst case O(V+E), with
   O(ancestor nodes/edges) actual traversal. No unbounded target-plan cache added.

No change to training acceptance, visited-position safety, selected target,
opponent preference or one-reply behavior. Search already below a few ms; no extra
search index added. Graph size is independent of mounted catalog rows. Full index
still builds synchronously at initial module load; initial browser readiness needs
measurement, and is not equated with switching a preloaded variant.

## Performance evidence

Node 22.23.1 / Vite 7.3.8 on this Fedora execution environment. Actual model compiled
with existing Vite tooling; compilation excluded from timed sections. Three index
runs, 100 searches across five queries, 30 evenly distributed target selections.
Values vary with JIT/host contention and are not browser/mobile timings.

| Metric | Baseline 100 | Full before optimization | Full optimized (final build) |
|---|---:|---:|---:|
| JSON bytes | 11906 | 883111 | 883111 |
| Index run ms (three) | 143.87 / 86.25 / 59.22 | 5357.16 / 5135.30 / 5190.83 | 2138.42 / 1866.63 / 1667.03 |
| Search median / max ms | 0.033 / 0.329 | 0.814 / 2.227 | 1.616 / 2.307 |
| Plan median / max ms | 0.125 / 0.629 | 4.222 / 24.101 | 0.019 / 0.399 |
| Plan + both starts median / max ms | 1.548 / 2.859 | 5.202 / 25.163 | 0.675 / 2.779 |
| Grouping ms | not measured | not measured | 5.771 |
| Built JS bytes | 368320 | not built at this stage | 1241160 |
| Gzipped JS (Vite output) | 112.83 kB | not built | 327.77 kB |

A separate post-optimization sample gave 1682/1448/1453ms index and 0.024ms median
plan; the table uses the last serial recorded run, not the fastest observed value.
A run concurrent with typecheck/lint took 2039–3081ms for index construction;
benchmark variability is retained as a limitation, not treated as a browser guarantee.
Full-before-optimization benchmark's bundle field belonged to the old dist and is
not used as a full-bundle measurement. Final full bundle measured after build.
Vite emits its >500kB chunk warning; threshold/configuration not weakened. Full
JSON is embedded locally, no runtime source requests.

Browser open/search/select wall times and closed/expanded DOM element counts:
**BLOCKED / NOT_MEASURED**. scripts/benchmark-catalog.mjs attempts desktop/mobile
Chrome against explicit IPv4 loopback; browser launch failed setsockopt EPERM.
No alternate sandbox/network route attempted. It records catalog opening, search,
selection, closed/expanded/searched DOM counts and checks bounds/console/width.
Its timings include Playwright action overhead, not just React commit time.

## Test design / actual evidence

Pre-edit mandatory matrix D1–D6 recorded in commentary; shared fixtures are pinned
local TSV and fresh in-memory games/browser pages, with no external data/services:

| ID | Contract/oracle | Level and risk |
|---|---|---|
| D1 | Every valid exact triple, global duplicates, stable unique IDs and collision rejection; source checksums | Unit + import/integrity; high |
| D2 | Group/search IDs form the full set; Accepted/Declined separate, complete names/ECO | Unit + browser pagination; high |
| D3 | Independent chess.js replay of each line/edge/key/SAN, all terminals reachable and aliased | One integrity process + synthetic fixtures; high |
| D4 | Every chosen target reachable for white/black, wrong moves unchanged, bounded acyclic replies | Integrity + unit + E2E; high |
| D5 | Closed variants unmounted; global deep search, replacement paging, keyboard/mobile and chosen-line context | Playwright; high |
| D6 | Actual Node timings/bytes and browser timings/DOM, no synthetic PASS | Benchmarks; medium |

First complete independent integrity run: **PASS**, 3865 lines, 7983 positions,
8192 edges, **7730 both-color training cases**, max training 36 plies, no repeated
training positions/wrong targets. Elapsed 391454ms (~6.5min). This is a finite
single process, not thousands of workers/test instances. Heavy data coverage moved
out of 100 parameterized Vitest cases and expanded to every full-source line/color.
No Vitest timeout increased. Wrong-move, illegal-move, transposition, cycle and
selected-target unit scenarios retained. Final npm test reruns the package checker.

Final Quality Gate results:

| Final command (frontend unless noted) | Exit / result |
|---|---|
| npm ci | 1 BLOCKED: esbuild postinstall spawnSync EPERM |
| npm audit --omit=dev | 1 BLOCKED: npm registry DNS EAI_AGAIN |
| npm audit | 1 BLOCKED: same DNS failure, no fresh vulnerability inventory |
| npm run typecheck | 0 PASS |
| npm run lint | 0 PASS |
| npm test | 0 PASS: 66 Vitest cases + full integrity including 7730 training cases |
| npm run import:openings -- --check | 0 PASS, exact generated bytes and pinned checksums |
| npm run build | 0 PASS, Vite chunk-size warning retained |
| npm run test:e2e -- --forbid-only --workers=1 | 1 BLOCKED before assertions, localhost connect EPERM |
| python3 -B -m unittest discover -s infra -p 'test_*.py' -v (root) | 0 PASS, 4 tests |
| git diff --check (root) and explicit new-file whitespace | 0 PASS |
| npm run test:e2e -- --list | 0 discovery only: 34 cases, 3 files; no browser PASS claim |

Final integrity run repeated successfully in npm test: 379057ms, same 3865/7983/8192
counts, 7730 training cases and max 36 plies. Normal npm ci failed; identical-lock
install with --ignore-scripts --offline --no-audit restored dev tooling (exit 0) solely
for available checks. This is not a normal npm ci PASS. No dependency or lock updates.
Fetch retries/timeouts bounded through npm config environment; no sandbox bypass.
No pre-commit config. Temporary evidence: /tmp/chess-data01/gate-results.json and logs.

## Review / YouTrack

Separate read-only self-review covered all tracked diff and new scripts, source
validation, deterministic/collision policy, grouping coverage, alias identities,
edge-cache correctness, reverse-graph lifetime, selected training target, bounded
mounted rows and keyboard controls. Full replay/training evidence validates graph
changes. Existing UX-01/02, BUG-01 and promotion tests retained; R01 expanded for full
paging/search and a second-page selected line trained both colors.

Review caught two test/tool assumptions and corrected them: a broad Scandinavian
search legitimately returns other roots, so the single-family scenario includes B01;
benchmark expansion now uses stable button labels rather than shifting nth-locators.
E2E waits for the actual new row/page, without timeout inflation. Typecheck/lint reran
after these refinements. Browser acceptance and real initial-load performance remain
open; self-review is not an external independent release audit.

YouTrack find_projects(query=Chess) returned transport error; no suitable project
verified and no issue created/updated. Prepared DATA-01 title/scope and AC are D1–D6
above, with this report/import-report/benchmark/gate evidence for later publication.
MCP failure did not block implementation. No remote writes were attempted.

## Changed files

- README.md; docs/ChessOpening_Lab_ROADMAP_updated.md; this report.
- frontend/src/openings/import.ts and scripts/import-openings.mjs: full import/ID/report.
- Generated frontend/src/openings/data.json and data/chess-openings/import-report.json.
- frontend/src/openings/model.ts: unique-edge reuse, cached reverse graph, exact grouping,
  terminal line identities; catalog.ts uses computed grouping.
- frontend/src/openings/OpeningCatalog.tsx and src/style.css: bounded paging and controls.
- frontend/src/openings/openings.test.ts and tests/openings.spec.ts: full-source contracts.
- frontend/scripts/check-openings.mjs, benchmark-openings.mjs, benchmark-catalog.mjs.
- frontend/package.json: test includes exhaustive checker; benchmark command added.

Protected source TSV/license/lock, dependency lock, chess rules, UX highlighting and
promotion implementation, Docker/infra/deployment unchanged. Existing REL-04_REPORT.md
preserved. Git index untouched; no commit/push/tag.

## How to verify

In ordinary Fedora terminal permitting registry/lifecycle processes/Chrome/localhost:

```bash
cd ~/PycharmProjects/ChessOpeningLab/frontend
npm ci
npm audit --omit=dev
npm audit
npm run typecheck
npm run lint
npm test
npm run import:openings -- --check
npm run build
npm run benchmark:openings
npm run test:e2e -- --forbid-only --workers=1
cd ..
python3 -B -m unittest discover -s infra -p 'test_*.py' -v
git diff --check
```

Full npm test deliberately takes several minutes; progress every 500 targets. For
browser metrics, start npm run dev in frontend, then run in a second terminal:

```bash
cd ~/PycharmProjects/ChessOpeningLab/frontend
node scripts/benchmark-catalog.mjs
```

Default http://127.0.0.1:5173, optional BENCH_BASE_URL accepts only IPv4 loopback HTTP.
No env vars needed otherwise; no runtime/build data download. Import reproduction:
`npm run import:openings` then `npm run import:openings -- --check`; both use local TSV.

## Risks / edge cases / next stage

- E2E and real browser DOM/open/search/select times NOT_VERIFIED; physical mobile not
  tested. Do not equate Node timings or static row bounds with browser measurements.
- Full local JS ~1.24MB / gzip ~328kB and eager index construction increase initial load;
  measured startup bottleneck improved but not removed. Consider worker/lazy loading
  only after actual browser profiling; no chunk-limit suppression here.
- A one-ply source line finishes automatically when training black, as before.
  Training accepts known acyclic paths to the chosen terminal, including transpositions,
  not necessarily only the canonical sequence; every target validated for both sides.
- Literal colon roots preserve names without a historical synonym taxonomy. Search may
  return matching variants across several roots. Matching source count is not popularity.
- Source and generated-ID contract are pinned; changing name/ECO/moves changes ID.
  Reimport and full checks required after source or chess.js updates.
- DATA-02 is **aggregated Lichess game statistics**: white/draw/black counts per
  continuation, source, sample size/date, filters and deduplication. No game downloads,
  winrate, popularity or engine evaluations implemented in DATA-01.
