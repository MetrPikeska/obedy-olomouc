/**
 * Menu board OCR: the JSON contract between Gemini, the API route, the
 * confirmation form and the confirm_menu_submission RPC (same limits there).
 */

import type { Kind } from "./taste";

/** Dish tags Gemini may assign; the same ids as the taste quiz kinds. */
export const DISH_TAGS = ["maso", "kure", "ryba", "vege", "testoviny", "asie", "burger", "sladke"] as const satisfies readonly Kind[];
export type DishTag = (typeof DISH_TAGS)[number];

export type OcrCategory = "soup" | "main" | "dessert";
export type OcrDish = { name: string; price: number | null; category: OcrCategory; tags: DishTag[] };
export type OcrResult = { is_menu: boolean; date: string | null; dishes: OcrDish[] };

export const LIMITS = { dishes: 30, nameMin: 3, nameMax: 200, priceMax: 2000 };

/** Response schema for Gemini structured output (OpenAPI subset). */
export const GEMINI_SCHEMA = {
  type: "OBJECT",
  properties: {
    is_menu: { type: "BOOLEAN", description: "true if the photo shows a lunch or daily menu" },
    date: { type: "STRING", nullable: true, description: "date written on the menu as YYYY-MM-DD, null if none" },
    dishes: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING", description: "dish name exactly as written, Czech, without price, weight or allergens" },
          price: { type: "INTEGER", nullable: true, description: "price in CZK, null if not readable" },
          category: { type: "STRING", enum: ["soup", "main", "dessert"] },
          tags: { type: "ARRAY", items: { type: "STRING", enum: [...DISH_TAGS] } },
        },
        required: ["name", "price", "category", "tags"],
      },
    },
  },
  required: ["is_menu", "date", "dishes"],
};

export const OCR_PROMPT = `Na fotce je tabule nebo lístek s poledním menu české restaurace.
Přepiš každé jídlo jako jednu položku: název přesně jak je napsaný (oprav jen zjevné překlepy z rukopisu),
cenu v Kč jako celé číslo, kategorii (soup = polévka, main = hlavní jídlo, dessert = dezert).
Vynech nápoje, přílohy prodávané zvlášť, gramáže, alergeny a čísla jídel. Nevymýšlej jídla, která na fotce nejsou.
Štítky: maso (vepřové, hovězí, zvěřina, uzeniny), kure (drůbež), ryba (ryby a mořské plody),
vege (bez masa a ryb), testoviny (těstoviny, pizza, rizoto, gnocchi), asie, burger (burgery, wrapy, kebab),
sladke (sladká hlavní jídla a dezerty). Jídlo může mít více štítků. Když fotka menu neukazuje, vrať is_menu false.`;

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Validate and normalise one dish; null when it cannot be stored. */
export function cleanDish(x: unknown): OcrDish | null {
  const d = x as Partial<Record<keyof OcrDish, unknown>>;
  if (!d || typeof d.name !== "string") return null;
  const name = clean(d.name).slice(0, LIMITS.nameMax);
  if (name.length < LIMITS.nameMin) return null;
  const p = typeof d.price === "number" ? Math.round(d.price) : typeof d.price === "string" ? parseInt(d.price, 10) : NaN;
  const price = Number.isFinite(p) && p > 0 && p <= LIMITS.priceMax ? p : null;
  const category: OcrCategory = d.category === "soup" || d.category === "dessert" ? d.category : "main";
  const tags = Array.isArray(d.tags) ? [...new Set(d.tags.filter((t): t is DishTag => DISH_TAGS.includes(t as DishTag)))] : [];
  return { name, price, category, tags };
}

/** Parse Gemini's JSON text into a safe result (dedupes names, caps the count). */
export function parseOcr(text: string): OcrResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { is_menu: false, date: null, dishes: [] };
  }
  const r = raw as { is_menu?: unknown; date?: unknown; dishes?: unknown };
  const seen = new Set<string>();
  const dishes = (Array.isArray(r?.dishes) ? r.dishes : [])
    .map(cleanDish)
    .filter((d): d is OcrDish => {
      if (!d) return false;
      const k = d.name.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, LIMITS.dishes);
  const date = typeof r?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null;
  return { is_menu: r?.is_menu === true && dishes.length > 0, date, dishes };
}
