# MVP 0.1.0 — Ubuntu Server / LAN handoff

Статус подготовки и фактические gates: [FINAL_RELEASE_REPORT.md](FINAL_RELEASE_REPORT.md).
Deployment NOT_RUN. Commit, push, tag, сборка/запуск Docker требуют отдельного
разрешения владельца. Эта сессия не меняет сервер, firewall, router или порты.
Текущий запрос ограничивает более широкое ТЗ v0.3: только static frontend,
локальные CC0 данные, исследование и тренировка; без API/Stockfish/БД/аккаунтов.

## Closed beta — LIVE BLOCKED

Этот раздел имеет приоритет над примерами ниже. Отдельные решения для CI и
выкладки. Runner, транспорт, права, доступность dispatch и согласование хоста
не подтверждены. Нет разрешения на удалённые действия, секреты или публичный вход.

### 1. Проверка исходников

Локальный исходный снимок до правок CI — `1548500b0bbac746e906e66a91b50f7ae5df3f60`,
tree `f47326c5a11a3c1312d10c07d668a2890acff4bf`. Эквивалентность кандидата
`0401cba` указана владельцем. Перед выпуском независимо сверить полные SHA и
деревья. Изменения workflow и документации дадут новое дерево.
Локальные ориентиры `main` — `0d733d93bb6e2408a9af1b969d8f496935c74ef2`,
`release/closed-beta-no-stockfish` — `85d5b9083374dcadfbd8344c364b296207d3342e`.
Не переносить изменения между ветками автоматически. Для каждой цели отдельно
проверить фактическую базу, diff и наличие workflow. Не использовать рабочие
каталоги QA, Stockfish, уроков или действующий сервер.

**REQUIRED / PENDING bootstrap. GitHub Actions NOT_RUN в этой сессии.**
Для каждой цели дождаться первого реального запуска Frontend checks после
подключения workflow. Проверить URL, событие, base/head, проверенный SHA,
результаты всех шагов и настройку обязательного check. Отсутствие запуска
блокирует допуск. PR проверяет merge SHA. Для выпуска нужен успешный push CI
на точном итоговом SHA beta. Ручной CI не разрешает выкладку.
Полный Playwright включает chromium и mobile, в том числе training.spec.ts
и openings.spec.ts (легальный ход вне линии сохраняет FEN, явная подсказка,
завершение партии по линии). Затем отдельный smoke Caddy проверяет оба экрана
и release.json. Полученные в CI digest баз фиксируются для одной сборки.
Временный образ runner не является утверждённым пакетом.

### 2. Ручная подготовка и отдельный допуск хоста

1. В изолированной среде без доступа к серверу зафиксировать проверенный SHA,
   tree, успешный run, платформу и утверждённые digest баз. По инструкции ниже
   собрать один раз из чистого архива. Записать image ID sha256, сверить label
   revision, выполнить loopback smoke с EXPECTED_COMMIT и проверить bundle.
   Вне пакета сохранить доверенную запись SHA, image ID и контрольных сумм.
   Далее использовать только этот пакет без пересборки. Смена идентификатора
   требует нового допуска. Хранить отдельный проверенный предыдущий пакет,
   SHA, image ID и конфигурацию. Без них и репетиции отката beta заблокирована.
2. Только после отдельного решения владельца о runner, приватном транспорте,
   целевом хосте и паре candidate/prior разрешить оператору начать процедуру.
   До любых изменений сверить только чтением журнал операции, активный image ID,
   release.json, health, конфигурацию и отсутствие параллельной операции.
   При неизвестном результате, обрыве, timeout или отмене остановить запись,
   исключить автоматический повтор и откат. Сначала повторить сверку только
   чтением, установить фактическое состояние и получить решение оператора.
   Если состояние не доказано, сохранять блокировку. Уже применённый кандидат
   повторно не запускать.
3. Сериализовать все изменения, включая откат, одной эксклюзивной блокировкой
   хоста и проекта. Под ней повторно проверить исходное состояние и актуальность
   допуска. Вести устойчивый журнал этапов. Проверить оба пакета по доверенной
   записи, после загрузки сверить оба ID. До переключения проверить здоровье
   и smoke текущей версии и кандидата на отдельном loopback порту. При сбое
   до переключения остановиться. Не менять сетевой периметр.
4. Переключить Compose один раз по ID без pull/build. Сверить ID, healthz,
   release.json и browser smoke через утверждённый приватный loopback-доступ.
   Наблюдать 15 минут за health, рестартами и ошибками HTTP/JS, повторить smoke.
   Записать результат, сохранить оба пакета и журнал после снятия блокировки.
