# FUNC-01 — Advanced Opening Training

Дата: 2026-12-03. Ветка `feat/mvp-0.1-home`, baseline/HEAD
`fd4a295e14f823d70aa6b802cc68cbb496742c67`. **BLOCKED** по обязательным browser/npm
audit gates среды. Реализация и доступные unit/integration/build проверки
подготовлены; desktop/mobile acceptance не объявляется пройденным.
Commit/push/deployment не выполнялись.

## Preflight, scope и допущения

AGENTS.md/repo-local `.codex/config.toml` не найдены. Прочитаны roadmap, App,
OpeningCatalog, model/core/highlights, текущие unit/integrity/Playwright tests и
сигнатуры callbacks установленного react-chessboard. Исходное рабочее дерево:
только untracked `docs/REL-04_REPORT.md`; он не изменён.

Skills по фазам: orchestrate/test-architect → impl → quality-gate → read-only
review-diff/security-check → docs-update. Отдельные агенты не запускались.
План: закрепить AC/attempt contract → pure graph hint/run model → UI integration →
unit/real-data/SSR/E2E scenarios → Quality Gate → review/documentation.

Новые production dependencies не добавлены. DATA-01/position contract, training
reachability, правила chess.js, контроллер сбора, budgets, кеш, systemd и backend
не изменялись. Только frontend display/session behavior и классификация результата
существующего trainMove. OpeningCatalog переиспользован без изменений.

Допущения приняты явно: одна подсказка означает первое раскрытие через кнопку в
текущей позиции; метрики относятся только к одному in-memory прохождению. Обычная
подсветка UX-02 не является раскрытием учебной подсказки. Keyboard sensor остаётся
существующим в react-chessboard; новые native buttons доступны с клавиатуры.
Точная работа focus/drag/touch/overflow на браузерах требует E2E вне sandbox.

## AC и тестовая матрица

Матрица задана до реализации как PLANNED. Preconditions: isolated synthetic graph
fixtures, существующий chess.js, pinned DATA-01 для integration, real browser/localhost
для Playwright. Fixtures никогда не подменяют production opening data.

| ID / AC | Observable oracle / уровень | Риск и gate | Evidence |
|---|---|---|---|
| T1 / TRAIN-01 | Легальный edge к выбранному target; приоритет выбранной линии; visited pruning; FEN/history неизменны. Unit + actual DATA-01 integration. | Высокий риск неверной подсказки; обязательный. | PASS: оба цвета, canonical/transposed paths, cycles, history/complete/turn/game-over/no-path, реальная D35 transposition |
| T2 / TRAIN-02 | Illegal/off-target не меняют state; accepted даёт старый auto reply; classifications не выдумывают оценок. Unit/integration/E2E. | Высокий regression risk; обязательный. | Unit PASS; browser feedback checks BLOCKED |
| T3 / TRAIN-03 | Один gesture → максимум одна попытка; accepted counts=3 white/2 black для C60; repeated hint once/position; fresh run resets. Unit/promotion/E2E. | Высокий риск ложных counters; обязательный. | Unit PASS: receipts, stale run/target, promotion, history gates; native dblclick/drag/tap BLOCKED |
| T4 / TRAIN-04 | Target reached + live tail → result; errors/hints определяют clean; history скрывает результат; repeat/side/target start fresh. Unit/SSR/E2E. | Средний/высокий; обязательный. | Unit/real-data/SSR PASS; browser transitions BLOCKED |
| T5 / TRAIN-05 | Компактная прежняя card, Russian labels, native controls, aria-live, mobile wrapping; без stale hints в history. SSR/E2E. | Средний UX/a11y; обязательный browser gate. | SSR PASS; layout/focus/keyboard/touch BLOCKED |
| T6 / regression | Старые chess core, DATA-01, UX, BUG-01, promotion и statistics scenarios. Repository Quality Gate. | Высокий; обязательный. | Unit/integrity/build results ниже; Playwright/audit BLOCKED |

Тесты сравнивают поведение с заданными SAN/UCI, counters, независимыми исходными
линиями и position invariants, а не только наличие DOM. Temp/npm test outputs
игнорируются Git; статистический кеш и production не используются как write target.

## TRAIN-01 — контракт подсказки

`trainingHint(plan, state)` — pure function в `openings/model.ts`:

```text
available=true: edge{uci,san,to}, message
available=false: reason=history|complete|turn|game-over|no-path, message
```

Она использует существующий trainingEdges reachability: нельзя войти в уже
посещённую позицию или принять ветку, из которой к выбранной цели больше нельзя
пройти без повторения. Порядок preferred edge выделен из прежнего opponentReply
без изменения правил: допустимый ход выбранной линии → меньшая distance до target →
лексикографический UCI. И подсказка, и автоответ используют один этот порядок.
Подсказка не выполняет ход, не меняет FEN/turn/history/selected line и не является
оценкой Stockfish, популярностью или рекомендацией силы хода.

Gate priority: history → complete → wrong turn → game over → отсутствие пути.
В UI hint button disabled с видимой причиной при history/complete/turn/game-over
и открытом promotion dialog. Если пути нет, по нажатию появляется причина без
расхода hint counter. После хода/навигации/reset старый текст очищается.

