# DATA-02B-01 — Statistics UI Integration

Дата: 2026-12-02. Ветка `feat/mvp-0.1-home`, HEAD
`b613f483c58b9876a14731fbd7aae912affc40c0`. **BLOCKED** по обязательным
browser/audit gates среды. Реальная интеграция, экспорт, unit/integrity и build
подготовлены; E2E не объявляется пройденным.

## Данные и scope

Кеш DATA-02A доступен и прочитан без изменений. Dataset:
`stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9`.
Источник Lichess, standard; период 2025-01..2025-12; speeds classical/rapid;
rating buckets 1600/1800/2000; top-12. Fetch dates — 2026-12-02 UTC.

- 10 реальных позиций, 120 уникальных position/UCI записей в локальном экспорте.
- 84 совпадения с 123 каталоговыми продолжениями, **39 «Нет данных»**.
- Ещё 36 возвращённых API ходов легальны, но не входят в эти продолжения DATA-01;
  они сохранены в экспорте, не отображаются как дополнительные варианты каталога.
- Snapshot bytes 18 588; локальный frontend export **11 082 bytes**.
- Владелец сообщил 11 исходных запросов. Текущий checkpoint независимо прочитан:
  COMPLETE, 10 cache hits, 0 запросов. Старый checkpoint с 11 запросами не сохранён.
- DATA-02B-01 не делает новых запросов к Lichess и не использует API token.

AGENTS.md/repo-local config не найдены. Начальное рабочее дерево уже содержало
DATA-02A и посторонний `docs/REL-04_REPORT.md`; они не отбрасывались. Из DATA-02A
изменена только документация завершённого пилота и дополнена `.gitignore`.
Загрузчик, исходный кеш и контракт snapshot не менялись. Backend/DB/Redis,
зависимости, opening data, chess rules, Docker/deployment не менялись.

## Экспорт и архитектура

`tools/export_stats.py` — offline CLI stdlib. Он берёт существующий collector lock
в read-only cache, проверяет manifest, checksum текущего DATA-01, network origin,
cohort hash, source/filters, UTC date, identity каждого snapshot, SAN/UCI, counts,
coverage. Неполный кеш, fixture origin, смешанные фильтры, неизвестные дополнительные
поля или повреждения вызывают exit 2. Исключения/произвольное содержимое не печатаются.
При ошибке предыдущий artifact остаётся без изменений; успех явно печатает coverage.

Экспорт — whitelist:

```text
schemaVersion=1, datasetId,
dataset {source,variant,since,until,speeds,ratings,movesLimit,catalogDataSha256},
coverage {positions,returnedMoves,catalogMoves,coveredCatalogMoves,missingCatalogMoves},
positions[] {positionKey,fetchedAt,positionCounts,
             moves[] {uci,white,draws,black,total}}
```

Нет token, HTTP headers, raw response, apiUci, имён игроков, игр или manifest labels.
Результат атомарно сохраняется с 0600 в
`frontend/src/statistics/pilot.generated.json`. Этот файл **игнорируется Git**;
в DATA-02B-01 не принимается решение о публичном распространении данных.
Локальные dist/build артефакты содержат статистику; их также не публиковать до
проверки условий источника. Export file не является секретным token-хранилищем.

`local.ts` использует optional eager Vite glob: если файл есть, агрегаты входят
в bundle; если отсутствует, UI пишет «Пилотный набор статистики не подключён».
Нет fixture fallback и runtime fetch. Если проверка artifact не проходит, приложение
сохраняет работоспособность и сообщает ошибку набора без raw exception.
Новые checkout/git archive не получают игнорируемый JSON автоматически: перед
сборкой нужен явный локальный экспорт. Release/deployment в этой задаче не выполнялся.

Frontend повторно проверяет schema, source/filter values, safe integer counts,
UTC dates, легальность UCI через существующий chess.js и coverage против actual
openingIndex. Unit integration проверяет checksum JSON DATA-01 и Python→TS формат.

Lookup использует существующий `positionKey(game)` (первые четыре поля chess.js FEN)
и UCI. Не используются название дебюта, side пользователя или номер хода.
Транспозиции `d4 d5 c4 e6` и `c4 e6 d4 d5` получают одну запись;
история, restart и смена стороны читают статистику текущей позиции, не меняя state.

