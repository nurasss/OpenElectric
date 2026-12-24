# OpenElectric

Электрические схемы и кабельные журналы: многолистовая схема, проверка связности, ведомость по физическим устройствам, кабельный журнал с резервом жил, привязка к плану этажа. Интерфейс на русском, казахском и английском.

Работа на компьютере не требует регистрации и сервера. Сервер нужен для общих ревизий, ролей и обмена.

## Запуск

Нужен Podman. Команда собирает образы и поднимает веб-клиент, API, фоновый процесс, PostgreSQL и резервное копирование:

```bash
deploy/oel up
```

Откройте http://localhost:8180. В меню «Проекты» есть «Контрольный пример» — схема реле K17 из ТЗ.

Учётная запись для сервера (пароль от 12 символов вводится с клавиатуры):

```bash
deploy/oel user engineer --org nuras --admin
```

Домен, TLS, копии и восстановление описаны в [docs/operations.md](docs/operations.md).

## Desktop

```bash
npm ci && npm run build && scripts/build-desktop.sh
```

Пакеты `.deb` и `.AppImage` появятся в `dist-desktop/`. Windows и macOS собирает `.github/workflows/release.yml`.

## Разработка

Node.js 26, Podman.

| Команда | Что делает |
| --- | --- |
| `npm run dev` | интерфейс на http://localhost:5180 |
| `npm test` | модульные тесты и эталоны |
| `npm run e2e` | сценарии в Chrome и Firefox (после `npm run build`) |
| `scripts/test-server.sh` | сервер на одноразовом PostgreSQL |
| `node scripts/perf.mjs` | замеры PERF-01…03 (нужен `npx vite preview`) |
| `npm run fixtures` | пересобрать контрольные файлы |

## Устройство

| Путь | Содержание |
| --- | --- |
| `src/core` | модель, граф цепей, команды, проверки, ведомости, обмен, пакет, DXF, PDF. Не зависит от интерфейса |
| `src/platform` | SQLite (OPFS в браузере, rusqlite в Desktop), очередь отправки, клиент API |
| `src/ui` | React-интерфейс и переводы |
| `src-tauri` | оболочка Desktop: транзакции, атомарная запись, системное хранилище секретов |
| `server` | FastAPI, PostgreSQL с изоляцией организаций (RLS), хранилище версий, фоновые задания |
| `fixtures` | контрольные файлы, общие для ядра и сервера |

Документы: [решения владельца](docs/decisions.md), [контракт обмена](docs/exchange.md), [эксплуатация](docs/operations.md), [протокол QA](docs/qa/OpenElectric-TZ-QA.csv).

## Лицензия

[MIT](LICENSE). Шрифт Noto Sans в `public/fonts` распространяется по [SIL Open Font License 1.1](public/fonts/OFL.txt).
