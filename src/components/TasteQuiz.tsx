"use client";

import { useState } from "react";

import { DEFAULT_PREFS, KINDS, type Kind, type TastePrefs } from "@/lib/taste";

import { Icon } from "./sign";

const MINUTES: (number | null)[] = [5, 10, 15, 20, null];
const PRICES: (number | null)[] = [150, 180, 220, null];

type Props = {
  initial: TastePrefs | null;
  today: string;
  originLabel: string;
  onLocate: () => void;
  locating: boolean;
  onDone: (p: TastePrefs) => void;
};

/** One-screen daily quiz on the LED board: kinds, walking time, budget. */
export function TasteQuiz({ initial, today, originLabel, onLocate, locating, onDone }: Props) {
  const base = initial ?? { ...DEFAULT_PREFS, day: today };
  const [kinds, setKinds] = useState<Kind[]>(base.kinds);
  const [maxMin, setMaxMin] = useState<number | null>(base.maxMin);
  const [maxPrice, setMaxPrice] = useState<number | null>(base.maxPrice);
  const [preferRated, setPreferRated] = useState(base.preferRated);

  const toggle = (k: Kind) => setKinds((ks) => (ks.includes(k) ? ks.filter((x) => x !== k) : [...ks, k]));
  const finish = (skipped: boolean) => onDone({ day: today, kinds, maxMin, maxPrice, preferRated, skipped });

  const seg = (on: boolean) =>
    `min-h-11 px-2 text-[0.95rem] font-semibold tnum ${
      on ? "bg-led text-ink" : "bg-board text-led-text hover:bg-[#24272b]"
    }`;

  return (
    <form
      className="px-4 pt-4 pb-4"
      onSubmit={(e) => {
        e.preventDefault();
        finish(false);
      }}
    >
      <h1 id="board-title" className="led text-[1.6rem] uppercase leading-none">Na co máš chuť?</h1>
      <p className="mt-2 text-[0.85rem] text-[#c9cdd3]">Tři klepnutí a tabule ukáže jídla, která dnes stihneš.</p>

      <fieldset className="mt-4">
        <legend className="sr-only">Druh jídla, můžeš vybrat víc</legend>
        <div className="grid grid-cols-3 gap-px border border-[#3a3d42] bg-[#3a3d42]">
          {KINDS.map((k) => {
            const on = kinds.includes(k.id);
            return (
              <button
                key={k.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(k.id)}
                className={`min-h-12 px-2 py-2 text-[0.95rem] leading-tight font-semibold ${
                  on ? "bg-led text-ink" : "bg-board text-led-text hover:bg-[#24272b]"
                }`}
              >
                {k.label}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs text-[#aab0b8]">
          {kinds.length ? "Můžeš vybrat víc druhů." : "Nic nevybráno: ukážu cokoli."} Druh se odhaduje z názvu jídla.
        </p>
      </fieldset>

      <fieldset className="mt-4">
        <legend className="mb-1.5 flex w-full items-baseline justify-between gap-2 text-sm font-semibold text-led-text">
          <span>Kolik máš času na cestu?</span>
          <button
            type="button"
            onClick={onLocate}
            disabled={locating}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#c9cdd3] underline hover:text-led disabled:opacity-60"
          >
            <Icon name="locate" className="size-3.5" />
            {locating ? "zjišťuji…" : originLabel}
          </button>
        </legend>
        <div className="grid grid-cols-5 gap-px border border-[#3a3d42] bg-[#3a3d42]">
          {MINUTES.map((m) => (
            <button key={m ?? "any"} type="button" aria-pressed={maxMin === m} onClick={() => setMaxMin(m)} className={seg(maxMin === m)}>
              {m ? `${m} min` : "jedno"}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="mt-4">
        <legend className="mb-1.5 text-sm font-semibold text-led-text">Kolik chceš utratit?</legend>
        <div className="grid grid-cols-4 gap-px border border-[#3a3d42] bg-[#3a3d42]">
          {PRICES.map((p) => (
            <button key={p ?? "any"} type="button" aria-pressed={maxPrice === p} onClick={() => setMaxPrice(p)} className={seg(maxPrice === p)}>
              {p ? `do ${p} Kč` : "jedno"}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="mt-4 flex cursor-pointer items-center gap-3 text-sm font-semibold text-led-text">
        <input
          type="checkbox"
          checked={preferRated}
          onChange={(e) => setPreferRated(e.target.checked)}
          className="size-5 accent-[var(--led)]"
        />
        Dobře hodnocená jídla napřed
      </label>

      <div className="mt-5 flex items-center gap-3">
        <button
          type="submit"
          className="flex flex-1 items-center justify-between gap-3 bg-led py-1.5 pr-1.5 pl-4 font-sign text-xl font-bold text-ink hover:bg-[#ffc24d]"
        >
          Najít oběd
          <span className="grid size-9 place-items-center bg-ink text-led">
            <Icon name="arrow-right" />
          </span>
        </button>
        <button
          type="button"
          onClick={() => finish(true)}
          className="px-3 py-3 text-sm font-semibold text-[#c9cdd3] underline hover:text-led"
        >
          Přeskočit
        </button>
      </div>
    </form>
  );
}
