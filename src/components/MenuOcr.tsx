"use client";

import { Turnstile } from "@marsidev/react-turnstile";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { menuConfirmed } from "@/app/actions";
import { TURNSTILE_SITE_KEY } from "@/lib/config";
import { LIMITS, type OcrCategory, type OcrDish } from "@/lib/ocr";
import { shrinkImage, supabaseBrowser } from "@/lib/supabase-browser";
import { KINDS } from "@/lib/taste";

import { Icon } from "./sign";

type Props = { restaurant: { id: number; slug: string } };
type Step = "idle" | "reading" | "review" | "saving" | "done" | "error";

const CATEGORY: Record<OcrCategory, string> = { soup: "Polévka", main: "Hlavní", dessert: "Dezert" };
const FIELD = "w-full border border-ink/40 bg-sheet px-2.5 py-2 text-[0.95rem] outline-none focus:border-ink";

/**
 * "Vyfotit tabuli s menu": photo -> Gemini reads the dishes -> the user fixes
 * and confirms them -> today's menu of the place (source "ocr").
 */
export function MenuOcr({ restaurant }: Props) {
  const router = useRouter();
  const sb = supabaseBrowser();
  const [hasSession, setHasSession] = useState<boolean | null>(null);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState("");
  const [subId, setSubId] = useState<number | null>(null);
  const [dishes, setDishes] = useState<OcrDish[]>([]);

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setHasSession(Boolean(data.session)));
  }, [sb]);

  const needCaptcha = hasSession === false && Boolean(TURNSTILE_SITE_KEY) && !captcha;

  function failWith(msg: string) {
    setStep("error");
    setError(msg);
  }

  async function read(file: File) {
    setStep("reading");
    setError("");
    try {
      let { data: s } = await sb.auth.getSession();
      if (!s.session) {
        const { error: authErr } = await sb.auth.signInAnonymously({
          options: captcha ? { captchaToken: captcha } : undefined,
        });
        if (authErr) throw authErr;
        s = (await sb.auth.getSession()).data;
        setHasSession(true);
      }
      const session = s.session!;
      const img = await shrinkImage(file, 2000);
      const ext = img.type === "image/webp" ? "webp" : "jpg";
      const path = `${session.user.id}/menu-${restaurant.id}-${Date.now()}.${ext}`;
      const { error: upErr } = await sb.storage.from("photos").upload(path, img.blob, { contentType: img.type });
      if (upErr) throw upErr;

      const res = await fetch("/api/ocr", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ restaurant_id: restaurant.id, path }),
      });
      const json = (await res.json()) as { id?: number; is_menu?: boolean; dishes?: OcrDish[]; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Menu se nepodařilo přečíst.");
      if (!json.is_menu || !json.dishes?.length) {
        return failWith("Na fotce jsme menu nenašli. Vyfoť celou tabuli zblízka a rovně.");
      }
      setSubId(json.id!);
      setDishes(json.dishes);
      setStep("review");
    } catch (e) {
      failWith(e instanceof Error ? e.message : "Něco se pokazilo, zkus to znovu.");
    }
  }

  function edit(i: number, patch: Partial<OcrDish>) {
    setDishes((ds) => ds.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  }

  async function confirm() {
    const items = dishes.filter((d) => d.name.trim().length >= LIMITS.nameMin);
    if (!subId || !items.length) return;
    setStep("saving");
    const { error: rpcErr } = await sb.rpc("confirm_menu_submission", { p_id: subId, p_items: items });
    if (rpcErr) return failWith(rpcErr.message);
    await menuConfirmed(restaurant.id, restaurant.slug);
    setStep("done");
    router.refresh();
  }

  if (step === "done") {
    return <p className="px-5 py-6 font-semibold">Díky, menu je uložené. Ostatní ho teď uvidí na mapě.</p>;
  }

  if (step === "review" || step === "saving") {
    return (
      <div className="px-5 py-5">
        <p className="text-ink-2">
          Zkontroluj, co jsme přečetli. Oprav názvy a ceny, smaž, co do menu nepatří.
        </p>
        <ul className="mt-4 space-y-3">
          {dishes.map((d, i) => (
            <li key={i} className="grid grid-cols-[1fr_5.5rem_auto] gap-2 border-b border-rule pb-3 sm:grid-cols-[7rem_1fr_6rem_auto]">
              <select
                aria-label="Druh"
                value={d.category}
                onChange={(e) => edit(i, { category: e.target.value as OcrCategory })}
                className={`${FIELD} col-span-3 sm:col-span-1`}
              >
                {Object.entries(CATEGORY).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <input aria-label="Název jídla" value={d.name} onChange={(e) => edit(i, { name: e.target.value })} className={FIELD} />
              <input
                aria-label="Cena v Kč"
                inputMode="numeric"
                value={d.price ?? ""}
                onChange={(e) => edit(i, { price: e.target.value ? Number(e.target.value.replace(/\D/g, "")) || null : null })}
                className={`${FIELD} text-right tnum`}
                placeholder="Kč"
              />
              <button
                type="button"
                onClick={() => setDishes((ds) => ds.filter((_, j) => j !== i))}
                className="grid size-10 place-items-center border border-ink/40 hover:border-ink"
                aria-label={`Smazat ${d.name}`}
              >
                <Icon name="close" className="size-4" />
              </button>
              {d.tags.length > 0 && (
                <p className="col-span-3 text-xs text-ink-2 sm:col-start-2">
                  {d.tags.map((t) => KINDS.find((k) => k.id === t)?.label ?? t).join(" · ")}
                </p>
              )}
            </li>
          ))}
        </ul>
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={confirm}
            disabled={step === "saving" || dishes.length === 0}
            className="bg-ink px-5 py-3 font-semibold text-sheet hover:bg-[#2a2c30] disabled:opacity-50"
          >
            {step === "saving" ? "Ukládám…" : `Uložit menu (${dishes.length})`}
          </button>
          <button type="button" onClick={() => setStep("idle")} className="border-2 border-ink px-5 py-2.5 font-semibold hover:bg-frame">
            Zahodit
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="px-5 py-6">
      <p className="text-ink-2">Na dnešek menu nemáme. Stojíš před tabulí? Vyfoť ji, jídla přečteme a ty je jen zkontroluješ.</p>
      {needCaptcha && (
        <div className="mt-4 max-w-sm">
          <Turnstile siteKey={TURNSTILE_SITE_KEY} onSuccess={setCaptcha} options={{ language: "cs", size: "flexible" }} />
        </div>
      )}
      <label
        className={`mt-4 inline-flex cursor-pointer items-center gap-3 bg-ink py-1 pr-4 pl-1 font-semibold text-sheet hover:bg-[#2a2c30] ${
          step === "reading" || needCaptcha ? "pointer-events-none opacity-60" : ""
        }`}
      >
        <span className="grid size-9 place-items-center bg-led text-ink">
          <Icon name="camera" />
        </span>
        {step === "reading" ? "Čtu menu…" : "Vyfotit tabuli s menu"}
        <input
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          disabled={step === "reading" || needCaptcha}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void read(f);
          }}
        />
      </label>
      {step === "error" && (
        <p role="alert" className="mt-3 font-semibold text-route-ink">
          {error}
        </p>
      )}
    </div>
  );
}
