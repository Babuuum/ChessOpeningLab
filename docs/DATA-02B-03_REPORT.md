# DATA-02B-03 — Controlled Statistics Collection

Дата: 2026-12-03. Ветка `feat/mvp-0.1-home`, baseline/HEAD:
`db2d049f2be1282e1dc7dcd0b5e360383115b3c9`.
**BLOCKED** по обязательным browser/audit и native systemd verification gates среды.
Контроллер реализован и проверен offline. Реальных HTTP-запросов к Explorer в этом
этапе **0**; controller init на рабочем кеше, установка/активация timer, полный импорт,
commit/push/deployment не выполнялись.

## Preflight, решения и неизвестные

AGENTS.md и repo-local `.codex/config.toml` не найдены. Прочитаны DATA-02A,
DATA-02B-01/02 reports, roadmap, Collector/batch/export contracts и tests.
Начальное дерево: только untracked `docs/REL-04_REPORT.md`; он не изменён.
Skills применены по фазам: orchestrate/test-architect → impl → quality-gate →
read-only review-diff/security-check → docs-update. Отдельные агенты не запускались.

Повторно использованы Collector.fetch, HTTP transport/retry/normalization,
batch.load_plan/dataset/scan/summary/run, общий flock и rate.json. Новых production
зависимостей, frontend changes, backend, БД или Redis нет. Границы legacy snapshot
и manifests сохранены; внутренний batch всё ещё ≤5 новых позиций и ≤15 attempts.

Не подтверждены живой network smoke, длительный throughput, runtime-поведение
systemd user manager и публичные права распространения статистики. Старые reports
содержат BLOCKED release acceptance; одних новых unit PASS недостаточно, чтобы
объявить DATA-01/UX или предыдущие DATA-02 этапы полностью DONE.

## Архитектура и ограничения

`tools/stats_collect.py` предоставляет:

- `status`: read-only аудит, JSON stdout, без token/network.
- `run` без `--execute`: тот же offline аудит, без записи в кеш.
- `init --policy FILE`: явная offline инициализация immutable лимитов, без сети.
- `run --execute`: один ограниченный процесс с внутренними пакетами ≤5.

Controller держит общий cache lock от preflight до завершения всех внутренних
пакетов. Другой controller, batch или Collector не может параллельно запрашивать
Explorer. `status` при занятом lock читает только атомарные журналы/immutable
snapshots, сообщает `cacheBusy=true`; это live-аудит, а не атомарный снимок всего
работающего процесса. Он ничего не восстанавливает и не тратит бюджет.

Минимальные расширения существующих интерфейсов:

- Collector: callbacks до HTTP и после response (после сохранения cooldown/backoff).
- Transport: настраиваемый timeout, default20s сохранён; controller ограничивает его
  оставшимся временем.
- Batch: внутренний lock_held и callbacks; snapshot_committed вызывается после
  атомарного snapshot, до batch journal. Сетевой/retry код не скопирован.
- После init legacy fetch без controller hooks отвергается. Это предотвращает
  обход дневного учёта через прежние CLI. Offline export/audit продолжают работать.

Лимит времени проверяется monotonic clock перед запросами и ожиданием. CLI на Linux
дополнительно использует SIGALRM deadline, включая preflight и зависший transport.
SIGINT/SIGTERM сохраняют безопасное состояние; timer/handlers восстанавливаются.
Файловый cleanup может потребовать дополнительного времени; при зависшем kernel I/O
не обещается real-time гарантия. systemd template добавляет outer timeouts.
Python embedding должен использовать `with controller.signals(seconds=...)`, как CLI,
для жёсткого прерывания blocking I/O; fake-clock/API guards сами по себе не заменяют alarm.

## Политика и бюджеты UTC

`tools/statistics-policy.example.json` — явный небольшой профиль, не лимиты Lichess:

| За один run | Предел |
|---|---:|
| Новые позиции | 5 |
| HTTP attempt reservations, включая retries | 15 |
| Время, seconds | 120 |
| Неудачные попытки | 3 |

| За UTC сутки | На dataset | Глобально по кешу |
|---|---:|---:|
| Новые позиции / reservations | 25 | 25 |
| HTTP attempts / reservations | 75 | 75 |
| Неудачные попытки | 5 | 5 |

