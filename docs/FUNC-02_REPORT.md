# FUNC-02 — Opening Traps

2026-12-04. Ветка `feat/mvp-0.1-home`, baseline HEAD
`063ced5f4bdec098211068f1adf925cf2cc332ae`. **BLOCKED**: обязательные E2E и npm audit недоступны в sandbox.
Commit/push/deployment не выполнялись.

## Preflight и границы

AGENTS.md и repo-local `.codex/config.toml` не найдены, включая родительские
каталоги. Исходное рабочее дерево: только untracked `docs/REL-04_REPORT.md`,
оставлен без изменений. Прочитаны roadmap, FUNC-01 report, App, модель графа,
training session/panel, chess core/highlights, текущие тесты и конфигурация проверок.
Skills применены по фазам: orchestrate/test-architect → implementation →
quality-gate → read-only review-diff/security-check → docs-update.
План: источники → сценарии/цели → pure model → изолированный UI → tests → gate → review/docs.

Это FEATURE/CHANGE со средним/высоким риском ошибок сценария и раскрытия решения.
DATA-01, FUNC-01, DATA-02, collectors/budgets/cache/systemd, backend, dependencies,
Docker и production не изменяются. В App добавлена только ветка режима и карточка.
История обычной тренировки/исследования не меняется. Python не затронут.

Допущения: одна опубликованная ветка на упражнение, фиксированная сторона игрока;
поддержка обоих цветов обеспечена набором. Другие легальные пути, в том числе
потенциально выигрышные, отклоняются без оценки их силы. Автоответы — сценарий,
не утверждение, что лучшая защита обязана следовать именно так. Исторические даты,
авторство партий и легенды о названиях не добавляются: подтверждается употребление
названия и воспроизводимая линия, не архивная атрибуция конкретной партии.

## Источники и проверенные линии

Проверено 2026-12-04 по первичным опубликованным учебным страницам Opening Puzzles.
Заимствованы фактическая нотация, название и ECO, не тексты объяснений, оценки
движка, игровые проценты, изображения или целая сторонняя база. Русские объяснения
написаны самостоятельно и проверены по фигурам финальной позиции.

| ID / название | ECO / связанный дебют | Игрок / ошибка соперника | Проверяемая ветка | Источник |
|---|---|---|---|---|
| `legal` — Мат Легаля | C41 / Philidor Defense | Белые / 5...Bxd1 | 6.Bxf7+ Ke7 7.Nd5# | [Légal's Mate](https://openingpuzzles.com/traps/legals-mate/) |
| `blackburne` — Шиллинговая ловушка Блэкберна | C50 / Italian Game | Чёрные / 4.Nxe5 | 4...Qg5 5.Nxf7 Qxg2 6.Rf1 Qxe4+ 7.Be2 Nf3# | [Blackburne Shilling Trap](https://openingpuzzles.com/traps/blackburne-shilling-trap/) |
| `elephant` — Elephant Trap | D51 / Queen's Gambit Declined | Чёрные / 6.Nxd5 | 6...Nxd5 7.Bxd8 Bb4+ 8.Qd2 Bxd2+ 9.Kxd2 Kxd8 | [Elephant Trap](https://openingpuzzles.com/traps/elephant-trap/) |
| `kieninger` — Ловушка Кинингера | A52 / Budapest Gambit | Чёрные / 8.axb4 | 8...Nd3# | [Kieninger Trap](https://openingpuzzles.com/traps/kieninger-trap/) |
| `englund` — Ловушка Энглунда | A40 / Englund Gambit | Чёрные / 6.Bc3 | 6...Bb4 7.Qd2 Bxc3 8.Qxc3 Qc1# | [Englund Gambit Trap](https://openingpuzzles.com/traps/englund-gambit-trap/) |