5. При подтверждённом сбое после подтверждённого переключения записать расход
   единственной попытки отката **до** команды восстановления. Вернуть ровно
   один раз закреплённый prior ID с его конфигурацией. Проверить ID, SHA,
   health и оба экрана, повторить наблюдение. При сбое остановиться и передать
   владельцу. При неопределённости действует пункт 2, попытку не обнулять.

## Release checklist

- [ ] Владелец принимает diff и выбирает полный release commit; clean checkout.
- [ ] `npm ci`, production/full audit, typecheck, lint, unit, build, E2E, import
  integrity и `git diff --check` выполнены в разрешённой среде на финальных файлах.
- [ ] Независимый review с отдельно подтверждённым read-only доступом завершён.
- [ ] Ubuntu/архитектура (`uname -m`), диск, Docker/Compose, свободный порт,
  частный IPv4 сервера и доверенный LAN CIDR подтверждены владельцем.
- [ ] Официальные base tags проверены и закреплены реальными registry digests.
- [ ] Реальный образ: Caddy validate, health, rootfs/layers, CVE scan,
  browser smoke, restart/recovery проверены; результаты сохранены в VERIFIED.txt.
- [ ] Перенесён полный bundle; проверены checksum, image ID, revision и platform.
- [ ] Резервный проверенный образ перенесён вместе с конфигурацией и metadata;
  rollback отрепетирован. На первом релизе предыдущего образа нет: это открытый gate.
- [ ] Владелец отдельно разрешил deployment. `v0.1.0` не создавать без разрешения.

## How to verify frontend

### Ручной сценарий гостя

1. Откройте корневую страницу и нажмите «Тренировать». Входа, регистрации
   и сохранения прогресса между перезагрузками в этой сборке нет.
2. Найдите `C60 Ruy Lopez`, начните тренировку за белых. Попробуйте `d2 → d4`:
   ход легален, но не подходит для этой линии, доска не меняется. Нажмите
   «Подсказка»: должен появиться ход `e2 → e4`. Подсказка не делает ход за вас.
3. Сыграйте `e2 → e4`, `g1 → f3`, `f1 → b5`. Ответы чёрных автоматические.
   В блоке «Текущая тренировка» появится «Успешное завершение» с числом ошибок
   и подсказок. На телефоне прокрутите страницу под доску. «Повторить» сбрасывает попытку.
4. Нажмите «Исследовать ↗» на главной или «Исследовать позицию» из тренировки.
   Раздел показывает варианты из дерева. Оценки Stockfish
   и подсказок ловушек для текущей позиции здесь нет. Для отдельного упражнения
   откройте «Дебютные ловушки» с главной. Каталог не является подборкой
   рекомендованных или ранжированных по популярности дебютов.

В среде с разрешёнными npm registry, localhost и Chrome, из accepted checkout:

```bash
cd frontend
npm ci
npm audit --omit=dev
npm audit
npm run typecheck
npm run lint
npm test
npm run build
npm run import:openings -- --check
npm run test:e2e -- --forbid-only --workers=1 --reporter=line,html
cd ..
python3 -B -m unittest discover -s infra -p 'test_*.py' -v
git diff --check
```

Каждую команду выполнять и записывать отдельно: full audit с residual findings может
вернуть nonzero. Не считать последующую успешную команду успехом всего gate.
Chrome установить только если отсутствует и это разрешено на проверяющей машине.

## Конфигурация и env

Runtime Caddy HTTP **8080**; Docker healthcheck использует curl на
`127.0.0.1:8080/healthz`, независимо от опубликованного host port. 200 требует
index.html. Node/npm не копируются в runtime; build и отдельная проверка
`check-runtime-tools.sh` явно завершаются с exit 1 при наличии любого из них.
Отрицательные regression tests: `python3 -B -m unittest discover -s infra -p 'test_*.py' -v`.
Caddy admin/HTTPS отключены; CSP разрешает только same-origin runtime connections.
Inline styles нужны доске. Произвольные LAN-пользователи не аутентифицируются.

Compose: UID 10001, read-only, cap_drop ALL, no-new-privileges, ограниченные tmpfs,
без host mounts, pull_policy never, лимиты и rotation logs. `restart: unless-stopped`
реагирует на падение процесса, но не на unhealthy. Постоянных пользовательских данных нет.