Перед init владелец выбирает полный JSON policy. После init policy не заменяется
run-флагами или повторным init. `--positions/--attempts/--seconds/--failures` могут
только уменьшать предел текущего запуска. Смена dataset не обнуляет global counters;
смена plan не обнуляет dataset counters. Изменение policy после принятия требует
отдельной reviewed migration; reset/force-команды нет.

**Bootstrap:** первый день инициализации закрыт для HTTP; `firstCollectionDay` —
следующие UTC сутки. Прежние requests, особенно неудачные, нельзя достоверно
восстановить из старого кеша. Они не объявляются равными нулю. Status доступен сразу;
последующий UTC rollover создаёт новые дневные счётчики, сохраняя всю историю.
Clock rollback останавливает исполнение, не открывая прошлый дневной бюджет заново.

Попытка резервируется и fsync-сохраняется **перед socket operation**. Этот резерв
учитывается даже если процесс погиб до отправки или фактический ответ неизвестен.
Таким образом, расход может быть консервативно завышен, но не занижен. `attempts`
в controller journal — reservations, не обещание, что все они дошли до сервера.
Повторы увеличивают attempts; failed responses увеличивают failure budgets.

Position reservation создаётся до первого запроса позиции за день и дедуплицируется
по dataset/position. Failed/uncertain запросы не освобождают этот слот. Если запрос
пересёк UTC полночь, позиция дополнительно резервируется в дне завершения: число
новых валидных снимков этого дня также ограничено. Подтверждённый cache hit не
тратит positions/attempts. Даже с новым token/CLI flags общий кеш не даёт новый бюджет.

## Журнал, crash consistency и resume

В существующем `.local-data/opening-stats/`:

```text
collection-policy.json
  schemaVersion=1, policy, accountingStartedAt, firstCollectionDay, sha256
collection-control.json
  schemaVersion=1, guardSha256, days{UTC date:{global counters,datasets}},
  runs{runId:{sequence,planId,datasetId,startedAt,endedAt,attempts,completed[],
              cachedPositions,limits,errors,lastError,lastSuccessfulAt,
              stopReason,remaining,coverage}},
  activeRun, inFlight{runId,datasetId,planId,positionId,reservedAt,
                     phase:RESERVED|RESPONSE|UNCERTAIN,errorCounted},
  lastSeenAt,lastSuccessAt,lastError,sha256
```

Файлы 0600, новые каталоги 0700. Используется существующая atomic temp/fsync/replace/
directory-fsync запись. Guard пишется первым: crash между guard и ledger блокирует
исполнение и re-init, а не открывает бюджет заново. Schema, checksums, identities,
UTC dates, counters, unique reservations и суммы global↔dataset↔run проверяются
при каждом read/resume. Run sequence сохраняет хронологию независимо от сортировки
UUID ключей canonical JSON.

Порядок успешного запроса:

1. Durable attempt/position reservation + inFlight.
2. Существующий Collector выполняет HTTP и сохраняет rate/backoff.
3. Controller сохраняет response category; для HTTP200 остаётся inFlight RESPONSE.
4. Batch валидирует и атомарно сохраняет snapshot.
5. Snapshot callback подтверждает completed position и очищает inFlight.
6. Batch сохраняет прежний глобальный plan journal.

После crash controller сначала проверяет plan/source hash, cohort, rate, journals
и snapshots. Валидный snapshot, соответствующий сохранённому reservation, позволяет
завершить старый run без повторного запроса. Crash после snapshot и до callback
проверен настоящим `os._exit(77)` в отдельном процессе. Batch journal может отставать:
валидный snapshot остаётся источником истины о данных, ledger — о расходе attempts.

Если inFlight не имеет соответствующего валидного snapshot, нельзя доказать исход
HTTP: UNCERTAIN_ATTEMPT, 0 новых запросов, блокировка всех cohorts этого кеша.
При изменении dataset/plan незавершённый запрос также не исчезает. Status выводит
pendingRecovery с безопасными идентификаторами для диагностики. Никакого auto-retry
сомнительного запроса, reset бюджета или удаления snapshot нет.

При 401/403/429 run останавливается; 429 cooldown остаётся в общем rate.json.
Новый run в течение cooldown возвращает COOLDOWN без HTTP. Network/5xx используют
прежний bounded retry, но дополнительно ограничены run/day budgets и deadline.
Повреждённые journal/snapshot, отсутствующая половина control files, catalog hash
или cohort mismatch — BLOCKED до нового запроса.

