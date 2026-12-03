import "server-only";

import { approxIsochrones, fromOrs, REACH_MINUTES, snapOrigin, type Isochrones } from "./isochrone";

/**
 * Walking isochrones for 5, 10 and 15 minutes, shared by /api/isochrone and the MCP server.
 * openrouteservice when ORS_API_KEY is set and answers, otherwise circles from the
 * walking estimate (source "approx"). Only real results are cached.
 */

const ORS_URL = process.env.ORS_URL ?? "https://api.heigit.org/openrouteservice/v2/isochrones/foot-walking";

// per instance; the CDN caches /api/isochrone by the snapped URL in front of this
const cache = new Map<string, Isochrones>();
const CACHE_MAX = 500;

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

/** `allowService: false` skips openrouteservice (caller is over its rate limit). */
export async function getIsochrones(at: [number, number], allowService = true): Promise<Isochrones> {
  const origin = snapOrigin(at);
  const key = origin.join(",");
  const hit = cache.get(key);
  if (hit) return hit;
  const iso = (allowService && (await fromService(origin))) || approxIsochrones(origin);
  if (iso.features[0].properties.source === "ors") {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(key, iso);
  }
  return iso;
}

/** Sliding-window rate limiter per key (IP), per instance. */
export function rateLimiter(max: number, windowMs = 60_000) {
  const hits = new Map<string, number[]>();
  return (key: string) => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) hits.clear();
    return recent.length > max;
  };
}

export function clientIp(headers: Headers) {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
}