Env создаётся **на сервере вне Git/bundle**: `FRONTEND_IMAGE` — immutable image ID;
`FRONTEND_BIND_IP` — частный IPv4 интерфейса сервера; `FRONTEND_PORT` — свободный
host port (default 8080). Default bind — loopback для безопасного preview;
для LAN его нужно явно заменить адресом интерфейса. Не использовать 0.0.0.0,
публичный IP, host network, UPnP или port forwarding. Docker-published ports могут
обходить UFW: до запуска владелец проверяет ограничения Docker forwarding/DOCKER-USER
для доверенного CIDR и отсутствие WAN forwarding. Команд изменения firewall здесь нет.
HTTP предполагает доверенную домашнюю сеть; TLS в этом ограниченном релизе нет.

## Сборка после разрешения

В clean checkout принятого commit, shell `set -eu`, остановиться при любой ошибке.
Сначала проверить актуальность официальных Node/Caddy tags в Dockerfile/helper;
если они недоступны, не подменять digest или tag вслепую. Архитектуру взять с сервера.

```bash
export RELEASE_COMMIT=$(git rev-parse HEAD)
export TARGET_PLATFORM=linux/amd64 # заменить на подтверждённую архитектуру
node_digest=$(docker buildx imagetools inspect node:22.23.5-bookworm-slim --format '{{printf "%s" .Manifest.Digest}}')
caddy_digest=$(docker buildx imagetools inspect caddy:2.11.9-alpine --format '{{printf "%s" .Manifest.Digest}}')
export NODE_IMAGE="node:22.23.5-bookworm-slim@$node_digest"
export CADDY_IMAGE="caddy:2.11.9-alpine@$caddy_digest"
sh infra/build-image.sh "$RELEASE_COMMIT"
export CANDIDATE_IMAGE=$(docker image inspect --format '{{.Id}}' "chessopening-lab:git-$RELEASE_COMMIT")
docker image inspect "$CANDIDATE_IMAGE"
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  --tmpfs /config:uid=10001,gid=10001 --tmpfs /data:uid=10001,gid=10001 \
  --entrypoint caddy "$CANDIDATE_IMAGE" validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  --entrypoint sh "$CANDIDATE_IMAGE" -ec '
    sh /usr/local/bin/check-runtime-tools
    test "$(id -u)" = 10001
    test -z "$(find /usr/share/caddy -name node_modules -o -name .env -o -name package-lock.json -o -name "*.tsv")"
    test -f /usr/share/caddy/release.json'
```

Base refs записываются в image labels, revision — в label и release.json.
Просмотреть runtime layers и scan CVE отдельно; npm audit не проверяет Alpine/Caddy.
Для browser smoke использовать временный loopback preview на разрешённой машине,
Compose с env и **тем же image ID**. Затем:

```bash
EXPECTED_COMMIT="$RELEASE_COMMIT" SMOKE_BASE_URL=http://127.0.0.1:8080 \
  node frontend/scripts/smoke-production.mjs
```

Smoke требует dev dependencies и Chrome на проверяющей машине, не на runtime
сервере. Проверяет desktop/mobile, CSP/headers, release SHA, health, 404, историю,
каталог, тренировку обоих цветов, отсутствие внешних запросов/JS errors.
В закрытой бете вход в приложение — `/`. Режимы переключаются внутри React,
отдельных URL нет. Caddy возвращает 404 для неизвестных путей и `/sitemap.xml`.
`/robots.txt` запрещает обход, а HTML и заголовок X-Robots-Tag содержат noindex.
Эти указания для роботов не ограничивают доступ и не гарантируют исключения из поиска.
Отдельно проверить restart и recovery с ростом RestartCount при падении Caddy,
не маскируя результат ручным compose up. Сохранить логи/результаты и base refs
в проверенном acceptance-файле вне Git, например `/tmp/VERIFIED.txt`.

## Полный переносимый bundle — P2-B

После успешной проверки образа собрать bundle вне checkout. Указать предыдущий
**проверенный** bundle, а не имя tag из текущего checkout:

```bash
python3 infra/release-bundle.py pack --image "$CANDIDATE_IMAGE" \
  --evidence /tmp/VERIFIED.txt --previous /path/to/previous-verified-bundle \
  --output "/path/to/releases/$RELEASE_COMMIT"
```

Только для первого образа вместо `--previous` разрешён явный `--first-release`;
он не создаёт резервный образ и не доказывает rollback. До rehearsal со вторым
различным проверенным образом rollback gate остаётся открытым.

