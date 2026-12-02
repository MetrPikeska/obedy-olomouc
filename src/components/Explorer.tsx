"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";

import { AMENITY_LABEL, OLOMOUC_CENTER, pragueToday } from "@/lib/config";
import { pointInGeometry, REACH_MINUTES, type Isochrones, type Reach } from "@/lib/isochrone";
import { slugify } from "@/lib/slug";
import { classify, MIN_MAIN_PRICE, prefsSummary, type TastePrefs } from "@/lib/taste";
import { saveTastePrefs, useTastePrefs } from "@/lib/taste-store";
import type { RestaurantPin, TodayDish } from "@/lib/types";

import { ArrowBox, Icon, Score, walkMinutes } from "./sign";
import { TasteQuiz } from "./TasteQuiz";

const MapView = dynamic(() => import("./MapView"), {
  ssr: false,
  loading: () => <div className="board h-full w-full" />,
});

const BOARD_ROWS = 6;
const MATCH_ROWS = 8;
const PER_PLACE = 2;

type Match = TodayDish & { place: RestaurantPin & { min: number } };

/** Dishes that fit today's preferences, best first, at most two per place. */
function matchDishes(dishes: TodayDish[], places: Map<number, RestaurantPin & { min: number }>, p: TastePrefs): Match[] {
  const scored: (Match & { rank: number })[] = [];
  for (const d of dishes) {
    const place = places.get(d.restaurant_id);
    if (!place) continue;
    const kinds = classify(d.name, d.category, d.tags);
    if (kinds.size === 0) continue;
    const wantSoup = p.kinds.includes("polevka");
    if (d.category === "soup" ? !wantSoup : p.kinds.length > 0 && !p.kinds.some((k) => kinds.has(k))) continue;
    if (d.category !== "soup" && d.price && d.price < MIN_MAIN_PRICE) continue;
    if (p.maxMin && place.min > p.maxMin) continue;
    if (p.maxPrice && d.price && d.price > p.maxPrice) continue;
    const rated = p.preferRated && d.n_reviews > 0 && d.avg_rating ? d.avg_rating * 2 : 0;
    const rank = rated - place.min * 0.15 - (d.price ? 0 : 0.6);
    scored.push({ ...d, place, rank });
  }
  scored.sort((a, b) => b.rank - a.rank);
  const perPlace = new Map<number, number>();
  return scored.filter((m) => {
    const n = perPlace.get(m.restaurant_id) ?? 0;
    perPlace.set(m.restaurant_id, n + 1);
    return n < PER_PLACE;
  });
}

