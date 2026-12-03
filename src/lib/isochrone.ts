/**
 * Walking isochrones ("kam stihnu za pauzu"): shared by the API route and the map.
 * Real ones come from openrouteservice; without it a circle from the walking
 * estimate in sign.tsx (detour 1.3, 75 m per minute) stands in.
 */

export const REACH_MINUTES = [5, 10, 15] as const;
export type Reach = (typeof REACH_MINUTES)[number];

export type IsoSource = "ors" | "approx";
export type IsoProps = { min: Reach; source: IsoSource };
export type IsoGeometry = GeoJSON.Polygon | GeoJSON.MultiPolygon;
export type Isochrones = GeoJSON.FeatureCollection<IsoGeometry, IsoProps>;

/** Straight-line distance in meters (haversine). */
export function distanceM(a: [number, number], b: [number, number]) {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Rough walking estimate: street detour factor 1.3, 75 m per minute. */
export function walkMinutes(a: [number, number], b: [number, number]) {
  return Math.max(1, Math.round((distanceM(a, b) * 1.3) / 75));
}

/** Rough box around Olomouc; the API refuses origins elsewhere. */
export const OLOMOUC_BBOX = { minLon: 17.1, maxLon: 17.4, minLat: 49.5, maxLat: 49.7 };

export function inOlomouc([lon, lat]: [number, number]) {
  const b = OLOMOUC_BBOX;
  return lon >= b.minLon && lon <= b.maxLon && lat >= b.minLat && lat <= b.maxLat;
}

/** Snap to a ~50 m grid so nearby requests share one cached isochrone (0.0007° lon, 0.00045° lat). */
export function snapOrigin([lon, lat]: [number, number]): [number, number] {
  const snap = (v: number, step: number) => Number((Math.round(v / step) * step).toFixed(5));
  return [snap(lon, 0.0007), snap(lat, 0.00045)];
}

/** Circle of the distance one walks in `min` minutes, as a 48-gon. */
export function approxIsochrone([lon, lat]: [number, number], min: Reach, steps = 48): GeoJSON.Polygon {
  const radiusM = (min * 75) / 1.3;
  const dLat = radiusM / 111_320;
  const dLon = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));
  const ring: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const a = (2 * Math.PI * i) / steps;
    ring.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  ring.push(ring[0]);
  return { type: "Polygon", coordinates: [ring] };
}

export function approxIsochrones(origin: [number, number]): Isochrones {
  return {
    type: "FeatureCollection",
    features: REACH_MINUTES.map((min) => ({
      type: "Feature",
      geometry: approxIsochrone(origin, min),
      properties: { min, source: "approx" },
    })),
  };
}

/** Even-odd ray casting on one ring. */
function inRing([x, y]: [number, number], ring: GeoJSON.Position[]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inPolygon(pt: [number, number], rings: GeoJSON.Position[][]) {
  if (!rings.length || !inRing(pt, rings[0])) return false;
  return !rings.slice(1).some((hole) => inRing(pt, hole));
}

export function pointInGeometry(pt: [number, number], g: IsoGeometry) {
  return g.type === "Polygon" ? inPolygon(pt, g.coordinates) : g.coordinates.some((p) => inPolygon(pt, p));
}

/** ORS isochrones response (features with properties.value in seconds) to our shape. */
export function fromOrs(json: unknown): Isochrones | null {
  const fc = json as { features?: { geometry?: IsoGeometry; properties?: { value?: number } }[] };
  if (!Array.isArray(fc?.features)) return null;
  const features = fc.features.flatMap((f) => {
    const min = Math.round((f.properties?.value ?? 0) / 60) as Reach;
    const g = f.geometry;
    if (!REACH_MINUTES.includes(min) || !g || (g.type !== "Polygon" && g.type !== "MultiPolygon")) return [];
    return [{ type: "Feature" as const, geometry: g, properties: { min, source: "ors" as const } }];
  });
  return features.length === REACH_MINUTES.length ? { type: "FeatureCollection", features } : null;
}