Удаление control/rate files, новый cache root или восстановление заведомо старого
ledger для сброса расхода запрещены. SHA — проверка повреждений, не защита от
злонамеренного владельца файлов. При ручном восстановлении нужны согласованные
проверенные backups без уменьшения spent counters. Snapshots не позволяют
восстановить число неудачных requests; если доказательств нет, сбор остаётся остановлен.

## Status / JSON и фактический dry-run

Token не нужен. Вывод содержит schema/version, UTC day/asOf, initialized/accounting
boundary, policy, loaded/remaining/coverage/UNKNOWN, global и dataset attempts,
remaining daily budgets, cooldown, last HTTP200 date, last safe error/stop,
lastRun counters, pendingRecovery и прогноз с предположениями. HTTP200 не означает
полное Top-N coverage; для данных авторитетны validated snapshots/progress.
Непройденный preflight может завершиться JSON BLOCKED/INTERRUPTED до создания run:
небезопасный журнал при этом не переписывается.

Проверенный реальный offline run/status на 2026-12-03:

| Метрика | Значение |
|---|---:|
| Required positions / batches | 5579 / 279 |
| Cached / remaining | **15 / 5564** |
| Returned moves | 132 |
| Covered / UNKNOWN catalog continuations | **88 / 8104** из 8192 |
| Реальных HTTP-запросов этого этапа | **0** |
| Controller initialized / timer installed/enabled | **false / false / false** |
| Active cooldown | false |

`attemptsToday=0`, lastError/lastRun=null в этом режиме означают **отсутствие
controller accounting**, а не доказанный нулевой исторический расход старых CLI.
Рабочий cache/guard/ledger не инициализировались и не менялись. Owner ранее расширил
cache с 10 до 15; это не результат сетевого запуска DATA-02B-03. Старый pilot subset
10 позиций / 84 covered / 120 returned проверяется отдельно и сохранён.

Прогноз: минимум 11126 s только spacing для 5564 first-attempt queries; идеальные
223 quota-days при полном использовании 25/day. Daily template запускает лишь 5/day:
это уже ≥1113 ideal days. Нет измеренного throughput или ETA; ошибки, latency,
bootstrap, отсутствие компьютера/интернета, ручная приёмка и Top-N изменят результат.
Расписание не включено, поэтому дата завершения не обещается.

## Fedora: offline и ограниченный manual execute

Сейчас можно без token и без записи в кеш:

```bash
cd ~/PycharmProjects/ChessOpeningLab
python3 -B tools/stats_collect.py status \
  --dataset-id stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9 \
  --policy tools/statistics-policy.example.json
# run без --execute также только audit:
python3 -B tools/stats_collect.py run \
  --dataset-id stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9 \
  --policy tools/statistics-policy.example.json
```

Только при готовности владельца к manual smoke (здесь **не выполнялось**):

```bash
# Один раз, offline; внимательно проверить policy ДО init:
python3 -B tools/stats_collect.py init \
  --dataset-id stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9 \
  --policy tools/statistics-policy.example.json
# Проверить firstCollectionDay в status, дождаться этих UTC суток.
read -rsp 'Lichess API token: ' LICHESS_API_TOKEN
export LICHESS_API_TOKEN
python3 -B tools/stats_collect.py run --execute \
  --dataset-id stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9 \
  --positions 5 --attempts 15 --seconds 120 --failures 3
unset LICHESS_API_TOKEN
```

Не оборачивать команду в бесконечный loop. После 429 проверить cooldown в status,
не менять cohort/token/cache для обхода паузы. После UNCERTAIN/INVALID остановиться,
сохранить приватные backups и разбирать причину без удаления control files.
Остановить manual process: Ctrl-C; SIGTERM также поддержан. Перед возвратом к
сетевому исполнению status должен подтвердить безопасный recovery/budget state.

## Systemd: подготовлено, не установлено

Templates: `tools/systemd/chessopening-stats.service.example` и `.timer.example`.
Fedora здесь имеет systemd259; изучены локальные официальные manpages
systemd.exec/systemd.unit/systemd.timer (`/usr/share/man/man5/*.5.gz`). Они описывают
LoadCredential, credentials directory `%d`, синтаксис EnvironmentFile и Persistent.
HTTP-доступ к онлайн manpage не завершился; runtime manager здесь не запускался.

