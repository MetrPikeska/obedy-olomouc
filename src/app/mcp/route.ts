import "server-only";

import { createMcpHandler } from "mcp-handler";
import { z } from "zod";

import { checkOrigin, findLunch, KIND_IDS, LIMITS, restaurantsToday, restaurantUrl } from "@/lib/agent";
import { pragueToday } from "@/lib/config";
import {
  getPins,
  getRestaurant,
  getRestaurantReviews,
  getRestaurantScore,
  getTodayDishes,
  getTodayMenu,
} from "@/lib/data";
import { clientIp, getIsochrones, rateLimiter } from "@/lib/isochrone-server";

/**
 * MCP server for AI agents: https://obedy-olomouc.vercel.app/mcp (Streamable HTTP, stateless).
 * Public and read-only: the same data the web shows, no reviews written through it.
 */

const KINDS_HELP =
  "maso (meat), kure (chicken), ryba (fish), vege (meatless), testoviny (pasta, pizza), asie (Asian, curry), burger (burger, wrap), sladke (sweet), polevka (soup)";

const coords = {
  lat: z.number().min(-90).max(90).optional().describe("Zeměpisná šířka výchozího místa / latitude, e.g. 49.5938"),
  lon: z.number().min(-180).max(180).optional().describe("Zeměpisná délka / longitude, e.g. 17.2509"),
};

const INSTRUCTIONS = `Obědy Olomouc: dnešní polední menu restaurací v Olomouci (Česko) a hodnocení jídel od lidí.
Daily lunch menus of restaurants in Olomouc, Czech Republic, with ratings from diners.
- Menu data come from menicka.cz and from photos of menu boards; only today's menus (Europe/Prague) are available, none on most weekends.
- Prices are in CZK. Walking times are estimates.
- Horní náměstí (main square) is lat 49.5938, lon 17.2509; the main railway station (hlavní nádraží) is lat 49.5927, lon 17.2780.
- Link the user to the restaurant URL for details and to rate a dish.`;

function json(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data) }] };
}

