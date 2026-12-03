import "server-only";

import { NextResponse, type NextRequest } from "next/server";

import { inOlomouc } from "@/lib/isochrone";
import { clientIp, getIsochrones, rateLimiter } from "@/lib/isochrone-server";

/**
 * GET /api/isochrone?lon=17.2509&lat=49.5938
 * Walking isochrones for 5, 10 and 15 minutes (see lib/isochrone-server.ts).
 */

const limited = rateLimiter(20);

export async function GET(req: NextRequest) {
  const lon = Number(req.nextUrl.searchParams.get("lon"));
  const lat = Number(req.nextUrl.searchParams.get("lat"));
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || !inOlomouc([lon, lat])) {
    return NextResponse.json({ error: "Poloha mimo Olomouc" }, { status: 400 });
  }
  const iso = await getIsochrones([lon, lat], !limited(clientIp(req.headers)));
  const real = iso.features[0].properties.source === "ors";
  return NextResponse.json(iso, {
    headers: {
      // streets do not move: cache real isochrones a week, the fallback briefly
      "Cache-Control": real ? "public, s-maxage=604800, max-age=86400" : "public, max-age=300",
    },
  });
}