Bundle содержит image.tar, image-inspect.json, metadata.json (ID/SHA/platform/base
refs), VERIFIED.txt, Compose, Caddyfile, Dockerfile, env **example**, runtime guard,
SHA256SUMS и verifier. В `rollback/` — полный предыдущий набор без рекурсивного
накопления старых образов. TRANSFER.sha256 покрывает весь перенос, включая verifier.
Ни .env.home, ни секреты не копируются. Evidence перед упаковкой просмотреть на секреты.
Проверка checksum доказывает целостность, а не доверие к отправителю; переносить
весь каталог по доверенному каналу, digest TRANSFER.sha256 сверить отдельно.

## Ubuntu: проверка переноса и запуск после разрешения

На сервере достаточно Docker/Compose, Python 3.11+ и coreutils; Node/npm/Git/Chrome
для runtime не нужны. Перенести весь каталог, включая rollback, не один image.tar.
Команды ниже предполагают shell `set -eu` и реальный путь в `release_dir`:

```bash
cd "$release_dir"
sha256sum --check TRANSFER.sha256
python3 release-bundle.py verify .
(cd rollback && sha256sum --check SHA256SUMS) # отсутствует на первом релизе
python3 release-bundle.py verify rollback
# Загрузить оба образа до rollout, пока source host доступен:
docker image load --input image.tar
docker image load --input rollback/image.tar
image_id=$(python3 -c 'import json; print(json.load(open("metadata.json"))["imageId"])')
previous_id=$(python3 -c 'import json; print(json.load(open("rollback/metadata.json"))["imageId"])')
test "$(docker image inspect --format '{{.Id}}' "$image_id")" = "$image_id"
test "$(docker image inspect --format '{{.Id}}' "$previous_id")" = "$previous_id"
docker image inspect --format '{{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}' "$image_id" "$previous_id"
```

Сверить platform/SHA с обоими metadata и сервером. Для первого релиза пропустить
только rollback-команды, зафиксировав отсутствие backup; аварийная процедура — stop.
Локальный env не переносить с Fedora, чтобы не наследовать её IP/port:

```bash
umask 077
test ! -e server.env
cp env.home.example server.env
# Вручную записать проверенные FRONTEND_IMAGE, FRONTEND_BIND_IP и FRONTEND_PORT.
docker compose --env-file server.env -f compose.home.yaml config --quiet
docker compose --env-file server.env -f compose.home.yaml up -d --no-build --wait --wait-timeout 60
docker compose --env-file server.env -f compose.home.yaml ps
```

Проверить `http://<частный-IP>:<порт>/healthz` с сервера и другого устройства LAN;
получить `ok`. На LAN-клиенте проверить /release.json (revision), UI/историю,
варианты, обе стороны тренировки, viewport 375px и Network без внешних requests.
Для автоматического production smoke с проверяющей машины использовать loopback
через заранее разрешённый SSH tunnel; SMOKE_BASE_URL принимает только loopback.
Не устанавливать browser/dev-инструменты в production image.

## Rollback без source host

Владельцу сохранить env вне bundle/Git; новый `rollback.env` создать локально из
`rollback/env.home.example`, указать предыдущий immutable ID и **те же** server LAN
IP/host port. Предыдущий Compose использует прежнюю схему env. Если это старый
bundle с loopback-only Compose, его LAN-доступ отдельно проверяется до rollout.

```bash
cd "$release_dir"
(cd rollback && sha256sum --check SHA256SUMS)
python3 release-bundle.py verify rollback
docker image load --input rollback/image.tar
docker compose --env-file rollback.env -f rollback/compose.home.yaml config --quiet
docker compose --env-file rollback.env -f rollback/compose.home.yaml up -d --no-build --force-recreate --wait --wait-timeout 60
```

После rollback проверить health, предыдущий release SHA и browser smoke через
разрешённый loopback/tunnel. Сохранять полный bundle и оба image до окончания
периода отката; не выполнять image/system prune. При отсутствии проверенного
backup остановить сервис: `docker compose --env-file server.env -f compose.home.yaml stop frontend`.
Нет migrations/volume data. Reload сбрасывает историю; открытым вкладкам после
upgrade/rollback требуется reload. Логи могут содержать IP/URL — просмотреть перед передачей.

## Portable v2 — проверка идентичности образа (по отдельному решению)

