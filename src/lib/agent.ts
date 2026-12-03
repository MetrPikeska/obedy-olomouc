/**
 * Queries behind the MCP server (/mcp) for AI agents: pure functions over the
 * data the web uses, so they can be tested without a database.
 */

import { SITE_URL } from "./config";
import { inOlomouc, pointInGeometry, REACH_MINUTES, walkMinutes, type Isochrones } from "./isochrone";
import { classify, KINDS, MIN_MAIN_PRICE, type Kind } from "./taste";
import type { RestaurantPin, TodayDish } from "./types";

export const LIMITS = { results: 50, defaultResults: 20, walkMax: 60, priceMax: 2000, reviews: 5 };

export const KIND_IDS = KINDS.map((k) => k.id) as [Kind, ...Kind[]];

export type LunchQuery = {
  /** [lon, lat] */
  at?: [number, number];
  maxWalkMin?: number;
  maxPrice?: number;
  want?: Kind[];
  avoid?: Kind[];
  includeSoups?: boolean;
  limit?: number;
};

export type LunchHit = {
  restaurant: string;
  restaurant_slug: string;
  url: string;
  dish: string;
  category: TodayDish["category"];
  price_czk: number | null;
  kinds: Kind[];
  rating: number | null;
  n_reviews: number;
  walk_min: number | null;
  source: string;
};

export function restaurantUrl(slug: string) {
  return `${SITE_URL}/restaurace/${slug}`;
}

/** Error text for an origin the server refuses, null when it is fine. */
export function checkOrigin(lat?: number, lon?: number): string | null {
  if (lat === undefined && lon === undefined) return null;
  if (lat === undefined || lon === undefined) return "Zadej obě souřadnice, lat i lon. / Give both lat and lon.";
  if (!inOlomouc([lon, lat]))
    return "Poloha je mimo Olomouc, služba zná jen olomoucké podniky. / Location is outside Olomouc.";
  return null;
}

/**
 * Today's dishes filtered by walking time, price and dish kind.
 * Walking: a real openrouteservice isochrone when one exists for exactly 5/10/15 min,
 * otherwise the straight-line estimate (detour 1.3, 75 m per minute).
 */
export function findLunch(
  dishes: TodayDish[],
  pins: RestaurantPin[],
  q: LunchQuery,
  iso?: Isochrones | null,
): { total: number; results: LunchHit[] } {
  const byId = new Map(pins.map((p) => [p.id, p]));
  const want = new Set(q.want ?? []);
  const avoid = new Set(q.avoid ?? []);
  const soups = q.includeSoups || want.has("polevka");
  const limit = Math.min(Math.max(1, q.limit ?? LIMITS.defaultResults), LIMITS.results);

  const reach =
    q.at && q.maxWalkMin && iso?.features[0]?.properties.source === "ors"
      ? iso.features.find((f) => f.properties.min === q.maxWalkMin && REACH_MINUTES.includes(f.properties.min))
      : undefined;

  const hits: LunchHit[] = [];
  for (const d of dishes) {
    const r = byId.get(d.restaurant_id);
    if (!r) continue;
    if (d.category === "soup" && !soups) continue;
    if (d.category === "main" && d.price !== null && d.price < MIN_MAIN_PRICE) continue;
    if (q.maxPrice !== undefined && (d.price === null || d.price > q.maxPrice)) continue;

    const kinds = [...classify(d.name, d.category, d.tags)];
    if (want.size && !kinds.some((k) => want.has(k))) continue;
    if (kinds.some((k) => avoid.has(k))) continue;

    const at: [number, number] = [r.lon, r.lat];
    const walk = q.at ? walkMinutes(q.at, at) : null;
    if (q.maxWalkMin !== undefined && q.at) {
      if (reach ? !pointInGeometry(at, reach.geometry) : walk! > q.maxWalkMin) continue;
    }

    hits.push({
      restaurant: r.name,
      restaurant_slug: r.slug,
      url: restaurantUrl(r.slug),
      dish: d.name,
      category: d.category,
      price_czk: d.price,
      kinds,
      rating: d.avg_rating,
      n_reviews: d.n_reviews,
      walk_min: walk,
      source: d.source ?? "menicka",
    });
  }

  const byRating = (a: LunchHit, b: LunchHit) => (b.rating ?? 0) - (a.rating ?? 0);
  const byPrice = (a: LunchHit, b: LunchHit) => (a.price_czk ?? 1e9) - (b.price_czk ?? 1e9);
  hits.sort((a, b) =>
    q.at ? a.walk_min! - b.walk_min! || byRating(a, b) || byPrice(a, b) : byRating(a, b) || byPrice(a, b),
  );
  return { total: hits.length, results: hits.slice(0, limit) };
}

export type RestaurantToday = {
  name: string;
  slug: string;
  url: string;
  type: string;
  cheapest_main_czk: number | null;
  rating: number | null;
  n_reviews: number;
  lat: number;
  lon: number;
  walk_min: number | null;
};

/** Places with a menu today, nearest first when `at` is given, else by name. */
export function restaurantsToday(pins: RestaurantPin[], at?: [number, number]): RestaurantToday[] {
  const out = pins
    .filter((p) => p.has_menu_today)
    .map((p) => ({
      name: p.name,
      slug: p.slug,
      url: restaurantUrl(p.slug),
      type: p.amenity,
      cheapest_main_czk: p.cheapest,
      rating: p.avg_rating,
      n_reviews: p.n_reviews,
      lat: p.lat,
      lon: p.lon,
      walk_min: at ? walkMinutes(at, [p.lon, p.lat]) : null,
    }));
  return at
    ? out.sort((a, b) => a.walk_min! - b.walk_min!)
    : out.sort((a, b) => a.name.localeCompare(b.name, "cs"));
}