/** Prague wall clock for the board, updated every 20 s, empty on the server. */
function subscribeClock(cb: () => void) {
  const t = setInterval(cb, 20_000);
  return () => clearInterval(t);
}
const clockNow = () =>
  new Intl.DateTimeFormat("cs-CZ", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Prague" }).format(new Date());
function useClock() {
  return useSyncExternalStore(subscribeClock, clockNow, () => "");
}

type Origin = { at: [number, number]; label: string };
const CENTER: Origin = { at: OLOMOUC_CENTER, label: "od Horního náměstí" };

export function Explorer({ pins, dishes }: { pins: RestaurantPin[]; dishes: TodayDish[] }) {
  const [onlyMenu, setOnlyMenu] = useState(true);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [origin, setOrigin] = useState<Origin>(CENTER);
  const [locating, setLocating] = useState<"idle" | "busy" | "denied">("idle");
  const clock = useClock();
  const prefs = useTastePrefs();
  const [editing, setEditing] = useState(false);
  const [byTaste, setByTaste] = useState(true);
  const [reach, setReach] = useState<Reach | null>(null);
  const [iso, setIso] = useState<{ key: string; data: Isochrones } | null>(null);
  const [isoState, setIsoState] = useState<"idle" | "busy" | "error">("idle");
  const today = useSyncExternalStore(subscribeClock, pragueToday, () => "");
  // undefined = not hydrated yet: keep the plain board, no flash of the quiz on the server render
  const quiz = prefs !== undefined && (editing || !prefs || prefs.day !== today);
  const tasteOn = Boolean(prefs && prefs.day === today && !prefs.skipped && !quiz);

  const withWalk = useMemo(
    () => pins.map((p) => ({ ...p, min: walkMinutes(origin.at, [p.lon, p.lat]) })),
    [pins, origin],
  );

  const board = useMemo(
    () => withWalk.filter((p) => p.has_menu_today).sort((a, b) => a.min - b.min).slice(0, BOARD_ROWS),
    [withWalk],
  );

  const matches = useMemo(
    () => (tasteOn && prefs ? matchDishes(dishes, new Map(withWalk.map((p) => [p.id, p])), prefs) : []),
    [tasteOn, prefs, dishes, withWalk],
  );
  const matchIds = useMemo(
    () => (tasteOn && byTaste ? new Set(matches.map((m) => m.restaurant_id)) : null),
    [tasteOn, byTaste, matches],
  );

  const visible = useMemo(() => {
    const needle = slugify(q);
    return withWalk
      .filter(
        (p) =>
          (!onlyMenu || p.has_menu_today) &&
          (!matchIds || matchIds.has(p.id)) &&
          (!q || slugify(p.name).includes(needle)),
      )
      .sort(
        (a, b) =>
          Number(b.has_menu_today) - Number(a.has_menu_today) ||
          a.min - b.min ||
          a.name.localeCompare(b.name, "cs"),
      );
  }, [withWalk, onlyMenu, matchIds, q]);

  // places inside the chosen walking isochrone, null = no reach filter
  const isoFor = (o: Origin) => o.at.join(",");
  const reachRing =
    reach && iso && iso.key === isoFor(origin) ? iso.data.features.find((f) => f.properties.min === reach) : undefined;
  const reachIds = useMemo(
    () =>
      reachRing ? new Set(withWalk.filter((p) => pointInGeometry([p.lon, p.lat], reachRing.geometry)).map((p) => p.id)) : null,
    [reachRing, withWalk],
  );
  const shown = useMemo(
    () => (reachIds ? visible.filter((p) => reachIds.has(p.id)) : visible),
    [visible, reachIds],
  );

  async function loadIso(o: Origin) {
    const key = isoFor(o);
    if (iso?.key === key) return;
    setIsoState("busy");
    try {
      const res = await fetch(`/api/isochrone?lon=${o.at[0].toFixed(5)}&lat=${o.at[1].toFixed(5)}`);
      if (!res.ok) throw new Error(String(res.status));
      setIso({ key, data: (await res.json()) as Isochrones });
      setIsoState("idle");
    } catch {
      setIsoState("error");
    }
  }

  function pickReach(m: Reach) {
    const next = reach === m ? null : m;
    setReach(next);
    if (next) void loadIso(origin);
  }

  const nMenu = pins.filter((p) => p.has_menu_today).length;
  const sel = selected ? withWalk.find((x) => x.slug === selected) : undefined;

  function answer(p: TastePrefs) {
    saveTastePrefs(p);
    setEditing(false);
    setByTaste(true);
  }

  function locate() {
    if (!("geolocation" in navigator)) return setLocating("denied");
    setLocating("busy");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const o: Origin = { at: [pos.coords.longitude, pos.coords.latitude], label: "od tebe" };
        setOrigin(o);
        setLocating("idle");
        if (reach) void loadIso(o);
      },
      () => setLocating("denied"),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  }

  return (
    <div className="mx-auto grid max-w-[1600px] md:grid-cols-[440px_1fr] [grid-template-areas:'board'_'map'_'list'] md:[grid-template-areas:'board_map'_'list_map'] md:grid-rows-[auto_1fr]">
      {/* LED departure board: daily taste quiz, dishes that fit, or the nearest places */}
      <section aria-labelledby="board-title" className="board text-led-text [grid-area:board]">
        {quiz ? (
          <TasteQuiz
            key={prefs?.day ?? "new"}
            initial={prefs ?? null}
            today={today}
            originLabel={origin === CENTER ? "počítat od mé polohy" : "od tebe"}
            onLocate={locate}
            locating={locating === "busy"}
            onDone={answer}
          />
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-3 px-4 pt-4">
              <h1 id="board-title" className="led text-[1.6rem] uppercase leading-none">
                {tasteOn ? "Tvůj oběd" : "Dnes v poledne"}
              </h1>
              <span className="led text-[1.6rem] leading-none" aria-label={clock ? `Je ${clock}` : undefined}>
                {clock}
              </span>
            </div>
            {tasteOn && prefs ? (
              <p className="mt-2 px-4 text-[0.85rem] text-[#c9cdd3]" aria-live="polite">
                {prefsSummary(prefs)}. {matches.length} jídel sedí, minuty pěšky {origin.label}.
              </p>
            ) : (
              <p className="mt-2 px-4 text-[0.85rem] text-[#c9cdd3]" aria-live="polite">
                {nMenu} podniků zveřejnilo polední menu. Minuty pěšky {origin.label}, přibližně.
              </p>
            )}
            <ol className="mt-3 border-t border-[#2c2f33]">
              {tasteOn
                ? matches.slice(0, MATCH_ROWS).map((m, i) => (
                    <li key={m.dish_id} className="board-row border-b border-[#2c2f33]" style={{ "--i": i } as React.CSSProperties}>
                      <Link
                        href={`/restaurace/${m.place.slug}`}
                        onMouseEnter={() => setSelected(m.place.slug)}
                        onFocus={() => setSelected(m.place.slug)}
                        className="grid grid-cols-[1fr_auto_4.2rem] items-baseline gap-x-3 px-4 py-2.5 hover:bg-[#1f2124]"
                      >
                        <span className="min-w-0">
                          <span className="led line-clamp-2 text-[1.1rem] leading-tight">{m.name}</span>
                          <span className="mt-0.5 block truncate text-[0.8rem] font-semibold text-[#c9cdd3]">
                            {m.place.name}
                            {m.n_reviews > 0 && m.avg_rating
                              ? ` · ${m.avg_rating.toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} z 5`
                              : ""}
                          </span>
                        </span>
                        <span className="led text-[1.05rem] opacity-80">{m.price ? `${m.price},-` : ""}</span>
                        <span className="led text-right text-[1.1rem]">{m.place.min} min</span>
                      </Link>
                    </li>
                  ))
                : board.map((p, i) => (
                    <li key={p.id} className="board-row border-b border-[#2c2f33]" style={{ "--i": i } as React.CSSProperties}>
                      <Link
                        href={`/restaurace/${p.slug}`}
                        onMouseEnter={() => setSelected(p.slug)}
                        onFocus={() => setSelected(p.slug)}
                        className="grid grid-cols-[1fr_auto_4.2rem] items-baseline gap-3 px-4 py-2.5 hover:bg-[#1f2124]"
                      >
                        <span className="led truncate text-[1.15rem]">{p.name}</span>
                        <span className="led text-[1.05rem] opacity-80">{p.cheapest ? `${p.cheapest},-` : ""}</span>
                        <span className="led text-right text-[1.15rem]">{p.min} min</span>
                      </Link>
                    </li>
                  ))}
              {tasteOn && matches.length === 0 && (
                <li className="px-4 py-4">
                  <span className="led block text-[1.1rem]">Nic nesedí</span>
                  <span className="mt-1 block text-sm text-[#c9cdd3]">Zkus delší cestu, vyšší cenu nebo jinou chuť.</span>
                </li>
              )}
              {!tasteOn && board.length === 0 && (
                <li className="led px-4 py-4 text-[1.1rem]">Na dnešek zatím žádné menu</li>
              )}
            </ol>
            <div className="flex flex-wrap items-center gap-2 px-4 py-3">
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="inline-flex items-center gap-2 bg-led px-3 py-2 text-sm font-semibold text-ink hover:bg-[#ffc24d]"
              >
                {tasteOn ? "Změnit chuť" : "Na co mám chuť?"}
              </button>
              <button
                type="button"
                onClick={locate}
                disabled={locating === "busy"}
                className="inline-flex items-center gap-2 border border-[#3a3d42] px-3 py-2 text-sm font-semibold text-led-text hover:border-led disabled:opacity-60"
              >
                <Icon name="locate" className="size-4" />
                {locating === "busy" ? "Zjišťuji polohu…" : origin === CENTER ? "Od mé polohy" : "Aktualizovat polohu"}
              </button>
              {locating === "denied" && (
                <span className="text-xs text-[#c9cdd3]">Poloha nedostupná, počítám od Horního náměstí.</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-[#2c2f33] px-4 py-3" role="group" aria-label="Kam dojdu pěšky">
              <span className="text-sm font-semibold text-[#c9cdd3]">Kam dojdu za</span>
              {REACH_MINUTES.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => pickReach(m)}
                  aria-pressed={reach === m}
                  className={`led min-w-[3.4rem] border px-2 py-1.5 text-[1rem] ${
                    reach === m ? "border-led bg-led !text-ink [text-shadow:none]" : "border-[#3a3d42] text-led-text hover:border-led"
                  }`}
                >
                  {m} min
                </button>
              ))}
              {reach && (
                <span className="text-xs text-[#c9cdd3]" aria-live="polite">
                  {isoState === "busy"
                    ? "Počítám dosah…"
                    : isoState === "error"
                      ? "Dosah se nepodařilo spočítat."
                      : reachRing
                        ? `${reachIds?.size ?? 0} podniků ${origin.label}${
                            reachRing.properties.source === "approx" ? ", odhad vzdušnou čarou" : " po ulicích"
                          }`
                        : ""}
                </span>
              )}
            </div>
          </>
        )}
      </section>

      {/* network map */}
      <section
        aria-label="Mapa podniků"
        className="relative h-[46dvh] [grid-area:map] md:self-start md:sticky md:top-14 md:h-[calc(100dvh-3.5rem)]"
      >
        <MapView
          pins={pins.filter(
            (p) =>
              (!onlyMenu || p.has_menu_today) && (!matchIds || matchIds.has(p.id)) && (!reachIds || reachIds.has(p.id)),
          )}
          selected={selected}
          onSelect={setSelected}
          isochrones={reach && iso?.key === isoFor(origin) ? iso.data : null}
          reach={reach}
          origin={origin.at}
        />
        {sel && (
          <div className="absolute inset-x-3 bottom-3 md:right-auto md:w-[22rem] bg-sheet shadow-[0_2px_4px_rgb(0_0_0/0.2),0_10px_30px_rgb(0_0_0/0.18)]">
            <Link href={`/restaurace/${sel.slug}`} className="flex items-center gap-3 p-3 hover:bg-frame">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-sign text-xl font-bold leading-tight">{sel.name}</span>
                <span className="block text-sm text-ink-2">
                  {sel.has_menu_today ? "Dnes má menu" : "Menu dnes nezveřejnil"}
                  {sel.cheapest ? ` · od ${sel.cheapest} Kč` : ""} · {sel.min} min pěšky
                </span>
              </span>
              <ArrowBox />
            </Link>
          </div>
        )}
      </section>

      {/* printed timetable: every place */}
      <section aria-labelledby="list-title" className="bg-sheet [grid-area:list]">
        <div className="sticky top-14 z-10 border-b-2 border-ink bg-sheet px-4 pt-4 pb-3">
          <h2 id="list-title" className="font-sign text-2xl font-bold leading-none">
            {matchIds ? "Podle tvé chuti" : onlyMenu ? "Podniky s menu" : "Všechny podniky"}{" "}
            <span className="font-semibold text-ink-3 tnum">{shown.length}</span>
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Hledat podnik"
              className="min-w-[10rem] flex-1 border border-ink/40 bg-sheet px-3 py-2 text-[0.95rem] outline-none placeholder:text-ink-3 focus:border-ink"
              aria-label="Hledat podnik"
            />
            <button
              type="button"
              onClick={() => setOnlyMenu((v) => !v)}
              aria-pressed={onlyMenu}
              className={`shrink-0 border px-3 py-2 text-[0.95rem] font-semibold ${
                onlyMenu ? "border-route bg-route text-sheet" : "border-ink/40 bg-sheet text-ink hover:border-ink"
              }`}
            >
              Jen s menu
            </button>
            {tasteOn && (
              <button
                type="button"
                onClick={() => setByTaste((v) => !v)}
                aria-pressed={byTaste}
                className={`shrink-0 border px-3 py-2 text-[0.95rem] font-semibold ${
                  byTaste ? "border-ink bg-ink text-led" : "border-ink/40 bg-sheet text-ink hover:border-ink"
                }`}
              >
                Podle chuti
              </button>
            )}
          </div>
        </div>
        <ul className="rows">
          {shown.map((p) => (
            <li key={p.id}>
              <Link
                href={`/restaurace/${p.slug}`}
                onMouseEnter={() => setSelected(p.slug)}
                className={`group grid grid-cols-[3.25rem_1fr_auto_auto] items-center gap-3 py-3 pr-3 pl-4 hover:bg-frame ${
                  selected === p.slug ? "bg-frame" : ""
                }`}
              >
                <span className="text-right leading-none">
                  <span className={`font-sign text-[1.75rem] font-bold tnum ${p.has_menu_today ? "" : "text-ink-3"}`}>
                    {p.min}
                  </span>
                  <span className="block text-[0.7rem] font-semibold text-ink-3">min</span>
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-2">
                    {p.has_menu_today && <span aria-hidden className="size-3.5 shrink-0 bg-route" />}
                    <span className={`truncate text-[1.05rem] font-semibold ${p.has_menu_today ? "" : "text-ink-2"}`}>
                      {p.name}
                    </span>
                  </span>
                  <span className={`block text-sm text-ink-2 ${p.has_menu_today ? "pl-[1.375rem]" : ""}`}>
                    {AMENITY_LABEL[p.amenity] ?? p.amenity}
                    {p.has_menu_today ? (p.cheapest ? ` · menu od ${p.cheapest} Kč` : " · menu dnes") : ""}
                  </span>
                </span>
                {p.n_reviews > 0 && p.avg_rating != null ? <Score value={p.avg_rating} count={p.n_reviews} /> : <span />}
                <span className="grid size-8 place-items-center bg-frame-2 text-ink group-hover:bg-ink group-hover:text-sheet">
                  <Icon name="arrow-right" className="size-4" />
                </span>
              </Link>
            </li>
          ))}
          {shown.length === 0 && (
            <li className="px-4 py-6 text-ink-2">
              Nic nenalezeno.{" "}
              {onlyMenu && (
                <button className="font-semibold text-ink underline" onClick={() => setOnlyMenu(false)}>
                  Hledat i v podnicích bez menu
                </button>
              )}
            </li>
          )}
        </ul>
      </section>
    </div>
  );
}