Команды v1 `pack` и `verify` сохраняют прежние правила. Для v2 доставить
проверенные `infra/release-bundle.py` и `infra/portable_image.py` вместе,
закрепить их SHA256 отдельно. В комплект v1 второй модуль не входит.
Проверить целостность всего комплекта, evidence и конфигурацию по-прежнему
обязательно. Для candidate и prior отдельно взять SHA256 исходного tar,
полный Git SHA и платформу из доверенного журнала вне пакета. При расхождении
остановиться. Не пересохранять tar, не пересобирать prior.

Пример автономной проверки сохранённого prior (Bash, Python 3.11+).
`PRIOR_COMPOSE` должен указывать на сохранённый прежний файл. Приведённый
хеш получен из Git на указанной ревизии. Перед допуском независимо подтвердить
его по записи рабочего сервера, включая проверку применённых overrides.

```bash
prior=(
  "$PRIOR_TAR"
  --sha256 8b230f06f58623bbfc7971d6da209b8301509c6f355609c6dc0989b6958e9a8c
  --revision 85d5b9083374dcadfbd8344c364b296207d3342e
  --platform linux/amd64
  --prior-config-id sha256:ddc0a58465f52f563e652da46e57fa44e35a7c6a54ed59c747482d48670b5cd0
  --prior-compose "$PRIOR_COMPOSE"
  --prior-compose-sha256 0a2d0143659b2ab14dc19d799d0442adb83829ab26689927ba98de51e9787f39
)
python3 infra/release-bundle.py verify-portable-archive "${prior[@]}"
python3 infra/release-bundle.py verify-portable-archive "$CANDIDATE_TAR" \
  --sha256 "$APPROVED_SHA256" --revision "$APPROVED_REVISION" --platform linux/amd64
```

Профиль принимает простой tar до 2 GiB, до 512 записей, JSON до 2 MiB.
Проверка идёт без распаковки на диск. В OCI layout 1.0.0 допускается ровно
один прямой image manifest. Смешанные индексы, вложенные индексы и attestations
отклоняются. SHA256 index.json считается по исходным байтам. Для manifest,
config и каждого слоя проверяются digest и размер. Суммарно до 1 GiB слоёв
в архиве и до 3 GiB после декодирования raw/gzip с учётом повторов.
Порядок и повторы diffID обязательны. Дополнительные blobs проверяются по
именам и не дают допустимых ID. Docker manifest.json при наличии должен
согласоваться с OCI по config и списку слоёв. Самостоятельно он недостаточен.

Сохранённый prior даёт 14 слоёв, 11 различных. Его index равен
`sha256:8f3ed84504da666bf739ea78f6f8f8974dcc75797a581e8b6d04637546062409`,
manifest равен
`sha256:63e9a10c45c1cb26d3e90979459f68f1766dd6a0758f653da1280d54490858c6`
(Fedora Docker 29), config совпадает с прежним Ubuntu ID выше.
Сохранить JSON проверки с отдельными полями archiveSHA256, index, manifest,
config, layers, diffIDs и rollback. У candidate должен быть другой config.

Только после допуска владельца под блокировкой на изолированном движке
использовать `load-portable` с теми же аргументами вместо
`verify-portable-archive`. Команда меняет локальное хранилище Docker.
Она передаёт в stdin Docker проверенный приватный снимок tar без тегов
(нужно до 2 GiB временного места), требует единственный ответ
`Loaded image ID: sha256:…` и запрашивает inspect по этому ID.
Допускается только точное совпадение .Id с полученным ID и одним из трёх
проверенных digest, при совпадении linux/amd64, revision и всех RootFS.Layers.
Записать engineID отдельно для каждого хоста. При другом формате ответа,
ошибке или таймауте считать состояние неизвестным, остановиться и сверить
его без повторной загрузки.

Для автономной сверки доверенной записи добавить к аргументам архива
в команде `verify-portable-loaded` параметры `--loaded-sha256` (SHA256
переданных байтов), `--loaded-id` (полный ID из журнала загрузки) и
`--inspect` (файл с массивом из одного результата docker image inspect).
Файлы сами по себе не доказывают факт загрузки. Хранить inspect приватно.
Перед переключением и откатом повторно сверить хеш прежнего Compose,
исходный prior tar, config и закреплённый на целевом хосте engineID.
В Compose использовать проверенный локальный engineID. На прежнем Ubuntu
требуется закреплённый прежний ID. Смена ID требует нового допуска.
Правила блокировки, проверки здоровья и единственной попытки отката выше
остаются в силе.
