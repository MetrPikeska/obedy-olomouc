# Obědy Olomouc

Semestrální projekt KGI/ACART (UP Olomouc, ZS 2026/27). Tým: Mikeska, Hrbáček, Koutník, Tobola, Lípová. Repozitář: [github.com/MetrPikeska/obedy-olomouc](https://github.com/MetrPikeska/obedy-olomouc).

Webová aplikace (PWA) s poledními menu olomouckých podniků na mapě. Uživatelé hodnotí konkrétní jídla
a přidávají jejich fotky, bez registrace přes anonymní účet.

## Stack

- Next.js 16 (App Router, Cache Components), Tailwind 4, MapLibre GL + OpenFreeMap
- Supabase: Postgres + PostGIS, anonymní Auth, Storage `photos`
- Python ETL v `scripts/`: OpenStreetMap (Overpass), menicka.cz, párování
- Vercel (web), GitHub Actions (denní stažení menu)

## Data

| Soubor | Obsah |
| --- | --- |
| `data/restaurants_osm.json` | 384 pojmenovaných podniků z OSM (`amenity=restaurant/cafe/fast_food/pub`) v hranici obce |
| `data/olomouc_boundary.geojson` | hranice obce Olomouc (admin_level 8) |
| `data/menus/YYYY-MM-DD.json` | denní menu z menicka.cz (1 request denně, bez fotek) |
| `data/menicka_osm_map.csv` | párování menicka.cz na OSM (vzdálenost do 150 m + podobnost jména) |
| `data/menicka_osm_map_manual.csv` | ruční opravy párování |
| `data/restaurants.json` | sloučený seznam pro databázi a pro záložní režim bez databáze |

ETL ručně:

```sh
python3 -m venv .venv && .venv/bin/pip install -r scripts/requirements.txt
.venv/bin/python scripts/fetch_osm.py            # OSM + hranice
.venv/bin/python scripts/scrape_menicka.py       # dnešní menu
.venv/bin/python scripts/match_menicka.py data/menus/*.json
.venv/bin/python scripts/push_supabase.py restaurants
.venv/bin/python scripts/push_supabase.py menus data/menus/$(date +%F).json
```

## Zprovoznění

1. **Supabase**: nový projekt (region Frankfurt), v SQL editoru spustit `supabase/migrations/0001_init.sql`
   a pak `0002_ocr_tags.sql` (štítky jídel, fotky menu).
   V Authentication > Sign In / Providers zapnout *Allow anonymous sign-ins*.
2. **Turnstile** (doporučeno proti spamu): v Cloudflare vytvořit widget, *site key* do
   `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, *secret* do Supabase Authentication > Attack Protection > CAPTCHA (Turnstile).
3. `.env.local` podle `.env.example`, pak naplnit databázi příkazy `push_supabase.py` výše.
4. `npm install && npm run dev`.
5. **Vercel**: importovat repo z GitHubu, nastavit `NEXT_PUBLIC_*` proměnné.
6. **GitHub Actions**: secrets `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` a `GEMINI_API_KEY`; workflow `Denní meníčka`
   běží v pracovní dny v 10:15 SEČ, označí jídla štítky a commituje snapshot menu do `data/menus/`.
   Push změn ve `.github/workflows/` potřebuje token se scope `workflow` (`gh auth refresh -h github.com -s workflow`).
7. **Izochrony a OCR** (jen server, Vercel env): `ORS_API_KEY` z account.heigit.org, `GEMINI_API_KEY` z aistudio.google.com.
   Bez ORS se kreslí kruh podle odhadu chůze, bez Gemini se tlačítko na focení menu ozve chybou 503.

Bez proměnných Supabase aplikace běží jen pro čtení nad `data/*.json` (mapa, menu, SEO stránky, bez hodnocení).

## Struktura

- `src/app/page.tsx`: mapa a seznam podniků s dnešním menu
- `src/app/restaurace/[slug]`: detail podniku, menu, hodnocení, JSON-LD `Restaurant` + `Menu`
- `src/app/jidlo/[slug]`: detail jídla, historie cen, hodnocení a fotky
- `src/app/hodnotit/[dishId]`: formulář hodnocení s fotkou (zmenšení na 1600 px WebP v prohlížeči)
- `src/app/api/isochrone`: izochrony 5/10/15 min pěšky (openrouteservice, záložní kruh), `src/lib/isochrone.ts`
- `src/app/api/ocr` + `src/components/MenuOcr.tsx`: menu z fotky tabule (Gemini), potvrzení přes RPC `confirm_menu_submission`
- `src/app/mcp/route.ts` + `src/lib/agent.ts`: MCP server pro AI agenty (`find_lunch`, `list_restaurants_today`, `get_restaurant`), jen čtení, 60 dotazů za minutu na IP
- `src/lib/taste.ts`, `src/components/TasteQuiz.tsx`: denní kvíz „Na co mám chuť?“, štítky jídel
- `scripts/tag_dishes.py`: štítky pro jídla z menicka.cz (Gemini, v denním workflow)
- `src/lib/data.ts`: čtení dat (Supabase nebo záložní JSON), cache po hodinách s tagy
- `public/sw.js`: service worker (offline stránky, cache dlaždic a fotek)
- `supabase/migrations/0001_init.sql`: schéma, RLS, limity (30 hodnocení a 20 fotek za 24 h, 1 hodnocení jídla denně)
- `supabase/migrations/0002_ocr_tags.sql`: `dishes.tags`, `menu_submissions` (10 fotek menu za 24 h), RPC pro OCR a štítky
- `docs/zprava.md`: semestrální zpráva, `docs/build.sh` z ní udělá DOCX a PDF do `docs/out/`

Testy: `npm test` (Vitest).

## MCP server pro AI agenty

`https://obedy-olomouc.vercel.app/mcp` (Streamable HTTP, bez stavu, bez přihlášení). Agent se může zeptat třeba „kam na oběd do 10 minut od Horního náměstí pod 160 Kč, bez masa“. Server vrací stejná data jako web a nic nezapisuje.

```bash
claude mcp add --transport http obedy https://obedy-olomouc.vercel.app/mcp
```

Návod pro Claude, ChatGPT a Cursor je na stránce `/o-projektu#ai-agenti`. Lokálně stačí `npm run dev` a adresa `http://localhost:3000/mcp`, nástroje jde proklikat v `npx @modelcontextprotocol/inspector`.

## Další vývoj

- doporučování podle hodnocení a polohy (`restaurants_within` v PostGIS)
- izochrony z vlastní pěší sítě OSM (pgRouting), pokud openrouteservice nebude dostupný
- ověřování menu z fotek dalšími uživateli

## Licence dat

Podniky © přispěvatelé OpenStreetMap, ODbL. Menu z veřejného výpisu menicka.cz; před veřejným spuštěním
je potřeba svolení provozovatele.