## TRAIN-02/03 — попытки, feedback, идемпотентность

`trainMove` сохраняет прежнюю проверку, ответы и GameState semantics; добавлено
поле kind: accepted/off-target/illegal/history/complete/turn. Сообщение off-target
явно ограничено данным деревом и запретом повторов, а не утверждает шахматную
плохость хода. Отклонённая попытка возвращает тот же GameState.

`openings/training.ts` — pure run model:

```text
TrainingRun {id, openingId, counts{correct,wrong,illegal,hints},
             receipts[{id,accepted}], revealed[positionKey]}
submitTrainingAttempt(plan,state,run,{runId,id},from,to,promotion?)
revealTrainingHint(plan,state,run)
trainingOutcome(plan,state,run) -> {complete,errors,clean}
```

Одна попытка — **завершённая отправка** from/to[/promotion] в живом тренировочном
контексте. В UI это destination click после выбора своей фигуры, завершённый
keyboard/pointer drag/drop либо выбор фигуры в promotion dialog. Выбор/смена своей
фигуры, условный preview соперника и его закрытие, открытие/отмена promotion,
history navigation, mode switching и render не считаются попытками.

- accepted → correct +1 за действие пользователя, даже если история выросла на два
  полухода с автоматическим ответом; auto reply никогда не считается отдельно.
- off-target (ход легален, но не проходит graph/visited constraint) → wrong +1.
- illegal → illegal +1.
- history/complete/turn gates → counters не меняются.
- Ошибки = wrong + illegal; повторить можно новым пользовательским действием.

После отклонения click-хода выбор снимается: для новой попытки снова выбрать свою
фигуру. Условный preview не трактуется как попытка переместить фигуру соперника.
Pointer/keyboard interaction получает gesture ID, DnD start — ID своей отправки;
promotion хранит исходный ID до окончательного выбора. Повторный callback того же
ID возвращает receipt без повторного trainMove/counters. Native double-click
(detail>1) в training capture не отправляется повторно. Синхронные refs текущего
GameState/run/selection предотвращают отправку stale state до следующего React render.
Новые id/target context при reset/смене линии отвергают старые callbacks.
Таймер/debounce, способный поглотить осознанную новую попытку, не используется.

Первая раскрытая подсказка данной позиции → hints +1. Повторное нажатие без смены
позиции не увеличивает счётчик. Подсказка, вычисленная для тестового oracle, не
считается пользовательским раскрытием: в приложении учёт проходит только через
revealTrainingHint. Показатели не выводятся из длины истории и не пересчитываются
при render/effect. Run receipts хранят только ID/outcome, не копии партии.

Feedback — русский текст, aria-live polite. Ошибки сохраняют role alert для
совместимости, accepted feedback имеет role status. Новый результат попытки
переобъявляется; duplicate callback не создаёт объявления. Никаких fictitious
Stockfish scores, trap advice или persistent progress нет.

## TRAIN-04/05 — завершение и UI

Существующая «Текущая тренировка» card содержит counts, кнопку hint и компактный
result block. Новая board panel не создаётся. Completion показывается только при
cursor=end и достижении выбранного target; title/ECO берутся из выбранной линии,
а не случайного alias текущей позиции. Result содержит сторону, errors/hints,
«Повторить» и «Выбрать следующую линию». Последняя открывает существующий каталог.

`clean = complete && wrong==0 && illegal==0 && hints==0`. В history result block
скрыт, counters сохранены, hint disabled, его старый SAN не показывается. Возврат
в tail восстанавливает result. Repeat/restart/side switch/новая линия создают свежий
run и пустые counters; сторона сохраняется при выборе следующей линии.
При выходе в свободное исследование training context очищается.

Для C60 Ruy Lopez e4/e5 Nf3/Nc6 Bb5: white correct=3, black correct=2, moves=5.
Если короткая линия достигается первым автоматическим ответом (например, one-ply
цель за чёрных), correct=0 законен: пользовательских ходов не выдумывается.
Reload теряет run; receipts растут только в памяти текущего прохождения.

## Quality Gate / фактические результаты

| Команда | Результат |
|---|---|
| `npx vitest run src/openings/training.test.ts scripts/training.test.mjs` | PASS, 16 новых tests, 2.72 s |
| `npm run typecheck` | PASS, финальный повтор exit0 |
| `npm run lint` | PASS, финальный повтор exit0 |
| `npm test` | PASS, exit0: 89 unit / 9 files, 9.89 s; source/replay всех 3865 линий PASS; 7730 training cases PASS, integrity416.49 s, max36 plies |
| `npm run build` | PASS, финальный повтор exit0, 3.45 s; CSS7.48kB, JS1263.52kB / gzip334.04kB; прежнее предупреждение chunk>500kB |
| targeted Playwright `--grep FUNC01` | BLOCKED, exit1: config.webServer не смог стартовать; assertions не исполнялись |
| полный Playwright `--forbid-only --workers=1` | BLOCKED, exit1: config.webServer не смог стартовать; assertions не исполнялись |
| direct loopback curl | BLOCKED, exit7: failed to open socket, Operation not permitted |
| `npm audit --fetch-retries=0` | BLOCKED, exit1: EAI_AGAIN registry.npmjs.org |
| `npm audit --omit=dev --fetch-retries=0` | BLOCKED, exit1: EAI_AGAIN; 0 vulnerabilities не подтверждается этим запуском |
| `git diff --check` | PASS, exit0; новые файлы дополнительно проверены через `--no-index --check` |

