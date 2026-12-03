---
title: "Obědy Olomouc"
subtitle: "Semestrální projekt KGI/ACART, zimní semestr 2026/27"
author: "Hrbáček, Koutník, Tobola, Lípová, Mikeska"
date: "prosinec 2026"
lang: cs
---

# Cíl a uživatelé

Obědy Olomouc je webová aplikace, která ukazuje polední menu olomouckých podniků na mapě a nechává lidi hodnotit konkrétní jídla. Nejde o hodnocení restaurace jako celku: svíčková v jednom podniku může být výborná a řízek ve stejném podniku slabý. Hodnocení se proto váže k jídlu a k datu.

Hlavní uživatel je člověk, který má na oběd 30 až 60 minut a stojí někde ve městě s telefonem v ruce. Potřebuje rychle vědět, co se dnes kde vaří, kolik to stojí a jak daleko to je. Aplikace je proto stavěná primárně pro mobil a funguje jako PWA, takže jde přidat na plochu a základní stránky načte i offline.

Aplikace běží na <https://obedy-olomouc.vercel.app>, zdrojový kód je v repozitáři <https://github.com/MetrPikeska/obedy-olomouc>.

V semestru jsme si stanovili tři funkce, které v aplikaci musí být:

1. mapa podniků s dnešním menu a seznam seřazený podle docházkové vzdálenosti,
2. anonymní hodnocení jídla s fotkou, bez registrace,
3. prostorová analýza: kam se dá za polední pauzu dojít pěšky.

Po průběžné prezentaci 12. 11. 2026 přibyly kvíz „Na co mám chuť?“ a čtení menu z fotky tabule.

# Data

## Podniky z OpenStreetMap

Skript `scripts/fetch_osm.py` stáhne přes Overpass API všechny pojmenované body a plochy s `amenity=restaurant`, `cafe`, `fast_food` a `pub` uvnitř administrativní hranice obce Olomouc (`admin_level=8`). Plochy převádí na centroid, hranici obce ukládá jako GeoJSON. V listopadu 2026 to bylo 384 podniků.

## Denní menu z menicka.cz

Skript `scripts/scrape_menicka.py` stahuje jednou denně výpis Olomouce z menicka.cz (jeden HTTP požadavek) a z HTML vybírá polévky, hlavní jídla a ceny. Před uložením kontroluje datum v kalendáři stránky. Ráno, než provozovatel výpis aktualizuje, by jinak uložil včerejší menu jako dnešní. 9. 11. 2026 výpis obsahoval 41 podniků, 51 polévek a 255 hlavních jídel.

## Párování menicka.cz na OSM

Menicka.cz nemá vazbu na OSM. Skript `scripts/match_menicka.py` páruje podniky ve dvou krocích:

1. kandidáti z OSM do 150 m od souřadnice z menicka.cz,
2. podobnost jmen (`rapidfuzz.token_set_ratio`) po odstranění diakritiky a obecných slov jako „restaurace“, „hospoda“ nebo „u“, práh 60 bodů.

Ruční opravy jsou v `data/menicka_osm_map_manual.csv`. Výsledek pro 41 podniků z 9. 11.:

| Způsob | Počet |
| --- | ---: |
| automaticky spárováno | 29 |
| ruční oprava | 2 |
| v OSM chybí, přidáno jako nový bod | 9 |
| mimo hranici obce, vyřazeno | 1 |

Sloučený seznam má 393 podniků a leží v `data/restaurants.json`. Slouží k naplnění databáze a zároveň jako záložní zdroj, když databáze neběží.

## Licence

Data o podnicích jsou © přispěvatelé OpenStreetMap pod licencí ODbL a aplikace to uvádí v patičce i v atribuci mapy. Podkladová mapa je OpenFreeMap (styl Positron, OpenMapTiles). Menu z menicka.cz jsou veřejný výpis. Před veřejným spuštěním mimo semestr je potřeba svolení provozovatele.

# Architektura

![Architektura aplikace](img/architektura.png){width=100%}

Aplikace má tři části:

- **Next.js 16 na Vercelu** vykresluje stránky na serveru a ukládá je do cache (Cache Components). Cache se maže podle štítků, například `menus` nebo `restaurant:<slug>`. Detail podniku a jídla nese strukturovaná data schema.org (`Restaurant`, `Menu`, `MenuItem`) kvůli vyhledávačům. Dvě API routy drží klíče externích služeb jen na serveru: `/api/isochrone` a `/api/ocr`. Třetí, `/mcp`, zpřístupňuje data AI agentům (kapitola MCP server).
- **Supabase** poskytuje Postgres s PostGIS, anonymní přihlášení a úložiště fotek. Prohlížeč s databází mluví přímo přes anon klíč. Co smí, určují pravidla RLS v databázi, ne kód aplikace.
- **GitHub Actions** jednou za pracovní den v 10:15 SEČ stáhne menu, spáruje ho s OSM, nahraje do Supabase, nechá Gemini označit jídla štítky a snímek menu commitne do `data/menus/`.

Bez proměnných Supabase aplikace běží jen pro čtení nad soubory v `data/`. Tak jsme vyvíjeli, než existovala databáze, a tak vznikly i screenshoty v této zprávě.

# Datový model a zabezpečení

Schéma je v `supabase/migrations/0001_init.sql` a `0002_ocr_tags.sql`.

| Tabulka | Obsah |
| --- | --- |
| `restaurants` | podnik, `osm_id`, `menicka_id`, souřadnice a sloupec `geom` typu `geography(Point, 4326)` s GiST indexem |
| `dishes` | jídlo jednoho podniku, normalizovaný název, kategorie, štítky |
| `menus`, `menu_items` | menu podniku na den a zdroj (`menicka`, `ocr`), položky s cenou a pořadím |
| `reviews` | hodnocení 1 až 5, zaplacená cena, porce, komentář |
| `photos` | fotky k hodnocení v bucketu `photos` |
| `menu_submissions` | fotky tabulí s menu a výsledek čtení |

Jídlo je unikátní podle dvojice podnik a normalizovaný název. Když podnik vaří svíčkovou každý čtvrtek, všechna hodnocení se sbírají u jednoho jídla a stránka jídla ukazuje i vývoj ceny.

Přihlášení je anonymní (Supabase Anonymous Sign-ins), proti botům ho chrání Cloudflare Turnstile. Pravidla v databázi:

- číst smí kdokoli, zapisovat jen přihlášený uživatel a jen vlastní řádky,
- zapisovat jde jen vyjmenované sloupce (`grant insert (...)`), takže uživatel nepodvrhne autora ani datum,
- trigger omezuje 30 hodnocení, 20 fotek a 10 fotek menu za 24 hodin a jedno hodnocení stejného jídla denně,
- fotky jdou jen do složky `photos/<uid>/`, maximálně 3 MB, WebP nebo JPEG,
- import menu a podniků (`ingest_menus`, `upsert_restaurants`, `set_dish_tags`) smí spouštět jen klíč service role z GitHub Actions.

Prohlížeč fotku před nahráním zmenší na 1600 px na delší straně a převede do WebP (Safari starší než verze 17 dostane JPEG).

# Prostorové části

## Odhad chůze

U každého podniku aplikace ukazuje minuty pěšky. Výchozí bod je Horní náměstí, po stisku „Od mé polohy“ poloha telefonu. Odhad počítá vzdušnou vzdálenost (haversine), násobí ji koeficientem zajížďky 1,3 a dělí rychlostí 75 m za minutu (4,5 km/h). Počítá to prohlížeč, takže po změně polohy se seznam přeřadí bez dotazu na server.

## Izochrona „Kam dojdu za pauzu“

Tlačítka 5, 10 a 15 min nakreslí oblast, kam se dá za daný čas dojít, a seznam i mapa ukážou jen podniky uvnitř.

![Izochrona 10 minut od Horního náměstí, 11 podniků s menu](img/desktop-izochrona.png){width=100%}

Postup:

