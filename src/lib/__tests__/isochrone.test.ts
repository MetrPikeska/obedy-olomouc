import { describe, expect, it } from "vitest";

import { distanceM } from "../../components/sign";
import { approxIsochrone, fromOrs, inOlomouc, pointInGeometry, snapOrigin } from "../isochrone";

const HORNI: [number, number] = [17.2509, 49.5938];

describe("point in polygon", () => {
  const square: GeoJSON.Polygon = {
    type: "Polygon",
    coordinates: [
      [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
      [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]],
    ],
  };
  it("respects the outer ring and holes", () => {
    expect(pointInGeometry([1, 1], square)).toBe(true);
    expect(pointInGeometry([5, 5], square)).toBe(false); // in the hole
    expect(pointInGeometry([11, 5], square)).toBe(false);
  });
  it("handles multipolygons", () => {
    const multi: GeoJSON.MultiPolygon = { type: "MultiPolygon", coordinates: [square.coordinates, [[[20, 20], [21, 20], [21, 21], [20, 20]]]] };
    expect(pointInGeometry([20.8, 20.2], multi)).toBe(true);
  });
});

describe("approximate isochrone", () => {
  it("has the radius of the walking estimate", () => {
    const ring = approxIsochrone(HORNI, 10).coordinates[0];
    for (const p of ring) expect(distanceM(HORNI, p as [number, number])).toBeCloseTo((10 * 75) / 1.3, -1);
  });
  it("contains a place 400 m away for 10 min but not for 5 min", () => {
    const place: [number, number] = [HORNI[0], HORNI[1] + 400 / 111_320];
    expect(pointInGeometry(place, approxIsochrone(HORNI, 10))).toBe(true);
    expect(pointInGeometry(place, approxIsochrone(HORNI, 5))).toBe(false);
  });
});

describe("origin handling", () => {
  it("snaps within ~50 m and keeps Olomouc only", () => {
    const s = snapOrigin(HORNI);
    expect(distanceM(HORNI, s)).toBeLessThan(40);
    expect(snapOrigin([17.25092, 49.59382])).toEqual(s);
    expect(inOlomouc(HORNI)).toBe(true);
    expect(inOlomouc([14.42, 50.08])).toBe(false);
  });
});

describe("fromOrs", () => {
  const poly = approxIsochrone(HORNI, 5);
  it("maps seconds to minutes", () => {
    const fc = fromOrs({ features: [300, 600, 900].map((value) => ({ geometry: poly, properties: { value } })) });
    expect(fc?.features.map((f) => [f.properties.min, f.properties.source])).toEqual([[5, "ors"], [10, "ors"], [15, "ors"]]);
  });
  it("rejects incomplete or foreign responses", () => {
    expect(fromOrs({ error: "Access to this API has been disallowed" })).toBeNull();
    expect(fromOrs({ features: [{ geometry: poly, properties: { value: 300 } }] })).toBeNull();
  });
});
