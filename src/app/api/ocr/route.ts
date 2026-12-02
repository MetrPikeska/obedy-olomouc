import "server-only";

import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { HAS_SUPABASE, photoUrl, SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/config";
import { geminiConfigured, ocrMenu } from "@/lib/gemini";

/**
 * POST /api/ocr  { restaurant_id, path }  with  Authorization: Bearer <supabase access token>
 * The browser has already uploaded the shrunken photo to photos/<uid>/menu-*.
 * Records a pending submission (the DB trigger enforces 10 a day and the own
 * folder) before calling Gemini, so the limit also caps the API cost.
 */

const MAX_BYTES = 3 * 1024 * 1024;
const fail = (status: number, error: string) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest) {
  if (!HAS_SUPABASE || !geminiConfigured()) return fail(503, "Čtení fotek menu teď není zapnuté.");

  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return fail(401, "Chybí přihlášení.");
  const body = (await req.json().catch(() => null)) as { restaurant_id?: unknown; path?: unknown } | null;
  const restaurantId = Number(body?.restaurant_id);
  const path = typeof body?.path === "string" ? body.path : "";
  if (!Number.isInteger(restaurantId) || restaurantId <= 0 || !path) return fail(400, "Neplatný požadavek.");

  // the user's own client: every write below runs under RLS as that user
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: auth, error: authErr } = await sb.auth.getUser(token);
  if (authErr || !auth.user) return fail(401, "Přihlášení vypršelo, načti stránku znovu.");
  if (!new RegExp(`^${auth.user.id}/menu-[\\w.-]+\\.(webp|jpg)$`).test(path)) return fail(400, "Neplatná cesta k fotce.");

  const { data: sub, error: subErr } = await sb
    .from("menu_submissions")
    .insert({ restaurant_id: restaurantId, photo_path: path })
    .select("id")
    .single();
  if (subErr) return fail(429, subErr.message.startsWith("Limit") ? subErr.message : "Fotku se nepodařilo uložit.");

  const img = await fetch(photoUrl(path), { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const type = img?.headers.get("content-type") ?? "";
  if (!img?.ok || !/^image\/(webp|jpeg)$/.test(type)) return fail(400, "Fotka není dostupná.");
  const bytes = await img.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) return fail(413, "Fotka je moc velká.");

  try {
    const result = await ocrMenu(bytes, type);
    await sb.from("menu_submissions").update({ raw_json: result }).eq("id", sub.id);
    return NextResponse.json({ id: sub.id, ...result });
  } catch (e) {
    console.error("ocr: gemini failed", e);
    return fail(502, "Menu se nepodařilo přečíst, zkus to za chvíli.");
  }
}