1. Prohlížeč pošle souřadnici na `/api/isochrone`.
2. Server ji přichytí na mřížku zhruba 50 × 50 m. Blízké dotazy tak sdílejí jeden výsledek v cache CDN, týden pro skutečné izochrony.
3. Server se zeptá služby openrouteservice (`foot-walking`, rozsahy 300, 600 a 900 s), která počítá po pěší síti z OSM.
4. Prohlížeč testuje, které podniky leží v polygonu. Používá ray casting se sudým a lichým počtem průsečíků a podporuje díry i multipolygony. Celý test má asi 20 řádků, knihovnu Turf jsme kvůli němu nepřidávali.

Když openrouteservice neodpoví, server vrátí kruh o poloměru, který odpovídá odhadu chůze (5 min = 288 m, 10 min = 577 m, 15 min = 865 m), a aplikace u výsledku napíše „odhad vzdušnou čarou“. Od Horního náměstí kruhy pokryjí 81, 133 a 187 podniků ze 393.

V době psaní zprávy openrouteservice přecházel na novou adresu `api.heigit.org` a náš klíč na ní vracel 403. Aplikace proto v produkci zatím ukazuje kruhový odhad. Adresu služby jde změnit proměnnou `ORS_URL` bez úpravy kódu.

## PostGIS

Sloupec `geom` je generovaný z `lat` a `lon` a má prostorový index. Funkce `restaurants_within(lon, lat, metry)` vrací podniky v okruhu seřazené podle vzdálenosti. Aplikace ji zatím nevolá, počítáme s ní pro doporučování podle polohy.

# Uživatelské rozhraní

Vizuální styl vychází z olomoucké zastávky v poledne: tmavá LED tabule s odjezdy nahoře a tištěný jízdní řád pod ní. Podnik je zastávka, minuty pěšky jsou čas do odjezdu a červený čtvereček značí, že podnik dnes zveřejnil menu. Písmo Doto napodobuje body LED tabule, nadpisy jsou v Barlow Condensed. Obě písma podporují češtinu. Pravidla stylu popisuje `DESIGN.md` v repozitáři.

![Hlavní stránka na počítači](img/desktop-mapa.png){width=100%}

::: {.figs}
![Kvíz při první návštěvě dne](img/mobil-kviz.png){width=32%}

![Jídla podle chuti](img/mobil-tvuj-obed.png){width=32%}

![Detail podniku s menu](img/mobil-detail-menu.png){width=32%}
:::

## Kvíz „Na co mám chuť?“

Při první návštěvě dne se tabule zeptá na:

- druh jídla (maso, kuře, ryba, bez masa, těstoviny, Asie, burger, sladké, polévka),
- nejvyšší cenu,
- kolik minut chce uživatel jít pěšky,
- jestli má dát přednost hodnoceným jídlům.

Odpovědi zůstávají jen v prohlížeči (localStorage). Aplikace pak seřadí dnešní jídla podle hodnocení a vzdálenosti, z jednoho podniku vezme nejvýš dvě a hlavní jídla pod 70 Kč vynechá, protože jde o přílohy a saláty.

Druh jídla určují štítky od Gemini (viz další kapitola). Jídla bez štítku se zařadí podle klíčových slov v názvu. Pravidla jsou opatrná: hlavní jídlo dostane „bez masa“ jen tehdy, když v názvu najdou sýr, čočku, houby nebo podobnou surovinu. Bez takového důkazu zůstane nezařazené. Na menu z 9. 11. pravidla zařadila 244 z 255 hlavních jídel.

# Čtení menu z fotky

Na menicka.cz zveřejňuje menu jen 40 z 393 podniků v naší databázi. Ostatní ho mají nejvýš na tabuli před vchodem nebo na sociálních sítích. U podniku bez dnešního menu proto aplikace nabízí „Vyfotit tabuli s menu“:

1. Prohlížeč fotku zmenší na 2000 px a nahraje do `photos/<uid>/menu-*.webp`.
2. `/api/ocr` ověří přihlášení a založí záznam v `menu_submissions`. Trigger v databázi kontroluje limit 10 fotek denně ještě před voláním modelu, takže limit omezuje i náklady.
3. Server pošle fotku modelu Gemini 3.5 Flash Lite se strukturovaným výstupem podle JSON schématu: `is_menu`, `date` a pole jídel s názvem, cenou, kategorií a štítky. Když je model přetížený, zkusí Gemini 3.5 Flash.
4. Uživatel vidí rozpoznaná jídla jako formulář, opraví názvy a ceny, smaže, co do menu nepatří, a potvrdí.
5. Funkce `confirm_menu_submission` v databázi znovu zkontroluje každou položku (délka názvu, cena 1 až 2000 Kč, známé štítky, nejvýš 30 jídel) a uloží menu se zdrojem `ocr`. Kontroluje znovu, protože prohlížeč může poslat cokoli. Pokud podnik už má dnešní menu z menicka.cz, fotku odmítne.

Detail podniku pak u menu uvádí, že pochází z fotky tabule od návštěvníka.

![Testovací fotka tabule (vygenerovaná, rukopisné písmo, natočení 7°, rozmazání)](img/ocr-vzorek.jpg){width=70%}

Čtení jsme vyzkoušeli na třech testovacích fotkách: tabuli s rukopisem, tištěném lístku s alergeny a gramážemi a natočené rozmazané tabuli.

| Fotka | Jídel na fotce | Správně název | Správně cena | Čas |
| --- | ---: | ---: | ---: | ---: |
| tabule | 6 | 6 | 6 | 2,2 s |
| lístek | 5 (+ nápoj) | 5 | 5 | 1,9 s |
| natočená tabule | 5 | 5 | 5 | 2,4 s |

Model vynechal nápoj, gramáže a čísla alergenů a z lístku přečetl i datum. Testovací fotky jsme vygenerovali skriptem s rukopisným písmem Caveat, nejde o fotky skutečných tabulí. Skutečné fotky z telefonu budou mít horší světlo a odlesky, proto jídla před uložením vždy kontroluje uživatel.

## Štítky jídel

Stejný model označuje i jídla z menicka.cz. Skript `scripts/tag_dishes.py` v denním workflow pošle dnešní jídla bez štítků po 80 názvech a výsledek uloží přes `set_dish_tags`.

Na všech 255 hlavních jídlech z 9. 11. jsme štítky od Gemini porovnali s pravidly podle klíčových slov. Pravidla nechala bez štítku 11 jídel, Gemini 4. Obě metody se shodly u 199 jídel (78 %). Kde se liší, má většinou pravdu Gemini:

- „Smažené zeleninové karbanátky“: pravidla je kvůli slovu karbanátek daly k masu, Gemini správně bez masa.
- Kachna a husa: pravidla je počítala jako maso, Gemini jako drůbež.
- Kari a teriyaki: Gemini doplnilo Asii.

Gemini chybovalo u kombinovaných jídel. Salát s kuřecím masem dostal kromě kuřete i „bez masa“, smažený uzený sýr maso i „bez masa“. Srovnání odhalilo i chybu v pravidlech: kořen „pecen“ (pečeně) po odstranění diakritiky chytal i „pečené“, takže pečená treska vycházela jako maso. Pravidlo jsme odstranili.

# MCP server pro AI agenty

Menu z aplikace jde číst i přes AI asistenta. Na adrese `https://obedy-olomouc.vercel.app/mcp` běží server podle Model Context Protocolu, který si uživatel přidá do Clauda, ChatGPT nebo Cursoru jako konektor. Pak se ptá běžnou češtinou a agent si sám zavolá potřebný nástroj.

Server nabízí tři nástroje:

- `find_lunch`: jídla z dnešních menu podle polohy, minut chůze, nejvyšší ceny a druhu jídla (stejné štítky jako v kvízu). Pro 5, 10 a 15 minut použije izochronu z openrouteservice, pro jiné hodnoty nebo bez ní odhad vzdušnou čarou.
- `list_restaurants_today`: podniky s dnešním menu, nejlevnější hlavní jídlo a hodnocení, od nejbližšího.
- `get_restaurant`: detail podniku, celé dnešní menu a pět posledních recenzí.

