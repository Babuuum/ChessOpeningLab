# DATA-02B-02 — Batch Statistics Pipeline

Дата: 2026-12-02. Baseline/HEAD: `18948d5fd4cd4cb769a141665627347b9b7c2b90`,
ветка `feat/mvp-0.1-home`. **BLOCKED** по обязательным browser/npm audit gates среды.
Пакетный pipeline реализован и проверен offline. Полный или ограниченный реальный
сетевой прогон, commit/push/deployment не выполнялись.

## Preflight и план

AGENTS.md и repo-local `.codex/config.toml` не найдены. Прочитаны roadmap,
DATA-01/02A/02B-01 reports, Collector, manifest/normalization, exporter и frontend
statistics validator. Исходное рабочее дерево: только untracked
`docs/REL-04_REPORT.md`; он не изменён. Baseline совпадает с заданием.

Классификация orchestrate: FEATURE/CHANGE, L2 — persistent progress, внешнее API,
retry/quota/concurrency и ограниченное сетевое исполнение. Последовательность:
BATCH-01 offline graph plan → BATCH-02/03 bounded executor/state → BATCH-04/05
coverage/merge → BATCH-06 quality/security/review. Реализация выполнялась в impl;
планирование/test design и итоговый review — отдельные фазы без запуска агентов.
Независимый release review этим self-review не заменяется.

Матрица была задана до реализации (PLANNED); ниже фактическое evidence:

| ID / AC | Oracle / сценарий / уровень | Риск, предпосылки, gate | Evidence |
|---|---|---|---|
| B1 / BATCH-01 | Полный replay DATA-01; unique четырёхпольные keys; exact edge union; пакеты ≤20; deterministic regeneration. Node/Python integration. | Высокий риск потерь. Pinned локальный JSON, chess.js, временные файлы; обязательный. | PASS: full plan regenerate/check, 7983/5579/2404/8192, fixture aliases и boundaries |
| B2 / BATCH-02 | 0 HTTP в default dry-run; максимум 5 новых позиций и общий бюджет attempts включая retries и следующий пакет. Unit. | Высокий риск лишних запросов. Fake transport/clock, temp cache; обязательный. | PASS: no-write dry-run, retry/boundary/budget assertions |
| B3 / BATCH-03 | Cached resume без auth; snapshot authoritative после crash; 401/403/429; 5xx/network; SIGINT/lock; corrupt state. Unit/process. | Высокий риск утраты/обхода cooldown. Fake errors/clock, настоящий второй OS process держит flock; обязательный. | PASS: interrupted/crash resume, checksum failure, invalid snapshot/rate state, cross-process exclusion |
| B4 / BATCH-04 | Missing=UNKNOWN, present total0=ZERO, other=KNOWN; coverage строго position/UCI. Unit/integration. | Высокий риск ложной статистики. Synthetic counts только в tests; реальные 10 cache records groups только readonly. | PASS: partial top-N, real pilot 84 covered / 120 returned / 10 cached |
| B5 / BATCH-05 | Только полные пакеты одной cohort, whitelist, ≤20/shard, checksum/index publish, повторный merge без мутации cache. Integration/security. | Высокий риск смешения/публикации. Temp output и private local artifacts; обязательный. | PASS: 24 fixture positions / 2 shards, partial batch skipped, interrupted publish preserves index |
| B6 / BATCH-06 | Существующие loader/UI/training regressions и Quality Gate. | Обязательный; browser и registry требуют разрешённой среды. | Python/TS/build результаты ниже; Playwright/audit BLOCKED |

Неизвестны практический максимум `moves`, скорость длительного сетевого сбора,
фактическая полнота Top-N, будущие rate limits и условия публичного распространения
агрегатов. Эти сведения не подменяются предположениями или повторными запросами.

## Фактический offline-план и dry-run

Plan ID: `plan-b8f2c267f1581f1649dd273fc272516f148fd52b27a12860386835193af9b503`.
DATA-01 SHA-256: `ae92f40edac82c73197801a9513a12425c42c7f1c5a67c2bf286fea37ec1f2cd`.
Источник opening lines: pinned Lichess CC0
`3ba6b20d31b2e6125cb0e6a2e792f400717d9d39`.