Полные setup sequences, последний ошибочный ход и фиксированные target FEN находятся
в `frontend/src/traps/data.ts`. Всего 5 записей, 77 полуходов полного replay,
23 полухода решения (14 ходов пользователя, 9 сценарных ответов). Четыре конечные
позиции — мат по chess.js. Elephant — не мат: у чёрных на одного коня больше,
у белых на одну пешку больше; это проверяется подсчётом фигур, без engine evaluation.
У Легаля используется именно опубликованный вариант с 4...g6, не смешение порядков.

Источники доступны из результата упражнения по явному клику. Runtime-загрузки
страниц, изображений или статистики нет. Фактические источники перечислены в наборе;
историческое происхождение имён сверх подтверждённых названий не заявляется.

## Контракты модели

`TrapDefinition`: id, name, ECO/opening, setup SAN[], mistake SAN, side, line SAN[],
точный шестипольный targetFen, outcome mate/material, собственное explanation,
источники title/url. `prepareTrap()` проверяет metadata, строгий canonical SAN через
chess.js от стандартного старта, сторону ошибочного хода, отсутствие раннего конца,
точный target и соответствие mate/material. Подготавливает initialFen и steps
с UCI/SAN/FEN. Коллизии ID запрещены; сломанный authored сценарий вызывает ошибку,
а не допускается как упражнение. При добавлении данных нужен новый integrity gate.

`TrapRun`: run ID, trap ID, GameState с initialFen задачи, errors/hints,
раскрытые позиции и receipts действий, feedback kind/message. Это отдельное
состояние: не используется TrainingRun, выбранная цель/достижимость FUNC-01 или
статистика. Функции startTrap/submitTrapMove/trapHint/trapComplete чистые.

Попытка — завершённая отправка from/to[/promotion] с board click/drop или валидной
формы UCI. Неверный формат текста не отправляется как шахматная попытка. Выбор
фигуры, render, открытие/отмена выбора превращения, отказ от drag за пределами
доски и подсказка не являются ходами. Illegal и legal off-script дают errors+1,
разные сообщения и тот же GameState (FEN/turn/history). Повтор receipt не учитывается;
stale run/другая ловушка отвергаются. Правильный ход вызывает только следующий
сценарный ответ соперника, без добавления ошибок/подсказок. Цикл автоответов ограничен
длиной валидированной линии и проверкой реального продвижения/FEN.

Подсказка сообщает только следующий SAN/from/to, не выполняет ход и не меняет
GameState. Первое раскрытие на данном ply даёт hints+1; повтор бесплатен. Завершение
требует одновременно исходный контекст, нужное число полуходов, live tail и точный
целевой FEN. Сам по себе счётчик ходов или флаг check/game-over недостаточен.
Завершённое упражнение не принимает ходов/подсказок. Repeat/другая запись монтируют
свежий run; нет localStorage или постоянного прогресса. Clean = errors0 и hints0.

## UI и отсутствие преждевременного решения

Третья карточка главного экрана → каталог пяти записей → отдельная доска по стороне
игрока, задача, счётчики и hint. Решение не встроено в title/aria-label/feedback.
Нет общих opening continuations, статистики, выбранной линии FUNC-01 и будущей
истории. Выделение показывает обычные legal moves, а не только правильный ответ.
Объяснение, полная пройденная ветка и источники вообще не смонтированы до completion.
После него: сторона, ECO/name, ошибки, подсказки, clean badge, тактическая идея.
Repeat и каталог доступны всегда. Шах/мат используют прежний boardHighlights.

Touch/click и drag используют существующий Chessboard. Для гарантированного
клавиатурного пути есть native details/form «Ход с клавиатуры»: UCI from/to, optional
q/r/b/n; Enter отправляет ход. Native buttons и aria-live объявляют feedback/hint.
На старте/повторе фокус переходит на заголовок задачи, при возврате — каталог.
Сценарии текущего набора не содержат превращений; pure submit принимает promotion,
для board предусмотрен inline выбор, без нового modal/focus trap.
Стили ограничены trap-mode/catalog/input; остальная визуальная система сохранена.