Service — oneshot, Restart=no, SIGTERM, UMask0077, 120s controller deadline,
150s outer start timeout и 30s stop timeout. Проверяет наличие control ledger.
Timer — один запуск в 09:00 UTC с jitter до5m, Persistent=false: после выключения
нет автоматического catch-up burst. Установленный service не перекрывает сам себя;
flock дополнительно исключает другие процессы. Linger не включается.

Секрет передаётся **LoadCredential**, не EnvironmentFile и не unit literal.
Существующий shell `.env` не считается systemd-compatible: export, command
substitution и произвольный shell-синтаксис здесь не исполняются. Нужен отдельный
raw token file 0600 в private directory вне Git. Только владельцем, после принятия
способа хранения (команды здесь не выполнялись):

```bash
install -d -m 700 ~/.config/chessopeninglab
read -rsp 'Lichess API token: ' collection_secret
(umask 077; printf '%s' "$collection_secret" > ~/.config/chessopeninglab/lichess-token)
unset collection_secret
```

LoadCredential читает этот файл в защищённый credentials directory; CLI получает
только `--credential-file=%d/lichess-token`, проверяет regular file, permissions и
размер. Token не включается в args, журнал, template, Git или stdout. Для ротации
изменить private source file; новый запуск получает новую credential. Environment
fallback остаётся только для осознанного manual execute, status токен не читает.

**Только после отдельного разрешения** на установку/активацию и успешного smoke:

```bash
# Сначала проверить путь проекта, dataset и limits в templates.
install -d ~/.config/systemd/user
install -m 644 tools/systemd/chessopening-stats.service.example ~/.config/systemd/user/chessopening-stats.service
install -m 644 tools/systemd/chessopening-stats.timer.example ~/.config/systemd/user/chessopening-stats.timer
systemd-analyze --user verify ~/.config/systemd/user/chessopening-stats.service ~/.config/systemd/user/chessopening-stats.timer
systemctl --user daemon-reload
# Только после формальной активации владельцем:
systemctl --user enable --now chessopening-stats.timer
# Для остановки будущего расписания и текущего конечного run:
systemctl --user disable --now chessopening-stats.timer
systemctl --user stop chessopening-stats.service
```

Эти install/enable/start/stop команды не исполнялись в DATA-02B-03. При нестандартном
пути проекта или другом policy требуется review template; не повышать policy через
unit flags. Установка user units, выбор token storage и расписания — отдельная приёмка.

## Проверки и evidence

| Проверка | Результат |
|---|---|
| Full Python unittest | PASS, 73 tests, 50.451 s, exit0 на финальном коде |
| Targeted controller unittest | PASS 26, 3.049 s, включая настоящий process exit и OS signals |
| Infrastructure unittest | PASS 4, 0.359 s |
| Frontend typecheck / lint / build | PASS, exit0; asset hashes сохранены, прежнее предупреждение chunk>500kB |
| `npm test` | Первый run FAIL: 72 PASS / 1 timeout5000ms existing full graph edge replay под параллельной нагрузкой. Изолированный повтор PASS, exit0: 73 unit (8.18 s), 3865 lines / 7983 positions / 8192 edges, 7730 training cases, integrity 391426.61 ms. Tests/timeouts не менялись |
| Playwright `--forbid-only --workers=1` | BLOCKED, exit1: config.webServer не смог стартовать; assertions не исполнялись |
| `npm audit --fetch-retries=0` | BLOCKED, exit1 EAI_AGAIN registry.npmjs.org |
| `npm audit --omit=dev --fetch-retries=0` | BLOCKED, exit1 EAI_AGAIN; число актуальных vulnerabilities не подтверждено |
| Native systemd verify (temporary copies) | BLOCKED, exit1: SO_PASSRIGHTS / SO_PASSCRED user lookup/handoff sockets, Operation not permitted |
| Static unit config assertions | PASS в controller tests; не заменяют systemd verification/runtime |
| `git diff --check` | PASS, exit0; новые файлы проверены отдельно |