Python не затронут — Python gate N/A. Новых зависимостей/lockfile changes нет.
pytest/ruff/black/pre-commit не настроены в найденной repo configuration.
Playwright discovery: PASS, exit0, 46 tests / 5 files (8 новых случаев в двух
проектах). Это discovery, не выполнение. Playwright добавляет обе project-конфигурации: errors/hints/history/result/reset,
оба цвета/clean/next target/keyboard buttons, drag idempotency и real D35 transposition.
Mouse drag test имеет предусмотренный mobile skip; mobile tap paths покрываются
отдельными сценариями. Discovery не считается успешным browser run.

## Review / ограничения

Выполнен отдельный read-only self-review final diff от fd4a295 по TRAIN-01..05
и матрице: hint/auto-reply сохраняют общий прежний порядок; отклонения возвращают
исходный GameState; receipt/run IDs защищают pure submission от повторного учёта;
promotion хранит gesture до выбора; selection отделён от attempt; reset и history
имеют разные контракты. Старые тесты не изменены. Security-check: новых сетевых
клиентов, хранилищ, dependencies, секретов и raw HTML sinks нет; UI-тексты проходят
обычный React escaping. Найденных блокирующих статических дефектов нет. Это
self-review исполнителя, не независимая внешняя приёмка.
Static review/SSR не заменяют desktop/mobile, assistive tech, native DnD и физический
телефон. Их приёмка остаётся обязательной перед READY_FOR_REVIEW.

## Changed files

- `frontend/src/openings/model.ts`: pure hint и typed feedback classification.
- `frontend/src/openings/training.ts`: in-memory run, attempt receipts/hints/outcome.
- `frontend/src/openings/TrainingPanel.tsx`: counters, hint, result/repeat/next.
- `frontend/src/App.tsx`, `frontend/src/style.css`: event/state integration и scoped styles.
- `frontend/src/openings/training.test.ts`, `frontend/scripts/training.test.mjs`.
- `frontend/tests/training.spec.ts`.
- `README.md`, `docs/ChessOpening_Lab_ROADMAP_updated.md`, этот report.

Existing tests не ослаблялись и не изменялись. DATA-01 JSON, OpeningCatalog, chess core,
statistics, controller/budgets/cache/systemd/infra, dependencies и REL-04_REPORT не менялись.
Git staging/commit/push/tag/deployment не выполнялись.

## How to verify

На обычной Fedora из `frontend/`:

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e -- --forbid-only --workers=1
npm audit
npm audit --omit=dev
# Для focused browser проверки:
npm run test:e2e -- --forbid-only --workers=1 --grep FUNC01
cd ..
git diff --check
```

Для browser нужен localhost и Chrome текущего config. Не менять timeout/tests для
сокрытия failures. Для ручной проверки `npm run dev`, открыть локальный URL:

1. Каталог → C60 Ruy Lopez → тренировать белыми. Подсказка дважды: hints=1,
   исходные FEN/history не изменились.
2. После выбора e2 отправить e5: illegal=1, доска та же; d2-d4: wrong=1.
   Выполнить e4, Nf3, Bb5: correct=3, history5, errors2/hints1, clean badge отсутствует.
3. Повторить: всё0. Пройти без подсказки: clean badge есть. История ← отключает hint
   и скрывает result; tail восстанавливает его без изменения counters.
4. Сменить сторону на чёрных: всё0, e4 auto; e5/Nc6 → correct2, clean result.
   «Следующая линия» → B20 Sicilian: свежие counters, сторона чёрных сохранена.
5. D35 Queen's Gambit Declined: Normal Defense, white c4 затем d4 с auto replies:
   hint Nc3, FEN не меняется от hint; Nc3 завершает target, hints1 исключает clean.
6. Повторить на mobile375 и desktop drag; проверить keyboard Hint/Repeat/Next,
   focus/Escape/promotion и старые UX-01/02/BUG-01 scenarios.

## Risks / edge cases

Обязательные E2E и актуальный npm audit заблокированы; физический телефон и
screen reader не проверялись. Receipt дедупликация доказана unit-тестами; реальная
комбинация touch/mouse/DnD требует browser acceptance. Общая legal-move подсветка
не равна hint к target и не считается раскрытием кнопки. История не отменяет уже
учтённые ошибки/подсказки; только fresh run reset. Длинное прохождение с большим
числом ручных попыток хранит receipts в памяти, без постоянного прогресса. Цель
позиционная; короткая линия может завершиться auto reply без хода пользователя.
Граф отражает именованные линии источника и не обещает полноту шахматных путей.
Stockfish, ловушки, адаптивное обучение и повторение ошибок остаются будущими этапами.
