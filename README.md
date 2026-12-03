# ChessOpening Lab — MVP 0.1.0

Браузерное исследование позиций на React, TypeScript, Vite, chess.js и react-chessboard.
Node.js 22.12+ (проверяемая среда: 22.23.1), npm 10+.

```bash
cd frontend
npm ci
npm run dev
```

Открыть http://127.0.0.1:5173. Для воспроизводимой установки из включённого `package-lock.json` использовать `npm ci`.

```bash
cd frontend
npm run typecheck
npm test
npm run lint
npm run build
npx playwright install chrome
npm run test:e2e
```

Playwright использует Google Chrome (channel `chrome`), мобильные сценарии — эмуляцию Chromium. Если Chrome уже установлен, команду установки браузера пропустить. Playwright сам запускает Vite. Для проверки на физическом телефоне в доверенной
локальной сети используйте production Caddy по [Home release runbook](docs/HOME_RELEASE.md); Vite оставляйте на loopback.

## CI

`Frontend CI` проверяет push и PR в `main`, также доступен ручной запуск
`workflow_dispatch`. Ubuntu 24.04, Node.js 22; `npm ci`, typecheck, lint, unit,
build и Playwright Chrome с системными библиотеками. При сбое сохраняется
`playwright-failure` на 7 дней. Один mobile mouse-drag skip ожидаем; mouse проверяется
на desktop. Секреты и переменные окружения для приложения не требуются;
workflow устанавливает `CI=true`. Deployment отсутствует.

Локально повторить команды выше; браузер с системными библиотеками установить
через `npx playwright install --with-deps chrome`. Для повторения параметров CI:
`npm run test:e2e -- --forbid-only --workers=1 --reporter=line,html`.
Результаты проверок, разбор advisories, проверка на GitHub и handoff REL-03:
[REL-02 CI report](docs/REL-02_CI_REPORT.md). Реальный Actions run пока NOT_RUN.

## Дебюты и тренировка

Каталог содержит все **3865 уникальных именованных линий** из закреплённого локального
источника, сгруппированные в **149 семейств** по точному названию до первого `:`.
Queen's Gambit, Accepted и Declined остаются отдельными семействами. Полные исходные
названия и ECO сохраняются; число записей не является показателем популярности.
Поиск по ECO/названию регистронезависимый, поддерживает несколько слов и проверяет
весь набор независимо от текущей страницы. Одновременно показаны до 10 семейств и
до 10 вариантов каждого раскрытого семейства. Закрытые варианты не монтируются;
пагинация заменяет страницу, а не накапливает скрытые узлы.

В исследовании выбор линии открывает начальную позицию, показывает её название и
рекомендованный следующий ход. Рестарт/смена стороны сохраняют выбор. Общие префиксы
и транспозиции определяются по позиции; terminal aliases сохраняются для всех линий.

«Тренировать» → выбрать сторону и линию. Пользователь ходит выбранным цветом,
соперник автоматически отвечает ходом из локального дерева. Цель — конечная
позиция линии; известные транспозиции принимаются, повторение позиций исключено.
Неверный или нелегальный ход не меняет доску. После завершения можно повторить
линию, сменить сторону или выбрать другую. В истории тренировки ходы запрещены
до возврата в конец; в исследовании история по-прежнему позволяет ветвление.

Единственный источник данных: [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings),
CC0-1.0, commit `3ba6b20d31b2e6125cb0e6a2e792f400717d9d39`.
Сырые TSV a–e и лицензия включены в `frontend/data/chess-openings`;
`source.lock.json` фиксирует SHA256, размер и Git blob каждого файла.

```bash
cd frontend
npm run import:openings            # воспроизвести из локальных TSV, без сети
npm run import:openings -- --check # проверить checksum и актуальность результата
npm run import:openings -- --download # явно скачать тот же закреплённый источник
```