function fail(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      "find_lunch",
      {
        title: "Najdi oběd / Find lunch",
        description: `Najde jídla z dnešních poledních menu v Olomouci podle docházky, ceny a druhu jídla. Search today's lunch dishes in Olomouc by walking time, price and dish kind. Dish kinds: ${KINDS_HELP}. Without lat/lon it searches the whole city. Results are sorted by walking time (when a location is given), then by rating.`,
        inputSchema: z.object({
          ...coords,
          max_walk_min: z
            .number()
            .int()
            .min(1)
            .max(LIMITS.walkMax)
            .optional()
            .describe("Max minut chůze od lat/lon / max walking minutes; 5, 10 or 15 use real street isochrones when available"),
          max_price: z.number().int().min(1).max(LIMITS.priceMax).optional().describe("Max cena v Kč / max price in CZK"),
          want: z.array(z.enum(KIND_IDS)).optional().describe("Chci aspoň jeden z druhů / dish must match one of these kinds"),
          avoid: z.array(z.enum(KIND_IDS)).optional().describe("Vynech druhy / exclude dishes of these kinds, e.g. ['maso','kure'] for no meat"),
          include_soups: z.boolean().optional().describe("Zahrnout polévky / include soups (default false)"),
          limit: z.number().int().min(1).max(LIMITS.results).optional().describe(`Počet výsledků / max results (default ${LIMITS.defaultResults})`),
        }),
      },
      async (a) => {
        const bad = checkOrigin(a.lat, a.lon);
        if (bad) return fail(bad);
        const at = a.lat !== undefined && a.lon !== undefined ? ([a.lon, a.lat] as [number, number]) : undefined;
        const useIso = at && a.max_walk_min && [5, 10, 15].includes(a.max_walk_min);
        const [dishes, pins, iso] = await Promise.all([
          getTodayDishes(),
          getPins(),
          useIso ? getIsochrones(at) : Promise.resolve(null),
        ]);
        const { total, results } = findLunch(
          dishes,
          pins,
          {
            at,
            maxWalkMin: a.max_walk_min,
            maxPrice: a.max_price,
            want: a.want,
            avoid: a.avoid,
            includeSoups: a.include_soups,
            limit: a.limit,
          },
          iso,
        );
        return json({
          menu_date: pragueToday(),
          walking: iso?.features[0].properties.source === "ors" ? "street isochrone (openrouteservice)" : "straight-line estimate",
          dishes_today: dishes.length,
          total_matches: total,
          note: dishes.length ? undefined : "Dnes zatím žádná menu (víkend nebo před 10:15). / No menus loaded for today yet.",
          results,
        });
      },
    );

    server.registerTool(
      "list_restaurants_today",
      {
        title: "Podniky s dnešním menu / Restaurants with a menu today",
        description:
          "Seznam olomouckých podniků, které mají dnes polední menu, s nejlevnějším hlavním jídlem a hodnocením. Lists Olomouc places with a lunch menu today, cheapest main in CZK and rating; nearest first when lat/lon is given.",
        inputSchema: z.object({ ...coords }),
      },
      async (a) => {
        const bad = checkOrigin(a.lat, a.lon);
        if (bad) return fail(bad);
        const at = a.lat !== undefined && a.lon !== undefined ? ([a.lon, a.lat] as [number, number]) : undefined;
        const list = restaurantsToday(await getPins(), at);
        return json({ menu_date: pragueToday(), count: list.length, restaurants: list.slice(0, LIMITS.results) });
      },
    );

    server.registerTool(
      "get_restaurant",
      {
        title: "Detail podniku / Restaurant detail",
        description:
          "Detail podniku: adresa, otevírací doba, celé dnešní menu s cenami a hodnocením jídel, poslední recenze. Restaurant detail with today's full menu, ratings and latest reviews. Use the slug from find_lunch or list_restaurants_today.",
        inputSchema: z.object({
          slug: z.string().min(1).max(120).regex(/^[a-z0-9-]+$/).describe("restaurant_slug, e.g. 'potrefena-husa-olomouc'"),
        }),
      },
      async ({ slug }) => {
        const r = await getRestaurant(slug);
        if (!r) return fail(`Podnik '${slug}' neexistuje, slug najdeš přes list_restaurants_today. / Unknown slug.`);
        const [menu, score, reviews] = await Promise.all([
          getTodayMenu(r.id),
          getRestaurantScore(r.id),
          getRestaurantReviews(r.id, LIMITS.reviews),
        ]);
        return json({
          name: r.name,
          url: restaurantUrl(r.slug),
          type: r.amenity,
          address: r.address,
          opening_hours: r.opening_hours,
          website: r.website,
          phone: r.phone,
          lat: r.lat,
          lon: r.lon,
          rating: score.avg_rating,
          n_reviews: score.n_reviews,
          menu_date: menu.date,
          menu_source: menu.source,
          menu: menu.items.map((m) => ({
            dish: m.name,
            category: m.category,
            price_czk: m.price,
            rating: m.avg_rating,
            n_reviews: m.n_reviews,
          })),
          latest_reviews: reviews.map((v) => ({
            dish: v.dish_name,
            rating: v.rating,
            comment: v.comment?.slice(0, 300) ?? null,
            date: v.review_date,
          })),
        });
      },
    );
  },
  {
    serverInfo: { name: "obedy-olomouc", version: "1.0.0" },
    instructions: INSTRUCTIONS,
  },
);

const limited = rateLimiter(60);

async function guarded(req: Request) {
  if (req.method === "POST" && limited(clientIp(req.headers))) {
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32000, message: "Příliš mnoho dotazů, zkus to za minutu. / Rate limited." }, id: null },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }
  return handler(req);
}

export { guarded as GET, guarded as POST, guarded as DELETE };
