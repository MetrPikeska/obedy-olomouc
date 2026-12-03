import { describe, expect, it } from "vitest";

import { checkOrigin, findLunch, LIMITS, restaurantsToday } from "../agent";
import { approxIsochrones, type Isochrones } from "../isochrone";
import type { RestaurantPin, TodayDish } from "../types";

const HORNI: [number, number] = [17.2509, 49.5938];

const pin = (id: number, slug: string, lon: number, lat: number, has = true): RestaurantPin => ({
  id,
  slug,
  name: slug.toUpperCase(),
  amenity: "restaurant",
  lat,
  lon,
  has_menu_today: has,
  n_reviews: 0,
  avg_rating: null,
  cheapest: has ? 140 : null,
});

const PINS = [
  pin(1, "blizko", 17.2515, 49.594), // ~60 m from the square
  pin(2, "daleko", 17.278, 49.5927), // railway station, ~2 km
  pin(3, "bez-menu", 17.251, 49.5939, false),
];

let nextId = 1;
const dish = (restaurant_id: number, name: string, price: number | null, extra: Partial<TodayDish> = {}): TodayDish => ({
  dish_id: nextId,
  slug: `d-${nextId++}`,
  name,
  category: "main",
  price,
  restaurant_id,
  n_reviews: 0,
  avg_rating: null,
  ...extra,
});

const DISHES = [
  dish(1, "Vepřový řízek, bramborový salát", 159),
  dish(1, "Smažený sýr, hranolky", 149, { avg_rating: 4.5, n_reviews: 2 }),
  dish(1, "Hovězí vývar s nudlemi", 45, { category: "soup" }),
  dish(1, "Malý salát", 49),
  dish(2, "Pečený losos, brambory", 219),
  dish(2, "Čočka na kyselo, vejce", 129, { tags: ["vege"] }),
];

const names = (q: Parameters<typeof findLunch>[2], iso?: Isochrones) =>
  findLunch(DISHES, PINS, q, iso).results.map((r) => r.dish);

describe("findLunch", () => {
  it("skips soups and cheap add-ons unless asked", () => {
    expect(names({})).not.toContain("Hovězí vývar s nudlemi");
    expect(names({})).not.toContain("Malý salát");
    expect(names({ includeSoups: true })).toContain("Hovězí vývar s nudlemi");
    expect(names({ want: ["polevka"] })).toEqual(["Hovězí vývar s nudlemi"]);
  });

  it("filters by price and dish kind", () => {
    expect(names({ maxPrice: 150 })).toEqual(["Smažený sýr, hranolky", "Čočka na kyselo, vejce"]);
    expect(names({ avoid: ["maso", "kure", "ryba"] }).sort()).toEqual(["Smažený sýr, hranolky", "Čočka na kyselo, vejce"].sort());
    expect(names({ want: ["ryba"] })).toEqual(["Pečený losos, brambory"]);
  });

  it("filters by walking time and sorts nearest first", () => {
    const r = findLunch(DISHES, PINS, { at: HORNI, maxWalkMin: 10 });
    expect(r.results.every((x) => x.restaurant_slug === "blizko")).toBe(true);
    expect(r.results[0].walk_min).toBe(1);
    const all = findLunch(DISHES, PINS, { at: HORNI });
    expect(all.results.at(-1)!.restaurant_slug).toBe("daleko");
  });

  it("uses a real isochrone polygon only when it comes from openrouteservice", () => {
    // a fake "ors" isochrone around the station: only the far place is inside
    const ors = approxIsochrones([17.278, 49.5927]);
    ors.features.forEach((f) => (f.properties.source = "ors"));
    expect(new Set(findLunch(DISHES, PINS, { at: HORNI, maxWalkMin: 10 }, ors).results.map((x) => x.restaurant_slug))).toEqual(
      new Set(["daleko"]),
    );
    // approx isochrones are ignored, the straight-line estimate decides
    const approx = approxIsochrones([17.278, 49.5927]);
    expect(findLunch(DISHES, PINS, { at: HORNI, maxWalkMin: 10 }, approx).results[0].restaurant_slug).toBe("blizko");
  });

  it("ranks by rating without a location and caps the result count", () => {
    expect(names({})[0]).toBe("Smažený sýr, hranolky");
    expect(findLunch(DISHES, PINS, { limit: 1 }).results).toHaveLength(1);
    expect(findLunch(DISHES, PINS, { limit: 999 }).results.length).toBeLessThanOrEqual(LIMITS.results);
    expect(findLunch(DISHES, PINS, { limit: 1 }).total).toBe(4);
  });

  it("links each hit to the restaurant page", () => {
    expect(findLunch(DISHES, PINS, {}).results[0].url).toMatch(/\/restaurace\/blizko$/);
  });
});

describe("checkOrigin", () => {
  it("accepts no location or one in Olomouc and refuses the rest", () => {
    expect(checkOrigin()).toBeNull();
    expect(checkOrigin(49.5938, 17.2509)).toBeNull();
    expect(checkOrigin(49.5938)).toMatch(/lat i lon/);
    expect(checkOrigin(50.0755, 14.4378)).toMatch(/mimo Olomouc/);
  });
});

describe("restaurantsToday", () => {
  it("lists only places with a menu, nearest first", () => {
    const list = restaurantsToday(PINS, HORNI);
    expect(list.map((r) => r.slug)).toEqual(["blizko", "daleko"]);
    expect(restaurantsToday(PINS).map((r) => r.slug)).toEqual(["blizko", "daleko"]);
  });
});
