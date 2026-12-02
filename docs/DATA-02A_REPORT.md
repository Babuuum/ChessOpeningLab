# DATA-02A — Opening Statistics Pilot

Обновлено: 2026-12-02. База разработки: `b613f483c58b9876a14731fbd7aae912affc40c0`,
ветка `feat/mvp-0.1-home`. **Сетевой пилот COMPLETE:** 10 реальных позиций,
120 возвращённых записей ходов, 84/123 покрытых каталоговых продолжения.
Владелец сообщил 11 исходных HTTP-запросов. Повторный запуск подтверждён локальным
checkpoint: COMPLETE, 10 cache hits, 0 запросов. В DATA-02B-01 новые запросы к API
не выполнялись; кеш прочитан и проверен offline. Commit/push/deployment и массовая
загрузка не выполнялись.

## Preflight

Рабочая ветка и HEAD подтверждены; staged diff отсутствовал. Исходный untracked
`docs/REL-04_REPORT.md` сохранён. AGENTS.md в репозитории/родительских каталогах
и repo-local `.codex/config.toml` не найдены. Прочитаны DATA-01_REPORT, roadmap,
модель positionKey и документация импорта. Первый запуск 2026-12-01 был BLOCKED
без токена; 2026-12-02 завершённый владельцем кеш доступен и проверен локально.
Токен для повторной проверки кеша и экспорта не нужен.

## Источники и границы

