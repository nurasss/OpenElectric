"""Авторитетная проверка критических ошибок связности (зеркало src/core/checks.ts)."""

from collections import Counter
from typing import Any

from .core import ApiError

LISTS = ("sheets", "devices", "symbols", "wires", "junctions", "ports", "cables", "assignments")
SCHEMA_VERSION = 2


def validate_doc(doc: Any, artifact: str, project: str) -> None:
    def bad(path: str) -> ApiError:
        return ApiError(422, "BAD_FIELD", "fix_document", path=path)

    if not isinstance(doc, dict):
        raise bad("")
    if doc.get("schemaVersion") != SCHEMA_VERSION:
        raise ApiError(422, "SCHEMA_UNSUPPORTED", "update_application")
    if doc.get("artifactId") != artifact or doc.get("projectId") != project:
        raise bad("artifactId")
    if not isinstance(doc.get("name"), str) or not isinstance(doc.get("library"), dict):
        raise bad("name")
    for key in LISTS:
        items = doc.get(key)
        if not isinstance(items, list) or not all(
            isinstance(o, dict) and isinstance(o.get("id"), str) for o in items
        ):
            raise bad(key)
        if len({o["id"] for o in items}) != len(items):
            raise ApiError(422, "DUP_ID", "fix_document", path=key)


def critical(doc: dict[str, Any]) -> list[str]:
    try:
        return _critical(doc)
    except (KeyError, TypeError, AttributeError) as e:
        raise ApiError(422, "BAD_FIELD", "fix_document", path=str(e)[:80]) from None


def _critical(doc: dict[str, Any]) -> list[str]:
    out: list[str] = []
    lib = doc["library"]
    if doc["libraryRev"] != lib["rev"]:
        out.append("LIBRARY_REV")
    defs = {s["id"]: s for s in lib["symbols"]}
    devices = {d["id"]: d for d in doc["devices"]}
    symbols = {s["id"]: s for s in doc["symbols"]}
    ports = {p["id"]: p for p in doc["ports"]}
    wired: set[tuple[str, str]] = set()
    for w in doc["wires"]:
        for e in (w["a"], w["b"]):
            if e["k"] == "port" and e["portId"] not in ports:
                out.append("WIRE_NO_PORT")
            elif e["k"] == "pin":
                s = symbols.get(e["symbolId"])
                pin = s["pins"].get(e["pin"]) if s else None
                known = s and any(p["id"] == e["pin"] for p in defs.get(s["symbolId"], {}).get("pins", []))
                if s and pin and known:
                    wired.add((s["deviceId"], pin))
                else:
                    out.append("PIN_UNRESOLVED")
    for group in (doc["devices"], doc["cables"]):
        tags = Counter(o["tag"].strip().upper() for o in group)
        out += ["DUP_TAG"] * sum(n - 1 for n in tags.values())
    for s in doc["symbols"]:
        d, definition = devices.get(s["deviceId"]), defs.get(s["symbolId"])
        if not d or not definition:
            out.append("SYMBOL_UNRESOLVED")
            continue
        for p in definition["pins"]:
            pin = s["pins"].get(p["id"])
            if not pin:
                out.append("PIN_UNRESOLVED")
            elif p["required"] and (d["id"], pin) not in wired and pin not in d["unusedPins"]:
                out.append("PIN_OPEN")
    for p in doc["ports"]:
        if not p["peerId"]:
            out.append("PORT_UNPAIRED")
        elif ports.get(p["peerId"], {}).get("peerId") != p["id"]:
            out.append("PORT_BROKEN")
    cores = {(c["id"], k["id"]) for c in doc["cables"] for k in c["cores"]}
    seen_core: set[tuple[str, str]] = set()
    seen_pin: set[tuple[str, str]] = set()
    for a in doc["assignments"]:
        core, pin_key = (a["cableId"], a["coreId"]), (a["deviceId"], a["pinId"])
        if core not in cores or a["deviceId"] not in devices:
            out.append("CORE_UNRESOLVED")
        elif core in seen_core:
            out.append("CORE_BUSY")
        elif pin_key in seen_pin:
            out.append("PIN_HAS_CORE")
        seen_core.add(core)
        seen_pin.add(pin_key)
    return out