## UX и математический контракт

Возле каждой кнопки продолжения: распределение белые/ничьи/чёрные, число партий
этого хода и дата получения. Общий блок этой единственной выборки показывает
источник, период, speed/rating buckets и абсолютную перспективу результата.
Переключателей незагруженных фильтров нет. Training сохраняет disabled кнопки
общих продолжений; статистика не разрешает новые ходы и не меняет дерево ответов.

Процент = category / (white + draws + black) **конкретного хода**. Не position total,
не сторона пользователя и не frequency/popularity. Числа отображаются с одним
десятичным знаком; округлённые подписи могут в сумме дать 99.9/100.1, ширины полос
рассчитываются из неокруглённых долей. Белый/серый/тёмный сегменты сопровождаются
текстовыми числовыми подписями и accessible image label; цвет не единственный носитель.

Отсутствующая строка = «Нет данных», без полосы и процентов. Известный total=0
отличается: «Проценты не определены: партий нет», число партий 0. Все позиции
вне десяти пилотных также показывают «Нет данных». Top-N не считается полным.
CSS использует minmax(0,1fr), wrapping и одну колонку; фактическая desktop/mobile
отрисовка должна быть подтверждена E2E вне ограниченной среды.

## Проверки / evidence

| Проверка | Результат |
|---|---|
| `python3 -B -m unittest discover -s tests -p 'test_*.py' -v` | PASS, 24 tests, включая loader/export, real-cache contract, 5.886 s |
| `python3 -B tools/export_stats.py --dataset-id ...` | PASS, 10 positions / 120 records / 84 covered / 39 missing / 11082 bytes |
| `npm run typecheck` | PASS, exit 0; финальный build также включает tsc |
| `npm run lint` | PASS, exit 0 |
| `npx vitest run` | PASS, 73 tests / 7 files, 11.58 s; нет fixture-подмены production |
| `npm test` | PASS, exit 0: 71 unit на промежуточном diff; replay 3865 lines / 7983 positions / 8192 edges, 7730 training cases, integrity 411700 ms. После добавления двух integration/SSR tests отдельно подтверждены все 73 unit на финальном коде; правила/граф не менялись |
| `npm run build` | PASS, exit 0; JS 1257.30 kB / gzip 332.35 kB; CSS 7.10 kB; существующее предупреждение chunk >500 kB |
| targeted Playwright `--grep DATA02B` | BLOCKED, webServer не запустился, exit 1; assertions не исполнялись |
| полный `npm run test:e2e -- --forbid-only --workers=1` | BLOCKED, webServer не запустился, exit 1; assertions не исполнялись |
| `curl --noproxy '*' --max-time 5 -I http://127.0.0.1:5173` | BLOCKED, exit 7: failed to open socket, Operation not permitted |
| `npm audit --omit=dev --fetch-retries=0` | BLOCKED, exit 1, EAI_AGAIN registry.npmjs.org |
| `npm audit --fetch-retries=0` | BLOCKED, exit 1, EAI_AGAIN registry.npmjs.org; актуальное число advisory не установлено |
| `git diff --check` | PASS, exit 0; новые файлы проверены отдельно |
| Проверка build: credential/raw metadata markers | PASS, 4 файла, 0 совпадений; artifact игнорируется Git и не tracked |
| `npx playwright test --list` | 38 тестов обнаружено, включая 4 новых desktop/mobile cases; это discovery, не выполнение |

Изначальная ошибка тестового TypeScript (нет Node typings) устранена переносом
Node-only файловых проверок в `.mjs`, как существующие import tests; зависимости
не добавлялись. Исправленные targeted unit/integration проходят. Это не обход
браузерного gate: SSR/unit не проверяют реальную ширину, focus, touch или работу Chrome.

Матрица AC:

| ID | Проверка, oracle и риск | Evidence / статус |
|---|---|---|
| S1 export / AC3,4 | Python negative/integration: source/filter/schema/hash, immutable cache, whitelist. Высокий риск смешения cohort; isolated temp fixture, реальный cache только read-only. | PASS, export tests и Python→TS real artifact test |
| S2 math/unknown / AC5,7 | Unit: 60/20/20 от 100 при другом position denominator, missing≠zero, реальные 84/39. Высокий риск ложной статистики. Synthetic только в tests. | PASS, math/SSR/real graph assertions |
| S3 state/transpositions / AC4,9 | Unit и E2E: одинаковый четырёхпольный key, история/restart/side без мутации. Высокий regression risk; browser checks только local pilot. | Unit PASS; E2E BLOCKED |
| S4 UX / AC5,6,8,9 | SSR подписи/bar/zero/unknown/source; E2E реальные проценты, размеры сегмента, mobile overflow, navigation и JS/external requests. Средний UI риск, обязательный browser gate. | SSR PASS; desktop/mobile BLOCKED |
| S5 security / AC3 | Изолированные отрицательные тесты и read-only review: no private fields, fixture origin rejected, artifact ignored. Высокий риск непреднамеренной публикации. | Unit PASS; лицензирование остаётся открытым |

Файловые/fixture tests не обращаются к сети; временные каталоги удаляются тестами.
При отсутствии приватного кеша real-cache integration пропускается с причиной;
при отсутствии artifact соответствующие реальные TS/E2E integration также пропускаются.
Такие пропуски не означают, что реальный pilot UI проверен. В текущем unit запуске
artifact доступен и real-data integration выполнялась.

## Read-only review

`security-check` / `review-diff`: проверены новые exporter/model/UI/tests и текущий
diff. Дополнительных блокирующих дефектов кода не найдено. Whitelist, network-origin
check, source/filter/hash validation и ignored artifact согласованы; новых
зависимостей нет. Подтверждённые ограничения: E2E и audit не прошли из-за среды,
публичные условия распространения не приняты. Общий source/filter блок относится
ко всем строкам единственной выборки. Независимый release review не выполнялся.

## Changed files

В рамках DATA-02B-01:

- `.gitignore`, `README.md`, `docs/ChessOpening_Lab_ROADMAP_updated.md`.
- `docs/DATA-02A_REPORT.md`, `docs/DATA-02B-01_REPORT.md`.
- `tools/export_stats.py`, `tests/test_export_stats.py`.
- `frontend/src/App.tsx`, `frontend/src/style.css`.
- `frontend/src/statistics/model.ts`, `local.ts`, `MoveStatistics.tsx`, `model.test.ts`.
- `frontend/scripts/statistics.test.mjs`, `frontend/tests/statistics.spec.mjs`.
- Локальный generated artifact (игнорируется Git): `frontend/src/statistics/pilot.generated.json`.

Остальные исходные незакоммиченные файлы DATA-02A и `docs/REL-04_REPORT.md`
сохранены. Commit, staging, push, tag и deployment не выполнялись.

## How to verify

На Fedora из корня репозитория, без токена и без сетевой загрузки:

```bash
python3 -B tools/export_stats.py \
  --dataset-id stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9
python3 -B -m unittest discover -s tests -p 'test_*.py' -v
cd frontend
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e -- --forbid-only --workers=1
npm audit --omit=dev
npm audit
cd ..
git diff --check
git check-ignore frontend/src/statistics/pilot.generated.json
```

Кеш по умолчанию `.local-data/opening-stats`, manifest `.local-data/stats-pilot.json`;
если они в другом месте, exporter принимает `--cache` и `--manifest`. Не менять
snapshot вручную и не использовать fixture вместо отсутствующего реального кеша.
Для browser acceptance нужен доступ к localhost и установленный Chrome из текущего
Playwright config. При занятом 5173 убедиться, что это Vite данного репозитория;
не останавливать чужой процесс. В UI открыть свободную доску: e4 содержит проценты,
непокрытые строки — «Нет данных»; после e4 проверить e5, после e4/e5 — отсутствие
пилотной позиции. Проверить историю, restart, сторону и QGD через два порядка.

## Risks / edge cases

E2E (включая старые UX/BUG/promotion/training регрессии) и актуальный npm audit
заблокированы средой; до их успешного запуска статус не READY_FOR_REVIEW.
Публичная раздача набора/бандла и условия агрегатов не приняты. Ignored artifact
не переносится через Git и должен быть экспортирован перед локальной сборкой.
Статистика — один top-N cohort, не вся база, не популярность и не оценка движка;
данные стареют и не являются атомарным состоянием удалённой базы. Self-review
не заменяет независимую release-приёмку. Дальнейший массовый сбор не разрешён.