Проверены официальные спецификации
[Lichess endpoint](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/tags/openingexplorer/lichess.yaml),
[Masters endpoint](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/tags/openingexplorer/masters.yaml),
[схема ответа](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/schemas/OpeningExplorerLichess.yaml),
[общие правила API](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/lichess-api.yaml)
и [API tips](https://lichess.org/page/api-tips).

Используются `GET https://explorer.lichess.org/lichess` и `/masters`, Bearer
из окружения; спецификации объявляют OAuth2 без дополнительных scopes.
Исторические примеры с `.ovh` и анонимным доступом не являются контрактом этого CLI.
Запросы строго последовательны; локальный интервал не менее 2 секунд — консервативная
политика пилота, а не обещанный лимит сервиса. При 429 сохраняется пауза минимум
60 секунд или более длительный `Retry-After`, текущий запуск прекращается.
Следующий запуск с тем же кешем соблюдает паузу, в том числе при смене выборки.
Не обходить ограничение созданием другого cache directory.

[Lichess database](https://database.lichess.org/) объявляет CC0 для своих экспортов.
Это не основание объявлять все агрегаты API, особенно Masters, автоматически CC0.
[Условия Lichess](https://lichess.org/terms-of-service) и ограничения API применяются
к использованию сервиса; перед публичной раздачей статистического набора нужно
отдельно подтвердить условия соответствующего источника. Пилот сохраняет только
агрегаты, без игр, имён игроков и raw response. Данные и доступность API могут меняться.

## Реализация

- `tools/prepare_stats_pilot.mjs` работает offline с существующим chess.js,
  DATA-01 JSON и текущим контрактом позиции. Frontend server не запускается.
- `tools/opening_stats.py` — отдельный Python 3 CLI, только standard library,
  Linux `fcntl` для единственного процесса на cache directory. Новых зависимостей нет.
- Авторизация только через `LICHESS_API_TOKEN`. Токен передаётся только в HTTP header;
  не записывается в metadata, checkpoint, URL, frontend, отчёт или лог. Redirect
  запрещён. Тела ошибок и строки сетевых исключений не печатаются.
- Timeout запроса 20 секунд, размер ответа ограничен 2 MiB. Только HTTPS на фиксированном
  хосте. 401/403 и остальные невременные HTTP-ошибки останавливают запуск без повторов.
  Сеть/5xx: не более трёх попыток с сохранёнными паузами 4/8/16 секунд.
- Обязательный `--limit 1..20` ограничивает число рассматриваемых позиций, включая
  cache hits. Это не лимит HTTP-попыток: при временных ошибках максимум три на позицию.
  Манифест также ограничен 20 позициями; режима полного обхода нет.
- Снимки неизменяемы внутри набора. Повторный запуск проверяет и переиспользует кеш,
  в том числе ответ без партий. Для намеренного обновления нужен новый `--dataset`.
- Запись snapshot, dataset metadata, rate state, checkpoint: temp file, fsync,
  atomic replace, fsync directory. Новые каталоги 0700, файлы 0600. Повторный запуск
  находит готовый snapshot даже после прерывания до обновления checkpoint.
  Повреждение кеша вызывает остановку, а не молчаливую замену статистики.
- Кеш `.local-data/` игнорируется Git и находится вне frontend. Это доверенное
  локальное хранилище; не использовать каталог, доступный на запись посторонним,
  symlink-каталоги или совместный NFS cache. Linux filesystem должен поддерживать
  flock, atomic replace и fsync. Кеш не является зашифрованным хранилищем.

## Схема 1 / контракт DATA-02B

`dataset.json` содержит нормализованную конфигурацию:

```text
schemaVersion, source (lichess|masters), origin (network|fixture), label,
variant=standard, since, until, speeds[], ratings[], movesLimit,
catalogDataSha256
```

Пилот принимает явные месяцы YYYY-MM (подмножество формата API), включительные
границы согласно API. Для Lichess нужны явные speed/rating buckets; rating —
категория API, не выдуманный точный интервал рейтинга. Masters отвергает эти фильтры.
Фильтры сортируются и дедуплицируются. `movesLimit` — top-N; default 12,
локальный максимум 64 является ограничением CLI, не документированным максимумом API.
`topGames=0`, для Lichess также `recentGames=0`; лишние поля ответа не сохраняются.

`datasetId = stats- + SHA256(canonical JSON config)`. Источники, фильтры, даты,
лимит, label, версия, catalog hash и fixture/network не смешиваются. Это ID локальной
выборки, а не версии базы Lichess. Разные даты получения внутри одной выборки
не означают атомарный снимок удалённой базы.

`positionId = position- + SHA256(positionKey UTF-8)`, где positionKey — первые
четыре поля chess.js FEN: фигуры, очередь, рокировка, легальный en passant.
Счётчики полуходов/номера хода исключены. Запрос отправляет тот же ключ с `0 1`.
Транспозиции объединяются по этому контракту, а не по названию дебюта.
Манифест хранит легальные SAN/UCI, вычисленные chess.js; Python не реализует правила шахмат.

Snapshot `<positionId>.json`:

```text
schemaVersion, datasetId, positionId, positionKey, fetchedAt (UTC ISO8601),
source, filters {variant,since,until,speeds,ratings},
positionCounts {white,draws,black,total},
moves[] {uci,apiUci,san,white,draws,black,total},
coverage {completeness:"unknown",catalogMoves,returnedCatalogMoves,missingCatalogMoves[]}
```

Каждая запись moves наследует schema/dataset/position/source/filters/fetchedAt
родительского snapshot; при плоском экспорте DATA-02B обязан перенести эти поля.
Ключ строки: `(datasetId, positionId, uci)`. Не объединять снимки с разными datasetId.
UCI нормализован к chess.js; для рокировки допускается king-to-rook encoding
как alias с сохранением `apiUci`. Этот вариант проверен fixture, не живым API.

Счётчики — неотрицательные целые в безопасном диапазоне JavaScript; bool, дроби,
дубликаты UCI, неизвестные легальные ходы и несовпадающий SAN отвергаются.
`total = white + draws + black`. Проценты не хранятся: функция `percentages()`
делит на total **данного хода**, возвращает white/draws/black перспективу;
при total=0 возвращает null. Position total — отдельный знаменатель, например
для доли выбранного продолжения, и не заменяет знаменатель результата партии.

Отсутствующий ход означает **unknown**, а не 0. Отсутствие партий (position total=0)
отличается от ненулевой позиции с пустым top-N. Даже короткий список не считается
полным. Нельзя восстанавливать недостающие edge counts из статистики дочерней
позиции: транспозиции могут иметь другие входящие ходы. Никаких процентов в UI
или сетевых runtime-запросов frontend этот этап не добавляет.

## Пилот и фактическое покрытие

Манифест: 10 уникальных позиций, 34 017 bytes. DATA-01 graph: 7 983 позиции,
8 192 перехода. Пилотные позиции и число исходящих **каталоговых** ходов:

| Позиция | Ходы |
|---|---:|
| Начальная | 20 |
| После e4 | 19 |
| Sicilian Defense | 20 |
| French Defense | 12 |
| Caro-Kann Defense | 9 |
| Queen's Gambit Declined | 2 |
| King's Indian Defense | 2 |
| Ruy Lopez | 18 |
| English Opening | 11 |
| King's Gambit | 10 |
| Всего | 123 |

QGD через `c4 e6 d4 d5` совпадает с исходной QGD: один positionId, два label.
Позиции являются терминалами кратчайшей подтверждённой линии с точным именем;
это репрезентативный инженерный пилот, не случайная статистическая выборка.

Реальный пилот: 10 позиций, 120 уникальных position/UCI записей, из них
84 совпадают с 123 исходящими каталоговыми переходами (**68.29%**).
39 каталоговых продолжений остаются unknown. Остальные 36 возвращённых ходов
легальны, но не входят в продолжения DATA-01 этих позиций; они не увеличивают
каталоговое покрытие.

Dataset: `stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9`.
Источник Lichess; standard; 2025-01..2025-12; classical/rapid;
rating buckets 1600/1800/2000; movesLimit=12. Snapshot bytes: **18 588**.
Fetch timestamps: 2026-12-02T11:27:16.107514+00:00 ..
2026-12-02T11:27:58.143136+00:00 (интервал 42.036 s; полное время сетевого
запуска не сохранено и этим интервалом не заменяется).

11 исходных запросов — evidence владельца из задания DATA-02B-01; исходный
checkpoint уже заменён результатом повторного запуска. Текущий checkpoint
проверен: status=COMPLETE, planned=10, completed=10, requests=0, cacheHits=10,
returnedMoves=120, coveredCatalogMoves=84, catalogMoves=123,
snapshotBytes=18588, elapsedSeconds=0.021. Экспорт и frontend-контракт дополнительно
перепроверяют coverage по actual graph. Во время DATA-02B-01 HTTP-запросов к
Lichess не выполнялось. Живые 401/403/429 и Masters по этому кешу не подтверждаются.
Fixture counts в тестах синтетические и не являются статистикой Lichess.

Оценка полного дерева: минимум 7 983 запроса на одну source/filter cohort
(даже если некоторые позиции пусты), 15 966 для двух источников. При интервале
2 секунды нижняя граница только пауз — 15 964 секунды, около 4.43 часа для одной
выборки; latency, повторы и 429 увеличат время. Это расчёт, не измерение API.
Ответ top-12 может не покрыть все 8 192 каталоговых перехода. Массовый запуск
этой задачей не разрешён и CLI его не поддерживает.

## Проверки и evidence DATA-02A (исторический запуск 2026-12-01)

| Команда | Результат |
|---|---|
| `python3 -B -m unittest discover -s tests -p 'test_*.py' -v` | PASS, 19 tests, 5.826 s на зафиксированном запуске |
| `node tools/prepare_stats_pilot.mjs` | PASS, 10 позиций / 7 983 nodes / 8 192 edges |
| Первый CLI без токена (2026-12-01) | Исторический BLOCKED, exit 2; впоследствии пилот COMPLETE, см. выше |
| `npm run typecheck` (frontend) | PASS, exit 0 |
| `npm run lint` (frontend) | PASS, exit 0 |
| `npm run build` (frontend) | PASS, exit 0; существующее предупреждение chunk >500 kB |
| `python3 -B -m unittest discover -s infra -p 'test_*.py' -v` | PASS, 4 tests |
| `git diff --check` | PASS, exit 0; новые файлы также проверены отдельно |
| `node --check tools/prepare_stats_pilot.mjs` | PASS, exit 0 |
| Проверка маркеров секрета/загрузчика в frontend/dist | PASS, 4 файла, 0 совпадений |

Матрица offline: counts/проценты/знаменатели; unknown и zero; строгий response;
изоляция source/filter/label/origin; canonical filter order; cache roundtrip,
0600/0700, idempotency; corruption; atomic failure; 401/403 без retry;
429 minimum/Retry-After date/persistent shared cooldown; network/5xx budget;
interrupt/resume; hard limit; process lock; Bearer/header/redirect/metadata whitelist;
реальный manifest replay и QGD transposition; castling alias. Canary не попадает
в сохранённый snapshot даже при наличии в отброшенном player metadata.

Frontend unit/integrity/E2E, npm ci/audit не перезапускались: frontend, зависимости,
lockfile, DATA-01 и production не изменялись. Они не объявляются PASS этого этапа.
Python ruff/black/pre-commit не настроены в репозитории; новые инструменты не устанавливались.
Read-only self-review проверил новый код, тесты, diff и контракт; дополнительных
блокирующих дефектов не найдено. Self-review не заменяет независимую
release-приёмку. Актуальные проверки UI/экспорта: [DATA-02B-01_REPORT](DATA-02B-01_REPORT.md).

## How to verify / запуск владельцем

Из корня репозитория (Python 3, Node, существующий `frontend/node_modules/chess.js`):

```bash
python3 -B -m unittest discover -s tests -p 'test_*.py' -v
# Только если манифест ещё не создан: команда не перезаписывает существующий файл.
node tools/prepare_stats_pilot.mjs
# Не вставлять token в команду, историю, issue или чат.
read -rsp 'Lichess API token: ' LICHESS_API_TOKEN
export LICHESS_API_TOKEN
python3 -B tools/opening_stats.py \
  --manifest .local-data/stats-pilot.json --limit 10 \
  --dataset pilot-2026-12 --source lichess \
  --since 2025-01 --until 2025-12 \
  --speeds rapid,classical --ratings 1600,1800,2000 --moves 12
unset LICHESS_API_TOKEN
```

При прерывании/429 повторить те же параметры и cache: успешные снимки не скачиваются
повторно. После COMPLETE повторить без токена: requests=0, cacheHits=10.
Проверить dataset.json, checkpoint.json и coverage в snapshots внутри
`.local-data/opening-stats/stats-*/`; не публиковать локальный каталог целиком.
При 401/403 проверить token/права, не добавлять автоматические обходы.
Для Masters — отдельный `--source masters --dataset masters-pilot-2026-12`
с теми же датами и без `--speeds/--ratings`; это дополнительный ограниченный пилот,
не основание смешивать результаты с Lichess.

## Changed files

`.gitignore`, `tools/prepare_stats_pilot.mjs`, `tools/opening_stats.py`,
`tests/test_opening_stats.py`, `README.md`,
`docs/ChessOpening_Lab_ROADMAP_updated.md`, `docs/DATA-02A_REPORT.md`.
Существующий untracked `docs/REL-04_REPORT.md` сохранён без изменений.

## Risks / edge cases

Lichess-пилот завершён владельцем и проверен по кешу; Masters не проверен;
документация API может меняться. Top-N неполон; пустое продолжение не равно нулю.
Снимки стареют и не являются атомарной версией удалённой базы. Кеш нельзя удалять
для обхода cooldown; только один collector и один cache на оператора.
Для DATA-02B-01 подготовлен read-only export/consumer с проверкой schema/dataset/filter
и явным unknown. Полноценная браузерная приёмка и условия публичного распространения
остаются отдельными gates; новые source/filter cohorts требуют нового ограниченного пилота.