Импорт требует Node 22.12+ и установленный chess.js (`npm ci`); проверенная версия
Node — 22.23.1. Переменные окружения не требуются. Загрузка разрешена только этой
командой импорта; открытие приложения не обращается к Lichess/GitHub. Build использует
уже подготовленный JSON, без сетевого импорта. Критерии, тесты и ограничения:
[DATA-01 report](docs/DATA-01_REPORT.md); [OPEN-01/02](docs/OPEN-01-02_REPORT.md) — исторический отчёт первоначальной выборки.

## Домашний production release

Подготовлены multi-stage Dockerfile (Node build → Caddy runtime),
`infra/compose.home.yaml` с явно задаваемым LAN bind (default loopback), non-root/read-only контейнером и
healthcheck, а также проверка production UI в `frontend/scripts/smoke-production.mjs`.
Инструкция получения pinned base digests, сборки из конкретного clean Git commit,
запуска, логов, restart, smoke и rollback: [Home release runbook](docs/HOME_RELEASE.md).

**Deployment заблокирован** до acceptance SEC-01 и OPEN-01/02, проверки образа и
отдельного разрешения владельца. Домашний сервер, IP/домен и сетевые разрешения
не подтверждены. Переменные Compose: `FRONTEND_IMAGE` (обязательный immutable image),
`FRONTEND_BIND_IP` (частный IPv4 сервера, default 127.0.0.1),
`FRONTEND_PORT` (по умолчанию 8080); пример — `infra/env.home.example`.
Production не использует Vite dev server и не скачивает дебютные данные при запуске.
Автоматический CD, commit/push и release tag не выполнялись.

Текущие результаты, полный Git inventory и блокеры: [Final release report](docs/FINAL_RELEASE_REPORT.md).

## Поведение

На главной выбрать «Исследовать». Клик/касание фигуры показывает маркеры,
клик/касание назначения выполняет ход. Также доступно перетаскивание.
Играть можно за обе стороны по очереди. «Ваша сторона» задаёт ориентацию и цвета
подсветки; смена стороны начинает новую партию.

Союзные ходы: синие точки; чужие: красные кресты. Взятия: кольца с разной
обводкой. Если сейчас очередь другой стороны, это только условный preview на копии
позиции с очищенным en passant, а не прогноз следующего хода или карта атак.
Выбор фигуры не изменяет FEN/очередь/историю. Превращение требует выбора q/r/b/n.
Навигация сохраняет будущее до первого нового легального хода, который создаёт ветку.

## Ручная проверка

1. Выбрать e7 в начальной позиции: красные маркеры, FEN не меняется; e7-e5 запрещён.
2. e2-e4, e7-e5, g1-f3; назад/вперёд; из прошлого сыграть другое продолжение.
3. Сменить сторону: доска развёрнута, история пуста; союзные чёрные — синие.
4. Рокировка: e4 e5 Nf3 Nc6 Bc4 Nf6, затем e1-g1.
5. En passant: после рестарта e4 a6 e5 d5, затем e5-d6.
6. Превращение: a4 h5 a5 h4 a6 h3 axb7 hxg2 bxa8 (выбор фигуры); повторить для четырёх вариантов.
7. Мат: f3 e5 g4 Qh4. Проверить статус.
8. На узком экране/телефоне повторить кликами/касаниями; проверить историю и режим «Тренировать»: выбрать C60 Ruy Lopez, сыграть e4, Nf3, Bb5 за белых; затем повторить за чёрных.

## Структура и границы

`frontend/src/chess/core.ts` — чистый state/правила, без React. `App.tsx` — UI.
Контракт и заранее определённые сценарии: `docs/CHESS_CORE_ACCEPTANCE.md`.