pytest/ruff/black/pre-commit не настроены в найденной repo configuration; новые
инструменты не устанавливались. Python full replay и frontend tests выполняются
последовательно; tests/timeouts не ослабляются. Старый real-cache test неверно
предполагал неизменный размер всего кеша10: он исправлен изоляцией точного pilot
subset в temp directory. Assertion **10/84/0 сохранён**, live growing cache отдельно
проверяется на requests0 и отсутствие изменения checkpoint.

Матрица, подготовленная до impl; данные tests — temp fixtures/mock transport,
production ими не подменяется:

| ID | Обязательные AC / oracle | Evidence |
|---|---|---|
| C1 | UTC day limits, attempts including failures/retries, no restart/CLI/cohort reset; высокая стоимость лишних API calls | Daily/global counters, midnight completion, rollover/rollback, immutable policy и bootstrap tests |
| C2 | No duplicate valid snapshot; ambiguous crash fail-closed; высокая стоимость потери accounting | Child os._exit после snapshot, uncertain-before-response, corrupt/missing halves, snapshot/hash/cohort tests |
| C3 | 401/403/429 stop; shared Retry-After; bounded network/5xx, failures/time budgets | Fake transport/clock; hard real alarm on blocked transport и preflight; timeout≤remaining |
| C4 | Global lock, SIGINT/SIGTERM, shutdown/recovery | Два OS processes, настоящие сигналы, restored handlers, неизменный ledger при busy |
| C5 | No token in state/status/templates; read-only status, stable latest run | Canary, credential mode, offline/no-env audit, sorted-UUID regression, profile/schema/hash validation |
| C6 | Legacy DATA-02A/B-02, UI gates, native systemd | Full Python, pilot isolation, TS/build; browser/audit/systemd gates явно BLOCKED |

## Review и условия дальнейшего допуска

Read-only review scope: baseline db2d049 → final diff, COLLECT-01..07 и матрица.
Особое внимание: reservation-before-I/O, root counters across cohorts, no reset,
atomic snapshot/ledger window, deadline/signals, legacy writer guard и secret path.
Read-only self-review/security проверил policy/counter coupling, ambiguous request
recovery, callback ordering, lock/deadline и token isolation; дополнительных
блокирующих code findings не найдено. Self-review не заменяет независимую
release-приёмку и не закрывает environment gates.

Перед разрешённым длительным сбором нужны: успешный native verify/runtime smoke на
Fedora; bounded manual network smoke и повторный status/resume; E2E/npm audit в
разрешённой среде; review policy/backup/recovery; отдельное решение о включении timer.
DATA-01/UX и предыдущие DATA-02 release statuses остаются PARTIAL там, где прежние
browser/CI/независимые acceptance не подтверждены. Массовое наполнение не объявляется
DONE. Условия публичного распространения статистики остаются открытым вопросом.

## Changed files

- `tools/stats_collect.py`, `tools/statistics-policy.example.json`.
- `tools/systemd/chessopening-stats.service.example`, `.timer.example`.
- `tools/opening_stats.py`, `tools/stats_batch.py` — ограниченные callback/timeout hooks.
- `tests/test_stats_collect.py`, `tests/test_stats_batch.py` — новые tests и изоляция pilot oracle.
- `README.md`, `docs/ChessOpening_Lab_ROADMAP_updated.md`, этот report.

Существующий кеш, pilot artifact, frontend, opening data, зависимости/lockfile,
production и `docs/REL-04_REPORT.md` не изменены. Реальный init/execute не выполнялся.

## How to verify

```bash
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

Использовать обычный терминал Fedora для socket/registry/systemd gates. Обходы sandbox,
установка scheduler, сбор/публикация данных и Git mutations в этой задаче не разрешены.

## Risks / edge cases

Accounting начинается только после явного init; старые расходы не выдумываются,
bootstrap день закрыт. Budget charges консервативны и могут превышать реально
дошедшие HTTP calls. Root cache — доверенное локальное хранилище, не использовать
shared writable/symlink/NFS directory, новый cache для обхода квот или ручной rollback
ledger. History растёт; автоматической ротации, уменьшающей spent counters, нет.
Disk/fsync и системное время должны быть исправны. Неоднозначные crashes требуют
владельца, автоматического освобождения reservations нет. Top-N не гарантирует
полноту статистики; elapsed/day прогнозы не являются SLA. Публичная лицензия
агрегатов не принята; CC0 opening lines не переносится автоматически на Masters
или весь API dataset. Scheduled execution остаётся отключённым.