| Метрика | Результат |
|---|---:|
| Именованные линии DATA-01 | 3865 |
| Все уникальные позиции | 7983 |
| Требуют Explorer: позиции с продолжениями | **5579** |
| Конечные позиции без продолжений, не запрашиваются | **2404** |
| Каталоговые переходы | **8192** |
| Пакеты | **279**: 278 × 20 + 19 |
| Объём файлов offline-плана | 9 702 997 bytes |
| Валидные cache hits в требуемых позициях | **10** |
| Минимум запросов без кеша, одна cohort | **5579** |
| Потенциально остаётся, текущая cohort | **5569** |
| Реальных HTTP-запросов DATA-02B-02 | **0** |
| Новых загруженных позиций | **0** |

Cohort пилота не менялась:
`stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9`,
Lichess/standard, 2025-01..2025-12, classical+rapid, ratings buckets
1600/1800/2000, movesLimit=12. Только этот существующий DATA-02A dataset
использовался в реальном offline audit. Новые cohort автоматически не создаются.

Default dry-run: status=DRY_RUN; CACHED=10, PENDING=5569, COMPLETE/BLOCKED/INVALID=0;
requests=0. Повторный запуск дал те же counts и не изменил snapshots либо
pilot `checkpoint.json`. По всему графу: returned moves=120, covered catalog=84,
missing/UNKNOWN=8108, coverage=84/8192=1.02539%. По старому пилотному подмножеству
сохраняются 84/123 covered и 39 missing. Эти знаменатели не смешиваются.

Оценка объёма: 18 588 bytes / 10 валидных pilot snapshots = 1858.8 bytes/position;
при **предположении той же средней величины** весь cohort snapshot cache ≈10 370 245
bytes (10.37 MB), без plan/journal/index/shards/filesystem overhead. Это extrapolation
с малой и смещённой выборки, не измерение полной базы и не upper bound.

Оценка времени: при интервале минимум 2 s между attempts только паузы на оставшиеся
5569 успешных first-attempt запросов займут минимум 11136 s (3:05:36).
Без кеша — 11156 s (3:05:56). Latency, начальный cooldown, retries/429 и ручные
остановки увеличивают время. Один run ограничен пятью новыми позициями, поэтому
это расчёт для будущего отдельно разрешённого процесса, не доступный unlimited mode.
Полный network throughput в этой задаче не измерялся.

## BATCH-01 — planner и целостность

`node tools/prepare_stats_batches.mjs` строит новый каталог
`.local-data/stats-batch-plan` только offline. Непустой существующий план не
перезаписывается. `--check <directory>` заново воспроизводит граф из текущего DATA-01
и сравнивает содержимое всех ожидаемых файлов без записи.

Planner проигрывает каждое уникальное edge через существующий chess.js,
объединяет общие prefixes/transpositions по тому же FEN key и проверяет legalMoves
всех требуемых позиций. Терминалы остаются в graph, но отсутствуют в HTTP batches.
Сортировка — лексикографическая по positionKey, без зависимости от display names.
SAN, обычный UCI и castling aliases берутся из chess.js. Свои шахматные правила
не создаются, данные DATA-01 не редактируются.

```text
stats-batch-plan/
  plan.json     schemaVersion=1, catalog fingerprint, graphSha256,
                requiredPositions, terminalPositions,
                batches[{file,sha256,positions}], planId
  graph.json    [{positionKey,catalogMoves}] — все позиции, включая терминалы
  batch-NNNN.json
                DATA-02A manifest schemaVersion=1, catalog,
                positions[{id,positionKey,fen,legalMoves,catalogMoves}] <=20
```

Plan ID вычислен из полного index metadata с file hashes. На каждом resume:
current DATA-01 hash, plan ID, graph/batch SHA-256, sizes, complete sorted union,
уникальность keys и manifest identities проверяются заново. Любые missing/duplicate
position, несовпадение catalogMoves, повреждение или чужой catalog блокируют работу.
SHA-256 обнаруживает повреждения; это не подпись против владельца, способного
переписать весь план и hashes. Независимая source replay проверка — Node `--check`.

## BATCH-02/03 — исполнение и долговременное состояние

`tools/stats_batch.py run` по умолчанию **не обращается к сети**. Обязательны
`--position-limit 1..5` и `--attempt-budget 1..15`, включая dry-run. `--execute`
явно включает ограниченный сетевой прогон. Бюджет attempts общий для всех пакетов,
включает failed/retried HTTP calls; до sleep/запроса сверх бюджета выполнение
останавливается. Unlimited loop, scheduler и флаг полного сбора отсутствуют.
Нельзя обходить этот предел shell-циклом без отдельной авторизации полного сбора.

