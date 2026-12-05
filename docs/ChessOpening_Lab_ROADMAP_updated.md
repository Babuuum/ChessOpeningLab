# ChessOpening Lab — последовательный roadmap

**Принцип:** прежде технический MVP на домашнем сервере; затем продуктовые аккаунты и монетизация; VPS — **отдельный публичный релиз**, а не инфраструктура MVP. Очередь анализа не внедряем до измеренной необходимости.

Статус на 2026-12-04: **DONE** — реализованный проверенный объём; **PARTIAL** —
реализована часть либо остаётся acceptance gate; **PLANNED** — будущая работа.
Статус этапа не означает публикацию релиза. Текущий этап — FUNC-02; остальные строки задают направление,
не обещают готовую функциональность.

| Этап | Статус | Состав и критерий перехода |
|---|---|---|
| **R0.1 — Foundation** | PARTIAL | Static React frontend, Docker/Caddy, Compose и frontend CI существуют. Backend/БД и подтверждённый CI/независимый release acceptance ещё нужны. |
| **R0.2 — Chess core** | DONE | chess.js, история, рестарт, ориентация, исследование выбранной линии и базовая тренировка. Существующие unit/E2E регрессии; не включает будущие UX/адаптивное обучение. |
| **UX-01/UX-02 — Board UX** | PARTIAL | Красный ореол короля при шахе/мате; переключаемые все ходы, различимые категории и безопасный условный preview. Реализация находится в репозитории; desktop/mobile acceptance должен пройти Quality Gate, см. UX-01-02_REPORT.md. |
| **R0.3a — Full Opening Database** | PARTIAL | DATA-01: все 3865 валидных уникальных линий pinned CC0, 149 семейств, стабильные content ID, глобальный поиск и ограниченный DOM. Caro-Kann, King's Indian, Queen's Gambit/Accepted/Declined, aliases и транспозиции сохранены. Реализация и Node-измерения подготовлены; browser/E2E acceptance остаётся открытой, см. DATA-01_REPORT.md. |
| **R0.3b / DATA-02 — Statistics** | PARTIAL | DATA-02A pilot COMPLETE: 10 позиций, 84/123 покрытых продолжения; repeat 10 hits/0 requests. DATA-02B-01: локальный whitelist-экспорт, UI распределения white/draw/black и явный unknown, без смены фильтров. Browser/audit gates и условия публикации открыты; см. DATA-02B-01_REPORT.md. DATA-02B-02: offline full plan (5579 запросных позиций / 279 пакетов), bounded executor, journal и sharded merge подготовлены; см. DATA-02B-02_REPORT.md. DATA-02B-03: controlled run/status, durable UTC budgets, crash recovery и отключённые systemd templates подготовлены; native/system/browser/audit приёмка открыта, см. DATA-02B-03_REPORT.md. Массовое пополнение, scheduled activation и новые cohorts PLANNED; полный UI loader не реализован. |
| **R0.3c — Backend** | PLANNED | FastAPI, PostgreSQL, Redis; API позиций и статистики, валидация, timeouts, кеш и fallback. Контракты и интеграционные тесты до подключения frontend. |
| **R0.4 — Advanced Training** | PARTIAL | FUNC-01: pure graph hints за оба цвета, feedback, in-memory attempt/hint counters и completion/repeat/next line реализованы. Browser/audit acceptance открыта, см. FUNC-01_REPORT.md. FUNC-02: отдельный каталог пяти проверенных ловушек, сценарная модель, подсказки, ошибки и объяснение после завершения подготовлены; см. FUNC-02_REPORT.md и открытые gates. Адаптивное обучение и повторение ошибок PLANNED; неподтверждённых оценок нет. |
| **R0.5 — Stockfish** | PLANNED | Серверная оценка FEN, лучшие ходы/PV, фиксированные limits, ограниченный EnginePool, кеш и защита от перегрузки. Проверить права, ресурсы, hit/fallback и воспроизводимость параметров анализа. |
| **R0.6 — MVP HOME** | PARTIAL | Production image и loopback smoke подтверждены владельцем; независимая LAN/recovery-приёмка и CI остаются открытыми (REL-04). До DONE: разрешённые LAN-проверки, restart и изолированный rollback rehearsal. |
| **R0.7/R0.8 — Accounts & Monetization** | PLANNED | Аккаунты, прогресс, избранное, платежи и подписки. Авторизация и изоляция данных; идемпотентные webhook/entitlements, отмена/возврат и подтверждённая ценовая гипотеза. |
| **R0.9a — Release Audits** | PLANNED | Независимые UX/UI, functional, accessibility, SEO и security-аудиты. Приоритизированные findings, исправления и повторные проверки; self-review не заменяет независимую приёмку. |
| **R0.9b — Codex Marketing Pipeline** | PLANNED | Исследование аудитории/конкурентов → позиционирование → SEO/контент → каналы → эксперименты и KPI. Источники и проверяемые гипотезы; публикации/рассылки только с отдельной авторизацией. |
| **R1.0 — Public Launch** | PLANNED | VPS, HTTPS, домен, первые пользователи и обратная связь. Публичный запуск после закрытия release gates: безопасность, accessibility, нагрузка, наблюдаемость, проверенное восстановление и rollback. |
| **R1.1+ — Scale** | PLANNED | Очередь Redis/worker, отдельный Stockfish сервер, CDN/масштабирование — только после измеренной нагрузки. |
| **R2.0 — Mobile** | PLANNED | PWA, затем Android/iOS при подтверждённой потребности; адаптивный web остаётся первым клиентом. |


## Подзадачи каждого этапа в YouTrack

1. **Discovery/Architecture:** цель, ограничения, контракты, риски, проверяемые AC.
2. **Independent test design:** ожидаемое поведение, тестовые данные, негативные сценарии.
3. **Implementation:** минимальные проверяемые изменения без сторонних production-зависимостей сверх утверждённого стека.
4. **Review/Security:** анализ диффа, угрозы, лицензии данных и движка.
5. **Quality gate:** pytest; ruff check .; black .; pre-commit run -a (при наличии), TS checks/Vitest/Playwright, интеграционные и нагрузочные тесты при необходимости.
6. **Evidence and handoff:** изменённые файлы, принятые AC, как воспроизвести, известные риски.

## Правило перехода к VPS

VPS **не покупается и не настраивается сейчас**. Развёртывание на внешнем сервере планируется только после домашней приёмки R0.6, аудитов R0.9a и подготовки запуска R0.9b; нужны тесты восстановления и подтверждённые ресурсные требования. Личные кабинеты/платежи обязательны перед запуском только если он включает платный доступ. Домашний сервер сохраняем как тестовую/staging среду.

## Масштабирование движка

Условие для будущей очереди и отдельного вычислительного сервера: устойчивые пики занятости EnginePool, рост p95 latency/доли `ANALYSIS_BUSY`, снижение hit ratio после оптимизации и прогрева. До этого Redis — только кеш, а ограниченный EnginePool не ставит запросы в долгую очередь.
