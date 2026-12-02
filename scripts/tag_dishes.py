"""Tag today's dishes with Gemini (maso, kure, ryba, vege, ...) for the taste quiz.

Only dishes without tags are sent, 80 names per request. The same tag ids as
src/lib/ocr.ts DISH_TAGS; the database check constraint rejects anything else.

Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GEMINI_API_KEY (.env.local or environment)

Usage:
  .venv/bin/python scripts/tag_dishes.py                     # today's untagged dishes in Supabase
  .venv/bin/python scripts/tag_dishes.py --dry-run data/menus/2026-11-09.json   # print tags, no database
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time

import requests

from push_supabase import load_env, rpc

TAGS = ["maso", "kure", "ryba", "vege", "testoviny", "asie", "burger", "sladke"]
MODELS = os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite,gemini-3.5-flash").split(",")
BATCH = 80

PROMPT = """Přiřaď každému jídlu z poledního menu české restaurace štítky podle hlavní suroviny:
maso (vepřové, hovězí, zvěřina, uzeniny), kure (drůbež), ryba (ryby a mořské plody), vege (bez masa a ryb),
testoviny (těstoviny, pizza, rizoto, gnocchi), asie, burger (burgery, wrapy, kebab), sladke (sladká jídla a dezerty).
Jídlo může mít víc štítků. Polévka dostane štítek podle vložky nebo základu. Nápoje a akce dostanou prázdné pole.
Vrať pro každé id jeden záznam.

"""

SCHEMA = {
    "type": "ARRAY",
    "items": {
        "type": "OBJECT",
        "properties": {
            "id": {"type": "INTEGER"},
            "tags": {"type": "ARRAY", "items": {"type": "STRING", "enum": TAGS}},
        },
        "required": ["id", "tags"],
    },
}


def gemini(dishes: list[dict]) -> list[dict]:
    key = os.environ["GEMINI_API_KEY"]
    lines = "\n".join(f'{d["id"]}: {d["name"]}' + (" (polévka)" if d.get("category") == "soup" else "") for d in dishes)
    body = {
        "contents": [{"role": "user", "parts": [{"text": PROMPT + lines}]}],
        "generationConfig": {"temperature": 0, "responseMimeType": "application/json", "responseSchema": SCHEMA},
    }
    for attempt in range(3):
        for model in MODELS:
            r = requests.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                headers={"x-goog-api-key": key},
                json=body,
                timeout=120,
            )
            if r.ok:
                parts = r.json()["candidates"][0]["content"]["parts"]
                out = json.loads("".join(p.get("text", "") for p in parts if not p.get("thought")))
                ids = {d["id"] for d in dishes}
                return [
                    {"id": int(x["id"]), "tags": sorted({t for t in x.get("tags", []) if t in TAGS})}
                    for x in out
                    if int(x.get("id", -1)) in ids
                ]
            if r.status_code not in (404, 429, 503):
                sys.exit(f"gemini {model}: HTTP {r.status_code} {r.text[:300]}")
        time.sleep(10 * (attempt + 1))
    sys.exit("gemini: all models overloaded")


def untagged_today() -> list[dict]:
    url = os.environ.get("SUPABASE_URL") or os.environ["NEXT_PUBLIC_SUPABASE_URL"]
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    headers = {"apikey": key} if key.startswith("sb_") else {"apikey": key, "Authorization": f"Bearer {key}"}
    r = requests.get(
        f"{url}/rest/v1/today_menu_items",
        params={"select": "dish_id,name,category", "tags": "is.null"},
        headers=headers,
        timeout=60,
    )
    r.raise_for_status()
    seen: dict[int, dict] = {}
    for row in r.json():
        seen.setdefault(row["dish_id"], {"id": row["dish_id"], "name": row["name"], "category": row["category"]})
    return list(seen.values())


def from_file(path: str) -> list[dict]:
    out, i = [], 0
    for place in json.load(open(path)):
        for s in place.get("soups", []):
            i += 1
            out.append({"id": i, "name": s, "category": "soup"})
        for m in place.get("mains", []):
            i += 1
            out.append({"id": i, "name": m["name"], "category": "main"})
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", metavar="MENU_JSON", help="tag dishes from a scraped file and print, no database")
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()
    load_env()

    dishes = from_file(args.dry_run) if args.dry_run else untagged_today()
    if args.limit:
        dishes = dishes[: args.limit]
    print(f"{len(dishes)} dishes to tag")
    tagged: list[dict] = []
    for i in range(0, len(dishes), BATCH):
        tagged += gemini(dishes[i : i + BATCH])

    if args.dry_run:
        names = {d["id"]: d["name"] for d in dishes}
        for t in tagged:
            print(f'{",".join(t["tags"]) or "-":20} {names[t["id"]]}')
        return
    # empty list = "looked at, nothing fits" (drinks); keeps them out of the next run
    print("tagged dishes:", rpc("set_dish_tags", {"p": tagged}))


if __name__ == "__main__":
    main()