Executor держит существующий общий `collector.lock` **на весь процесс** — между
пакетами он не отпускается. Используется тот же root `rate.json`, а не отдельный
файл на dataset/plan/package. Параллельный Collector, batch executor и aggregator
получают BLOCKED; блокировка nonblocking. При чтении rate state проверяется finite
неотрицательный timestamp. Неверный state не превращается в «можно запрашивать».

Вызовы используют **Collector.fetch** с прежним transport/normalization/retry:
последовательно, ≥2 s spacing; 401/403 stop без retry; 429 сохраняет ≥60 s либо
более длинный Retry-After и прекращает весь run; network/5xx — bounded retries.
Смена dataset/package не обходит cooldown. Не удалять rate.json и не создавать
новый cache directory для обхода паузы. Только env `LICHESS_API_TOKEN`, не аргумент
CLI и не frontend. Ошибки выводятся фиксированными reason codes, без raw exception,
URL, headers или body.

Минимальные изменения Collector:

1. Опциональный attempt_budget, default None — старые вызовы сохраняют поведение.
2. HTTPError закрывается явно: Python 3.14 обнаружил ResourceWarning с текстом
   HTTP error (в тесте — canary). Закрытие устраняет утечку error text через warning;
   существующий regression test усилен проверкой closed, а не ослаблен.

`Collector.run` и per-position snapshot schema не переписаны. Его старый pilot
`checkpoint.json` не перезаписывается пакетным executor. Отдельное глобальное состояние:

```text
cache/<datasetId>/plans/<planId>.json
  schemaVersion=1, planId, datasetId,
  positions[id] {
    status: PENDING|CACHED|COMPLETE|BLOCKED|INVALID,
    catalogMoves, returnedMoves, coveredCatalogMoves, missingCatalogMoves,
    coverageFraction, fetchedAt, moves:{uci:UNKNOWN|ZERO|KNOWN}
  }, stateSha256
```

CACHED — валидный snapshot найден при audit/resume; COMPLETE — результат исполнен
этим pipeline. BLOCKED сохраняется для незавершённой позиции при последующем audit,
но она доступна для явной повторной попытки после устранения причины. INVALID
никогда не перезаписывается автоматическим скачиванием. FAILED неизвестного schema
также не принимается за завершение. Удалённый/исправленный оператором snapshot
проверяется при следующем запуске; несовместимые metadata автоматически не заменяются.

Journal записывается атомарно с checksum и fsync; snapshot также атомарен. Snapshot
является источником истины: после crash между его сохранением и записью journal
resume обнаружит готовый валидный файл и не скачает его снова. Повреждение journal
останавливает запуск без молчаливого reset; нужен осознанный owner recovery из копии
или offline восстановление journal по snapshots после проверки причины. SIGINT
сохраняет BLOCKED и результат INTERRUPTED/exit130; OS lock освобождается. SIGKILL
может оставить старый journal, но не требует повторного скачивания готовых снимков.

Dry-run не меняет кеш. Опциональный `--report .local-data/stats-batch-audit.json`
сохраняет отдельный atomic sealed audit вне кеша с coverage каждой позиции.

## BATCH-04/05 — покрытие и merge

Наличие API response не означает полного покрытия. Coverage пересчитывается как
intersection каталоговых UCI с возвращёнными UCI. Статусы ходов:

- UNKNOWN: записи нет, включая неполученную позицию. Counts/проценты не изобретаются.
- ZERO: запись присутствует с total=0; это покрытый, известный результат.
- KNOWN: присутствуют ненулевые счётчики.

Даты берутся только из валидных snapshots; ненаблюдаемой позиции дата не назначается.
У всех глобальных сумм один positionKey учитывается один раз.

[Официальная Lichess спецификация](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/tags/openingexplorer/lichess.yaml)
и [Masters спецификация](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/tags/openingexplorer/masters.yaml)
определяют moves как число наиболее частых ходов, default12; числового maximum
для этого параметра не публикуют. Нельзя обещать полноту при 12 или считать локальный
cap64 гарантированным API maximum. Текущий top12 сохранён. Другие limits/filters и
повторные запросы ради улучшения coverage не запускались: нет evidence выгоды.

`stats_batch.py aggregate` — offline и read-only для cache, с тем же lock и полной
проверкой snapshots/cohort/journal. Только пакеты со всеми валидными позициями
экспортируются; PENDING/BLOCKED/INVALID не становятся завершёнными через merge.
Результат в `.local-data/stats-batch-aggregate/`:

```text
index.json: schemaVersion=1, kind=opening-statistics-shards, planId, datasetId,
            dataset {source,variant,since,until,speeds,ratings,movesLimit,catalogDataSha256},
            progress (все проверенные snapshots), exportedPositions,
            chunks[{file,sha256,positions:[id],positionKeys,coverage}]
batch-NNNN-<content-sha>.json:
            schemaVersion=1, datasetId, dataset, coverage,
            positions[{positionKey,fetchedAt,positionCounts,
                       moves[{uci,white,draws,black,total}]}] <=20
```

Chunks сохраняют source/filter/date provenance, не содержат player names, token,
raw API headers/body, labels или apiUci. Content-hash filenames сохраняют старые
файлы при новой публикации. Index atomic publish выполняется последним: при сбое
предыдущий index и указанные им chunks остаются доступны. Ничего не удаляется.
Повторный merge идентичен по содержимому. Существующий index другой cohort/plan
не заменяется молча. CLI output разрешён только внутри
`.local-data`, отдельно от cache; Git игнорирует все эти артефакты.

Фактический merge текущего пилота: **0 полных пакетов**, **0 exported positions**.
10 pilot snapshots распределены по неполным пакетам нового sorted full plan.
Progress всё равно показывает 10 cached/84 covered. Создан только честный пустой
index, а не искусственно полный статистический набор. Merge двух полных пакетов
(24 позиции) проверен на изолированном mock-кеше, не в production.

Frontend не менялся. Текущий pilot JSON и validator cap20 сохранены. Future adapter
может загрузить index, найти positionKey → chunk, проверить fingerprint и загрузить
только нужный shard ≤20; весь набор не добавляется в JS bundle. Это контракт
следующего этапа, не реализованный runtime loader или принятая публикация.

## Quality Gate

| Команда | Фактический результат |
|---|---|
| `python3 -B -m unittest discover -s tests -p 'test_*.py' -v` | PASS, 47 tests, 47.440 s, exit0 |
| `python3 -B -m unittest discover -s infra -p 'test_*.py' -v` | PASS, 4 tests, 0.432 s |
| `npm run typecheck` | PASS, exit0 |
| `npm run lint` | PASS, exit0 |
| `npm test` | Первый run FAIL: 72 PASS / 1 timeout5000ms в существующем graph test при параллельной CPU-нагрузке. Изолированный повтор PASS, exit0: 73 unit (8.52 s), replay 3865 lines / 7983 positions / 8192 edges, 7730 training cases; integrity 396416.64 ms. Тесты/timeout не менялись |
| `npm run build` | PASS, exit0. Прежние asset hashes и JS 1257.30kB / gzip332.35kB; существующее предупреждение chunk>500kB |
| `npm run test:e2e -- --forbid-only --workers=1` | BLOCKED, exit1: config.webServer не смог стартовать; assertions не исполнялись |
| `npm audit --fetch-retries=0` | BLOCKED, exit1: EAI_AGAIN registry.npmjs.org |
| `npm audit --omit=dev --fetch-retries=0` | BLOCKED, exit1: EAI_AGAIN registry.npmjs.org; не подтверждает 0 vulnerabilities |
| `git diff --check` | PASS, exit0; новые файлы также проверены отдельно |

pytest/ruff/black/pre-commit не предусмотрены найденной repo configuration; новые
инструменты не устанавливались. Mock transport покрывает HTTP 401/403/429,
network/5xx, retries и budget; настоящие API errors и network throughput не измерялись.
Тесты сохраняют только temp fixtures, очищают их через TemporaryDirectory, не
подменяют production statistics. Полный план дважды воспроизводится offline в tests.

## How to verify

Из корня Fedora checkout, где установлены существующие frontend dependencies:

```bash
# Создание один раз; текущий непустой план не перезаписывать.
node tools/prepare_stats_batches.mjs
# Повторная проверка от DATA-01 без записи:
node tools/prepare_stats_batches.mjs --check .local-data/stats-batch-plan
python3 -B tools/stats_batch.py run \
  --dataset-id stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9 \
  --position-limit 5 --attempt-budget 10 \
  --report .local-data/stats-batch-audit.json
python3 -B tools/stats_batch.py aggregate \
  --dataset-id stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9
python3 -B -m unittest discover -s tests -p 'test_*.py' -v
python3 -B -m unittest discover -s infra -p 'test_*.py' -v
cd frontend
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e -- --forbid-only --workers=1
npm audit
npm audit --omit=dev
cd ..
git diff --check
```

