import { describe, expect, it } from "vitest";

import { parseOcr } from "../ocr";

describe("parseOcr", () => {
  it("keeps valid dishes and normalises fields", () => {
    const r = parseOcr(
      JSON.stringify({
        is_menu: true,
        date: "2026-12-02",
        dishes: [
          { name: "  Svíčková   na smetaně ", price: 169, category: "main", tags: ["maso", "maso", "hack"] },
          { name: "Kulajda", price: "49", category: "soup", tags: ["vege"] },
          { name: "Drahota", price: 99999, category: "weird", tags: "maso" },
        ],
      }),
    );
    expect(r.is_menu).toBe(true);
    expect(r.date).toBe("2026-12-02");
    expect(r.dishes).toEqual([
      { name: "Svíčková na smetaně", price: 169, category: "main", tags: ["maso"] },
      { name: "Kulajda", price: 49, category: "soup", tags: ["vege"] },
      { name: "Drahota", price: null, category: "main", tags: [] },
    ]);
  });

  it("drops short and duplicate names and caps the count", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ name: `Jídlo číslo ${i}`, price: 100, category: "main", tags: [] }));
    const r = parseOcr(JSON.stringify({ is_menu: true, date: "2.12.", dishes: [{ name: "ab" }, ...many, many[0]] }));
    expect(r.dishes).toHaveLength(30);
    expect(r.date).toBeNull();
  });

  it("treats garbage and empty menus as no menu", () => {
    expect(parseOcr("not json").is_menu).toBe(false);
    expect(parseOcr(JSON.stringify({ is_menu: true, dishes: [] })).is_menu).toBe(false);
    expect(parseOcr(JSON.stringify({ is_menu: false, dishes: [{ name: "Řízek", price: 1 }] })).is_menu).toBe(false);
  });
});