## Матрица тестирования — до реализации PLANNED

Общие preconditions: локальные authored fixtures и установленный chess.js, временное
in-memory состояние; без сети и записи production/кеша. E2E — только dev localhost,
изолированный browser context. Предусловия браузера и registry проверяются отдельно.

| AC / ID | Независимый oracle / сценарии | Уровень / риск / gate | Evidence |
|---|---|---|---|
| TRAP-01 / T1 | Опубликованные полные линии, фиксированный target FEN, шахматная легальность, уникальные ID; false SAN/mate/target/source отвергаются | unit/integrity, высокий, обязательный | 5 полных replay, мат/материал отдельно |
| TRAP-03 / T2 | Illegal и legal off-script сохраняют FEN/history/turn, различаются feedback, ошибки +1 | unit/E2E, высокий, обязательный | Identity/serialization, известные c4-c5 и a2-a3 |
| TRAP-02/03 / T3 | После правильного хода сценарный ответ, обе стороны, точный target, нет раннего completion | unit/integration/E2E, высокий, обязательный | Все 5 веток; неверная ветка той же длины |
| TRAP-04 / T4 | Hint не двигает, повторный hint once/ply, duplicate receipt once, reset/errors/clean | unit/integration/E2E, высокий, обязательный | Fresh run/stale callback/history/complete gates |
| TRAP-02/05 / T5 | Нет explanation/future moves/общих панелей до completion; keyboard/touch, focus, mobile overflow | SSR/E2E, высокий, обязательный browser gate | SSR catalog/result; пять browser-сценариев в двух проектах |
| TRAP-06 / T6 | FUNC-01 и chess/UX/данные не регрессировали | Полный repository gate, высокий, обязательный | Старые тесты сохранены; unit/integrity PASS; browser/audit BLOCKED |

Mocks/SSR не доказывают DOM layout, реальные browser input/focus или touch/DnD.
Отдельный внешний reviewer не запускался; read-only self-review указан отдельно.

## Quality Gate

| Команда из frontend/ | Фактический результат |
|---|---|
| `npx vitest run src/traps/model.test.ts scripts/traps.test.mjs` | PASS, 19 tests, exit0, 1.10 s |
| `npm run typecheck` | PASS, финальный повтор exit0 |
| `npm run lint` | PASS, финальный повтор exit0 |
| `npm test` | PASS, exit0: 108 tests / 11 files, 10.79 s; source/replay3865 и training7730 PASS, integrity449.09 s |
| `npm run build` | PASS, финальный повтор exit0, 3.85 s; JS1278.43kB / gzip338.50kB; CSS7.76kB |
| `npm run test:e2e -- --forbid-only --workers=1 --grep FUNC02` | BLOCKED, exit1, webServer не стартует, assertions не исполнялись |
| `npm run test:e2e -- --forbid-only --workers=1` | BLOCKED, exit1, webServer не стартует, assertions не исполнялись |
| `npm audit --fetch-retries=0` | BLOCKED, exit1, EAI_AGAIN registry.npmjs.org |
| `npm audit --omit=dev --fetch-retries=0` | BLOCKED, exit1, EAI_AGAIN registry.npmjs.org |
| `git diff --check` из корня | PASS, exit0; новые файлы дополнительно `git diff --no-index --check` |

Дополнительная диагностика `npm run dev -- --port 5173 --strictPort`: exit1,
`listen EPERM: operation not permitted 127.0.0.1:5173`, подтверждает блокер среды.
Playwright discovery `npx playwright test --list`: PASS, exit0, 56 tests / 6 files,
из них 10 новых project cases; это не browser execution. Build сохраняет прежнее
предупреждение chunk>500kB. Актуальное отсутствие vulnerabilities не подтверждено
из-за недоступного audit, исключения/отключения не вводились.