Каталог полон относительно закреплённых TSV, а не всех возможных дебютных партий.
**DATA-02A** — завершённый ограниченный пилот Lichess: 10 позиций, покрытие
84/123 каталоговых продолжения. **DATA-02B-01** подключает локальный статический
экспорт к UI; 39 непокрытых продолжений показывают «Нет данных».
Источник, период и rating/speed buckets видны у списка продолжений.
[Команды экспорта, тесты и ограничения](docs/DATA-02B-01_REPORT.md).
Реальный `frontend/src/statistics/pilot.generated.json` игнорируется Git: перед
локальным build/dev выполнить экспорт по инструкции; без файла UI явно сообщает,
что набор не подключён. Токен frontend/экспорту не нужен, runtime-запросов к Lichess нет.
Нет backend, оценки движка, сохранения после перезагрузки или аккаунтов.
Ответы тренировки берутся только из дерева; статистика не меняет правила тренировки.
В данных нет вымышленных оценок/статистики. Preview невозможной очереди не обещает
будущую легальность. Длинная история пересчитывается с начальной позиции; для
дебютного MVP это приемлемо. Перезагрузка страницы сбрасывает партию.

## Пакетный pipeline статистики (DATA-02B-02)

Offline-план: 5579 позиций с продолжениями из 7983, 2404 терминала не запрашиваются;
279 пакетов до 20 позиций. Актуальный cache/coverage и остаток запросов показывает
controller status ниже (кеш может пополняться). **Массовое наполнение не выполнено.** Executor по умолчанию dry-run;
сетевой режим требует явного `--execute`, лимита ≤5 новых позиций и бюджета ≤15
HTTP-попыток. Общие lock/rate state и проверяемый journal сохраняют resume.

```bash
# Один раз; затем использовать --check вместо повторной записи:
node tools/prepare_stats_batches.mjs
python3 -B tools/stats_batch.py run \
  --dataset-id stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9 \
  --position-limit 5 --attempt-budget 10
```

Offline merge экспортирует только завершённые пакеты в ignored `.local-data`
shards, не меняет pilot UI и не добавляет весь граф в JS bundle. Токен нужен только
явному сетевому исполнению, только `LICHESS_API_TOKEN`. Полные команды, тесты,
coverage UNKNOWN/ZERO/KNOWN, оценки и оставшиеся gates:
[DATA-02B-02_REPORT](docs/DATA-02B-02_REPORT.md).

## Контроллер сбора (DATA-02B-03)

`tools/stats_collect.py` добавляет durable UTC budgets, общий lock/cooldown,
ограниченный manual run, crash recovery и JSON status. По умолчанию **0 HTTP**:

```bash
python3 -B tools/stats_collect.py status \
  --dataset-id stats-a70b32d23fb0be7f3587542f52e815184187953049c6f6437c5236a8e14b71f9 \
  --policy tools/statistics-policy.example.json
```

Профиль первых проверок: 5 позиций / 15 attempts / 120 s / 3 failures за run;
25 позиций / 75 attempts / 5 failures за UTC день, совместно для всего кеша.
Для сети нужны явные init policy и `--execute`; первый день init закрыт из-за
неизвестного старого расхода. Run flags не повышают сохранённые limits.
После init сетевые legacy CLI блокируются, offline audit/export сохраняются.
Неоднозначный request без подтверждённого snapshot требует разбора владельцем.

Systemd user templates только подготовлены — не установлены/не включены. Секрет:
manual env `LICHESS_API_TOKEN` или private `LoadCredential` raw file, не shell `.env`
в unit. Команды, формат журнала, tests и открытые gates:
[DATA-02B-03_REPORT](docs/DATA-02B-03_REPORT.md).

## Полная проверка данных и измерения

`npm test` запускает unit и один пакетный integrity-процесс: checksum закреплённых
TSV, глобальная дедупликация, ID, replay всех линий/рёбер, aliases и тренировка
каждой цели за оба цвета. Полная проверка дольше обычных unit; прогресс выводится
каждые 500 линий, без тысяч test workers и без увеличения timeout.

```bash
cd frontend
npm run import:openings -- --check
npm test
npm run build
npm run benchmark:openings
# В другом терминале сначала npm run dev; затем browser/DOM benchmark:
node scripts/benchmark-catalog.mjs
```

Node benchmark измеряет модель и текущий dist после build; это не browser timings.
Browser benchmark требует разрешённого loopback и Chrome, использует по умолчанию
http://127.0.0.1:5173 (BENCH_BASE_URL принимает только IPv4 loopback HTTP).
