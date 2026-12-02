import { describe, expect, it } from "vitest";

import { classify } from "../taste";

const kinds = (name: string, category = "main") => [...classify(name, category)].sort();

describe("classify", () => {
  it("recognises meat, chicken and fish", () => {
    expect(kinds("Vepřový řízek, bramborový salát")).toContain("maso");
    expect(kinds("Kuřecí prsa na grilu")).toContain("kure");
    expect(kinds("Pečený losos, šťouchané brambory")).toContain("ryba");
  });

  it("marks a main as meatless only on positive evidence", () => {
    expect(kinds("Smažený sýr, hranolky, tatarská omáčka")).toEqual(["vege"]);
    expect(kinds("Čočka na kyselo, vejce, okurka")).toEqual(["vege"]);
    expect(kinds("Plněné papriky, knedlík")).toEqual([]);
  });

  it("does not match short keywords inside longer words", () => {
    expect(kinds("Další dobrota šéfa")).not.toContain("asie");
    expect(kinds("Padesátka speciál")).not.toContain("asie");
    expect(kinds("Pad thai s krevetami")).toEqual(expect.arrayContaining(["asie", "ryba"]));
    expect(kinds("Dal z červené čočky")).toEqual(expect.arrayContaining(["asie", "vege"]));
  });

  it("keeps soups and skips drinks", () => {
    expect(kinds("Hovězí vývar s nudlemi", "soup")).toEqual(expect.arrayContaining(["polevka", "maso"]));
    expect(kinds("Káva a zákusek")).toEqual([]);
  });
});