После двух UI text corrections финальный `npx vitest run`: PASS, exit0,
108 tests / 11 files, 15.17 s. Integrity source/graph/training к этим UI-текстам
не относится и не перезапускался; полный уже запущенный npm test завершился exit0.
Он подтвердил 3865 линий / 149 семейств / 7983 позиции / 8192 перехода,
7730 тренировочных сценариев за оба цвета, max36 plies.

Первый targeted run: 18 PASS / 1 FAIL из-за неверной новой фикстуры: полный правильный
список SAN ошибочно использовался как пример «того же количества ходов, иной цели».
Исправлена фикстура на легальные Bxf7+ Ke7 Nb5; требование точной цели не ослаблено.
Повтор targeted 19 PASS. Существующие tests/assertions не изменялись.
Python N/A; pytest/ruff/black/pre-commit configs в репозитории не обнаружены.
Новые dependencies и lockfile changes отсутствуют.

## Review / security

Выполнен отдельный read-only self-review по T1..T6, final diff от baseline.
Проверены отделение состояний и DOM, цель по FEN, автоответы, жесты/receipts,
hint immutability, sources/React escaping, отсутствие runtime fetch, секретов,
dependency и внешних write paths. Найдены и исправлены две UI-формулировки:
историческая ошибка перед задачей не должна называться последним ходом после
автоответа; сообщение о мате не должно содержать техническое имя библиотеки.
Затронутые unit/typecheck/lint/build перепроверены на финальном коде: PASS.
Найденных оставшихся блокирующих статических дефектов нет. Браузерная работа
жестов, фокуса и переполнения ещё не подтверждена.
Независимая внешняя приёмка этим self-review не заменяется.

## Changed files

- `frontend/src/traps/data.ts`, `model.ts`, `TrapMode.tsx` — новый локальный режим.
- `frontend/src/traps/model.test.ts`, `frontend/scripts/traps.test.mjs`.
- `frontend/tests/traps.spec.ts` — desktop/mobile, все пять ловушек и FUNC-01 переход.
- `frontend/src/App.tsx`, `frontend/src/style.css` — вход в режим и scoped styles.
- README, существующий roadmap, этот report.

## How to verify

Из обычного терминала Fedora:

```bash
cd ~/PycharmProjects/ChessOpeningLab/frontend
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e -- --forbid-only --workers=1
npm audit
npm audit --omit=dev
# Точечная проверка нового режима:
npm run test:e2e -- --forbid-only --workers=1 --grep FUNC02
cd ..
git diff --check
```

Запуск: `cd frontend && npm run dev`, открыть локальный URL Vite. Новых env variables
нет. Главная → Дебютные ловушки → Мат Легаля. До hint нет будущего SAN/объяснения.
Нелегальный c4c5 и легальный a2a3 сохраняют доску, errors2. Hint раскрывает Bxf7+
без хода. Bxf7+ автоматически получает Ke7; Nd5# открывает объяснение/источники.
Повтор очищает счётчики. Кинингер e5-d3 проверяет чёрную ориентацию/clean/мат;
Elephant f6-d5, f8-b4, b4-d2, e8-d8 заканчивается без мата. Проверить клавиатурный
Enter, touch, desktop drag, narrow viewport, возврат к каталогу и затем C60 FUNC-01.

## Risks / edge cases

Полнота шахматных альтернатив не заявляется: отклонение иного legal move означает
ограничение сценария, не объективную ошибочность. Автоответы могут быть не лучшей
защитой; мат утверждается лишь в воспроизведённой конечной позиции. Исторические
легенды не проверены и не публикуются. Решение находится в локальном JS bundle:
защищён обычный UI, не просмотр исходников/DevTools. Показатели теряются при reload;
receipts хранятся в памяти одного прохождения. Телефон/screen reader и browser gates
требуют фактической проверки; SSR/unit не заменяют её. Архивная неизменяемость внешних
источников не гарантирована, но нотация и target закреплены локальными тестами.