Každá odpověď nese datum menu, aby agent nevydával včerejší menu za dnešní, a odkaz na stránku podniku na webu. Server je veřejný a jen pro čtení. Data bere přes stejné funkce jako web (`src/lib/data.ts`, anon klíč a RLS), takže nevidí nic, co by neukázala aplikace. Hodnotit přes něj nejde. Jedna IP adresa smí poslat 60 dotazů za minutu a výsledků je nejvýš 50. Logika filtrů je v čistých funkcích `src/lib/agent.ts` s vlastními testy, route `src/app/mcp/route.ts` používá knihovnu `mcp-handler` 2.5 (MCP SDK v2, bezstavový Streamable HTTP).

Ověřili jsme ho 3. 12. 2026 s Claude Code. Na dotaz „Kam dnes na oběd do 10 minut pěšky od Horního náměstí, pod 160 Kč, něco bez masa?“ agent zavolal `find_lunch` a vrátil smažené žampiony v Captain Morgan za 150 Kč (4 min) a zeleninové kari v Plánu B za 160 Kč (5 min), oba s odkazem. Sám upozornil, že třetí shoda je dezert, ne oběd.

# Ověření a testy

- 23 jednotkových testů (Vitest): klasifikace jídel, filtry MCP serveru (cena, druh, docházka, polévky, limit), test bodu v polygonu včetně děr a multipolygonů, poloměr kruhové izochrony, přichytávání polohy na mřížku, převod odpovědi openrouteservice a kontrola výstupu Gemini.
- Migrace jsme spustili na lokálním PostgreSQL 18 se zjednodušenou náhradou schémat `auth` a `storage` ze Supabase. Pod rolí `authenticated` jsme ověřili, že nejde nahrát fotku do cizí složky, potvrdit cizí menu ani menu potvrdit dvakrát. Ověřili jsme také limit 10 fotek denně, zahození neznámých štítků a nesmyslných cen a to, že `set_dish_tags` smí volat jen service role.
- TypeScript (`tsc --noEmit`) a ESLint bez chyb, produkční build prochází.
- Rozhraní jsme procházeli v prohlížeči na šířce telefonu (390 px) i počítače (1440 px).

# Omezení

- **Plánované stahování:** GitHub plánovaný běh workflow 3. 12. vynechal, menu jsme stáhli ručním spuštěním. Plánované běhy GitHub nezaručuje na minutu přesně a občas je přeskočí.
- **Izochrony:** openrouteservice na nové adrese odmítá náš klíč, v produkci proto běží kruhový odhad (kapitola Izochrona).
- **OCR:** čtení fotek jsme ověřili jen na vygenerovaných obrázcích. Migrace `0002` v produkci běží, celý tok z telefonu zatím čeká na test.
- **Odhad chůze:** minuty pěšky v seznamu vycházejí ze vzdušné vzdálenosti. Řeku, železnici a nadchody nezná, u podniků za tratí nebo za Moravou proto čas podhodnotí.
- **Svolení provozovatele:** menu z menicka.cz používáme pro školní projekt. Pro veřejný provoz potřebujeme svolení provozovatele nebo menu jen z fotek od uživatelů. Platí to i pro MCP server, který menu zpřístupňuje strojově.

# Další vývoj

- doporučování podle hodnocení podobných uživatelů a podle polohy přes `restaurants_within`,
- izochrony z vlastního výpočtu nad pěší sítí OSM (pgRouting), pokud openrouteservice nebude dostupný,
- čas chůze pro seznam podle sítě, ne vzdušnou čarou,
- ověřování menu z fotek dalšími uživateli a rozpoznání jídla na fotce talíře.

# Rozdělení práce

| Člen týmu | Práce |
| --- | --- |
| Hrbáček | *doplnit* |
| Koutník | *doplnit* |
| Tobola | *doplnit* |
| Lípová | *doplnit* |
| Mikeska | *doplnit* |