CPU-heavy full-plan replay и frontend tests следует запускать последовательно на
этой машине. Не увеличивать timeout и не ослаблять tests для скрытия нагрузки.
Если порт5173 занят, проверить владельца сервера; не останавливать чужие процессы.
Для E2E нужен разрешённый localhost и Chrome текущего Playwright config; для audit
нужен registry DNS/network. В этой среде обходы sandbox не предпринимались.

### Только ограниченный сетевой smoke на Fedora владельцем

Следующая команда **не запускалась** в DATA-02B-02. Она не разрешает full import,
не должна оборачиваться в цикл. Один run — максимум 5 новых позиций и 10 attempts.
Использовать существующий общий кеш, не удалять rate/checkpoint/старые snapshots.
После source `--check` и offline dry-run:

```bash
read -rsp 'Lichess API token: ' LICHESS_API_TOKEN
export LICHESS_API_TOKEN
python3 -B tools/stats_batch.py run --execute \
  --dataset-id stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9 \
  --position-limit 5 --attempt-budget 10
unset LICHESS_API_TOKEN
```

Проверить requests≤10, newPositions≤5 и checksum global journal. После 429 не
создавать другую cohort/cache для обхода cooldown; повторная явная команда соблюдает
его сама. Resume после прерывания должен увидеть сохранённые snapshots как cached.
После BLOCKED исправлять причину, а не автоматически запускать оставшиеся пакеты.
Новые cohort требуют отдельных явно заданных DATA-02A metadata/source/filter hash;
несуществующий dataset CLI не создаёт молча. Кеш является доверенным локальным
каталогом; не использовать shared writable directory, symlinks или NFS locks.

## Review handoff

Review scope: baseline18948d5 → текущий diff, BATCH-01..06 AC и матрица выше.
Read-only reviewer должен проверить union source graph, seals/normalization, shared
lock/rate, попытки до retry, crash recovery, отсутствие mixed cohorts/секретов и
ignored shards. Непройденные browser/audit checks не считать успешными по static
review. Independent reviewer/process здесь не запускался. Read-only self-review/security
проверили source graph union, SHA/journal, budget/cooldown, cohort изоляцию и
whitelist. Найденный риск замены aggregate index другой cohort устранён: такой
output теперь отвергается, как и output внутри cache; добавлен negative test.
Дополнительных блокирующих code findings не найдено. Browser/audit gates остаются
открытыми и не выдаются за PASS.

## Changed files

- `tools/prepare_stats_batches.mjs`: offline graph/batch plan и `--check`.
- `tools/stats_batch.py`: dry-run, bounded execution, global journal, coverage, merge.
- `tools/opening_stats.py`: optional attempt budget и закрытие HTTPError.
- `tests/test_stats_batch.py`: batch unit/process/integration/negative tests.
- `tests/test_opening_stats.py`: усиленная проверка закрытия HTTPError.
- `README.md`, `docs/ChessOpening_Lab_ROADMAP_updated.md`, этот report.

Local-only ignored artifacts: full plan, audit и aggregate index. Frontend source,
pilot data, dependencies/lockfile, opening data, infra/Ubuntu не менялись.
`docs/REL-04_REPORT.md` сохранён. Staging/commit/push/tag/deployment не выполнялись.

## Risks / edge cases

Полный сетевой сбор не выполнен и не разрешён. Через этот CLI подготовлен только
контролируемый small-run процесс; нет доказанной полной Top-N coverage. Данные API
стареют, набор не является атомарным состоянием удалённой базы. Целостность файлов
не заменяет проверку достоверности источника. Пользователь с доступом на запись
может удалить cooldown — это запрещённая операторская операция, а не защита от
злонамеренного владельца. Системное время и локальный filesystem/locks должны быть
исправны. Planner после аварии может оставить private `.pending-*` directory;
не удалять его или cache автоматически без проверки. Shard adapter и приёмка
полного UI — следующий этап. Условия публичного распространения агрегатов Lichess
и особенно Masters остаются открытыми; CC0 исходных opening lines не выдаётся за
автоматическую лицензию всей статистики. Публичная раздача/local build публикация,
массовая загрузка и deployment требуют отдельного решения владельца.
