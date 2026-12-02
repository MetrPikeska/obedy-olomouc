/**
 * Gemini calls for menu OCR (server only: the key must never reach the browser).
 * Plain REST, no SDK: one request per photo with structured JSON output.
 */

import { GEMINI_SCHEMA, OCR_PROMPT, parseOcr, type OcrResult } from "./ocr";

// tried in order: the next one when a model is overloaded (503) or retired (404)
const MODELS = (process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite,gemini-3.5-flash").split(",");
const ENDPOINT = (model: string) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

export function geminiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

export async function ocrMenu(image: ArrayBuffer, mimeType: string): Promise<OcrResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  let res: Response | null = null;
  for (const model of MODELS) {
    res = await callModel(model, key, image, mimeType);
    if (res.ok || (res.status !== 503 && res.status !== 404 && res.status !== 429)) break;
  }
  if (!res!.ok) throw new Error(`Gemini HTTP ${res!.status}: ${(await res!.text()).slice(0, 200)}`);
  const json = (await res!.json()) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
  const text =
    json.candidates?.[0]?.content?.parts
      ?.filter((p) => !p.thought)
      .map((p) => p.text ?? "")
      .join("") ?? "";
  return parseOcr(text);
}

function callModel(model: string, key: string, image: ArrayBuffer, mimeType: string) {
  return fetch(ENDPOINT(model), {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [{ inline_data: { mime_type: mimeType, data: Buffer.from(image).toString("base64") } }, { text: OCR_PROMPT }],
        },
      ],
      generationConfig: {
        temperature: 0,
        responseMimeType: "application/json",
        responseSchema: GEMINI_SCHEMA,
      },
    }),
    signal: AbortSignal.timeout(45_000),
  });
}
