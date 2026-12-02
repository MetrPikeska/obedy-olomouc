import "server-only";

import { NextResponse, type NextRequest } from "next/server";

import {
  approxIsochrones,
  fromOrs,
  inOlomouc,
  REACH_MINUTES,
  snapOrigin,
  type Isochrones,
} from "@/lib/isochrone";

/**
 * GET /api/isochrone?lon=17.2509&lat=49.5938
 * Walking isochrones for 5, 10 and 15 minutes. openrouteservice when ORS_API_KEY
 * is set and answers, otherwise circles from the walking estimate (source "approx").
 */

const ORS_URL = process.env.ORS_URL ?? "https://api.heigit.org/openrouteservice/v2/isochrones/foot-walking";

// per instance; the CDN caches by the snapped URL in front of this
const cache = new Map<string, Isochrones>();
const CACHE_MAX = 500;
const hits = new Map<string, number[]>();
const RATE = { max: 20, windowMs: 60_000 };

function limited(ip: string) {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < RATE.windowMs);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > RATE.max;
}

async function fromService(origin: [number, number]): Promise<Isochrones | null> {
  const key = process.env.ORS_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch(ORS_URL, {
      method: "POST",
      headers: { Authorization: key, "Content-Type": "application/json", Accept: "application/geo+json" },
      body: JSON.stringify({ locations: [origin], range: REACH_MINUTES.map((m) => m * 60), smoothing: 5 }),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      console.warn(`isochrone: openrouteservice HTTP ${res.status}`);
      return null;
    }
    return fromOrs(await res.json());
  } catch (e) {
    console.warn("isochrone: openrouteservice failed", e);
    return null;
  }
}

export async function GET(req: NextRequest) {
  const lon = Number(req.nextUrl.searchParams.get("lon"));
  const lat = Number(req.nextUrl.searchParams.get("lat"));
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || !inOlomouc([lon, lat])) {
    return NextResponse.json({ error: "Poloha mimo Olomouc" }, { status: 400 });
  }
  const origin = snapOrigin([lon, lat]);
  const key = origin.join(",");

  let iso = cache.get(key);
  if (!iso) {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    iso = (!limited(ip) && (await fromService(origin))) || approxIsochrones(origin);
    if (iso.features[0].properties.source === "ors") {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
      cache.set(key, iso);
    }
  }
  const real = iso.features[0].properties.source === "ors";
  return NextResponse.json(iso, {
    headers: {
      // streets do not move: cache real isochrones a week, the fallback briefly
      "Cache-Control": real ? "public, s-maxage=604800, max-age=86400" : "public, max-age=300",
    },
  });
}
