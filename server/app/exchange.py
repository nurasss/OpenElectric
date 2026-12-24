"""Контракт PKG-02: маршруты и проверка пакета на стороне сервера."""

import re
from typing import Any

from .core import ApiError

APP = "OpenElectric"
ENVELOPE_VERSION = 1
ROUTES = {
    ("OpenCad", APP, "FloorUnderlay"): ("X21", "binding"),
    (APP, "OpenCad", "ElectricalOverlay"): ("X22", "projection"),
    (APP, "OpenEstimate", "CircuitBoQ"): ("X23", "release"),
    (APP, "OpenERP", "ElectricalDemand"): ("X24", "request"),
    (APP, "OpenPDF", "WiringBook"): ("X25", "release"),
    ("OpenMath", APP, "DesignValues"): ("X28", "request"),
    ("OpenBuild", APP, "StoreyModel"): ("X48", "binding"),
    (APP, "OpenBuild", "DevicePlacement"): ("X49", "projection"),
}
UNITS = {
    "mm": "length", "cm": "length", "m": "length", "mm2": "area", "A": "current", "mA": "current",
    "V": "voltage", "kV": "voltage", "W": "power", "kW": "power", "Ohm": "resistance",
}  # fmt: skip
NUM, STR, LIST, DICT = (int, float), str, list, dict
REQUIRED: dict[str, dict[str, Any]] = {
    "FloorUnderlay": {"unit": STR, "name": STR, "storey": STR, "layer": STR, "segs": LIST, "walls": LIST,
                      "refPoints": LIST, "transform": DICT},
    "StoreyModel": {"unit": STR, "storey": DICT, "rooms": LIST, "axes": LIST, "walls": LIST},
    "DesignValues": {"values": LIST},
    "ElectricalOverlay": {"unit": STR, "devices": LIST, "routes": LIST},
    "DevicePlacement": {"unit": STR, "devices": LIST},
    "CircuitBoQ": {"lines": LIST},
    "ElectricalDemand": {"lines": LIST},
    "WiringBook": {"sheets": LIST, "crossRefs": LIST},
}  # fmt: skip
ITEMS: dict[tuple[str, str], dict[str, Any]] = {
    ("DesignValues", "values"): {"id": STR, "name": STR, "value": NUM, "unit": STR, "dimension": STR},
    ("CircuitBoQ", "lines"): {"category": STR, "article": STR, "qty": NUM, "unit": STR, "demandKey": STR},
    ("ElectricalDemand", "lines"): {"article": STR, "qty": NUM, "unit": STR, "demandKey": STR},
    ("ElectricalOverlay", "devices"): {"objectId": STR, "tag": STR, "x": NUM, "y": NUM},
    ("DevicePlacement", "devices"): {"objectId": STR, "tag": STR, "x": NUM, "y": NUM, "access": NUM},
    ("WiringBook", "sheets"): {"objectId": STR, "no": NUM},
    ("WiringBook", "crossRefs"): {"fromSheetId": STR, "toSheetId": STR},
}


def bad(path: str) -> ApiError:
    return ApiError(422, "BAD_FIELD", "fix_message", path=path)


def need(obj: Any, spec: dict[str, Any], path: str) -> None:
    if not isinstance(obj, dict):
        raise bad(path)
    for key, kind in spec.items():
        if not isinstance(obj.get(key), kind) or isinstance(obj.get(key), bool):
            raise bad(f"{path}.{key}".strip("."))


def validate(env: dict[str, Any]) -> tuple[str, str]:
    """Возвращает (маршрут, тип). PROFILE_UNKNOWN вызывающий сохраняет для диагностики."""
    need(env, {"schemaVersion": int, "eventId": STR, "operationId": STR, "projectId": STR, "source": DICT,
               "target": STR, "kind": STR, "occurredAt": STR, "payload": DICT}, "")  # fmt: skip
    need(env["source"], {"app": STR, "artifactId": STR, "rev": int}, "source")
    if env["source"]["rev"] < 1:
        raise bad("source.rev")
    if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?Z", env["occurredAt"]):
        raise bad("occurredAt")
    route = ROUTES.get((env["source"]["app"], env["target"], env["kind"]))
    if not route or env["schemaVersion"] != ENVELOPE_VERSION:
        raise ApiError(422, "PROFILE_UNKNOWN", "update_profile")
    payload, kind = env["payload"], env["kind"]
    need(payload, REQUIRED[kind], "payload")
    for (k, key), spec in ITEMS.items():
        if k == kind:
            for i, item in enumerate(payload[key]):
                need(item, spec, f"payload.{key}[{i}]")
    if "unit" in REQUIRED[kind] and UNITS.get(payload["unit"]) != "length":
        raise ApiError(422, "UNIT_MISMATCH", "fix_unit", unit=payload["unit"][:20])
    if kind == "DesignValues":
        for v in payload["values"]:
            if UNITS.get(v["unit"]) != v["dimension"]:
                raise ApiError(422, "UNIT_MISMATCH", "fix_unit", unit=v["unit"][:20])
    if kind == "WiringBook":
        ids = {s["objectId"] for s in payload["sheets"]}
        if any(c["toSheetId"] not in ids or c["fromSheetId"] not in ids for c in payload["crossRefs"]):
            raise ApiError(422, "CROSSREF_BROKEN", "fix_document")
    return route
