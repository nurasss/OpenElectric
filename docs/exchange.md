# Контракт обмена

Пакет PKG-02, `schemaVersion: 1`. Примеры каждого маршрута лежат в `fixtures/exchange`, их читают и ядро, и сервер. Смежные приложения в разработке, поэтому это контрольные файлы, а не результат реальной передачи.

```json
{ "schemaVersion": 1, "eventId": "…", "operationId": "…", "projectId": "…",
  "source": { "app": "OpenCad", "artifactId": "…", "rev": 1 },
  "target": "OpenElectric", "kind": "FloorUnderlay", "occurredAt": "2026-12-24T00:00:00Z", "payload": {} }
```

| ID | Маршрут | kind | Тип | payload |
| --- | --- | --- | --- | --- |
| X21 | OpenCad → OpenElectric | FloorUnderlay | Привязка | `unit, name, storey, layer, segs[], walls[], refPoints[], transform{scale, rotDeg, dx, dy, elevation}` |
| X22 | OpenElectric → OpenCad | ElectricalOverlay | Проекция | `unit, readOnly, devices[{objectId, tag, x, y, z}], routes[{objectId, tag, points}]` |
| X23 | OpenElectric → OpenEstimate | CircuitBoQ | Выпуск | `lines[{category, article, name, qty, unit, demandKey, objectIds}]` |
| X24 | OpenElectric → OpenERP | ElectricalDemand | Заявка | `lines[{article, name, qty, unit, demandKey}]` |
| X25 | OpenElectric → OpenPDF | WiringBook | Выпуск | `sheets[], crossRefs[{objectId, fromSheetId, toSheetId}], cableJournal[]` |
| X28 | OpenMath → OpenElectric | DesignValues | Заявка | `values[{id, name, value, unit, dimension}]` |
| X48 | OpenBuild → OpenElectric | StoreyModel | Привязка | `unit, storey{id, name, elevation}, rooms[], axes[], walls[]` |
| X49 | OpenElectric → OpenBuild | DevicePlacement | Проекция | `unit, readOnly, devices[{objectId, tag, x, y, z, access}]` |

Отрезок: `{x1, y1, x2, y2, layer}`. Единицы длины: `mm`, `cm`, `m`. Величины X28: `A, mA, V, kV, W, kW, Ohm, mm, cm, m, mm2`; размерность должна соответствовать единице.

- `demandKey` = проект/документ/артикул. Он одинаков в X23 и X24, поэтому потребность, пришедшая и через смету, и напрямую, учитывается один раз.
- X23, X24 и X25 строятся только из опубликованной ревизии, X22 и X49 — из любой сохранённой.
- Пакет с неизвестными `kind` или `schemaVersion` сохраняется для диагностики и не применяется.

## Команды

| Команда | Ответ |
| --- | --- |
| `POST /v1/artifacts/{id}/revisions` с `If-Match` и `Idempotency-Key`, тело `{projectId, snapshot}` | 201, `rev`. `snapshot` — текст JSON документа, `If-Match: "0"` создаёт документ |
| `GET /v1/operations/{id}` | состояние и результат операции или задания |
| `POST /v1/transfers`, затем `POST /v1/transfers/{id}/accept` с `decision: accept, postpone, pin` | 201 предложение, затем результат со ссылкой |
| `POST /v1/artifacts/{id}/state` | `submit, approve, reject, publish, withdraw, archive` |

Отказ: `application/problem+json` с `code`, `traceId`, `action`.

| HTTP | code |
| --- | --- |
| 403 | `FORBIDDEN`, `EXPORT_FORBIDDEN` |
| 404 | `NOT_FOUND` (в том числе чужой проект), `SOURCE_UNAVAILABLE` |
| 409 | `OP_MISMATCH`, `OP_UNVERIFIED`, `LATE_REVISION`, `BAD_STATE`, `CRITICAL_ERRORS`, `NOT_RELEASED` |
| 412 | `BASE_CHANGED` |
| 422 | `BAD_FIELD`, `UNIT_MISMATCH`, `PROFILE_UNKNOWN`, `SCHEMA_UNSUPPORTED`, `CROSSREF_BROKEN` |
| 429 | `RATE_LIMIT` |
