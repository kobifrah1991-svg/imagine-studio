import { NextResponse } from "next/server";
import { ASPECTS, STYLES, buildPrompt, type Aspect } from "@/lib/prompt";
import { qualityInfo, sizeFor } from "@/lib/quality";
import { overLimit } from "@/lib/rate-limit";
import { fromOtherSite } from "@/lib/same-origin";
import { cloudflareAi, imageMime } from "@/lib/server-prompt";
import { translateOnServer } from "@/lib/translate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const FREE_BASE = "https://image.pollinations.ai/prompt/";
const KEY_BASE = "https://gen.pollinations.ai/image/";

/** Fast engine: Cloudflare Workers AI, FLUX.1 [schnell] (free daily allowance). */
const CF_MODEL = "@cf/black-forest-labs/flux-1-schnell";
/** FLUX schnell on Workers AI makes one fixed square image. */
const CF_SIZE = 1024;
/** 1-8 steps, default is 4. More steps cost more of the daily allowance. */
const CF_STEPS = 4;
/** Draws in the size it is asked for, 256-1920 a side: about 104 Neurons a megapixel. */
const CF_SIZED_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";

function jsonError(status: number, code: string, message: string, retryAfter?: number, english?: string) {
  const headers: Record<string, string> = {};
  if (retryAfter) headers["Retry-After"] = String(retryAfter);
  return NextResponse.json({ ok: false, code, message, retryAfter: retryAfter || 0, english }, { status, headers });
}

type FastImage = { dataUrl: string; width: number; height: number };

/**
 * Makes one image with Cloudflare Workers AI (FLUX.1 schnell). Returns null when the
 * engine is not configured, has no allowance left, or fails: the caller then falls
 * back to Pollinations.
 */
async function requestFastImage(prompt: string): Promise<FastImage | null> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !token) return null;

  try {
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${CF_MODEL}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        // The model schema accepts only "prompt" and "steps" (no seed, no size).
        body: JSON.stringify({ prompt: prompt.slice(0, 2048), steps: CF_STEPS }),
        cache: "no-store",
        signal: AbortSignal.timeout(45_000),
      },
    );
    if (!res.ok) return null;

    const data = (await res.json().catch(() => null)) as { success?: boolean; result?: { image?: unknown } } | null;
    const base64 = data?.success && typeof data.result?.image === "string" ? data.result.image : "";
    if (base64.length < 100) return null;

    return { dataUrl: `data:image/jpeg;base64,${base64}`, width: CF_SIZE, height: CF_SIZE };
  } catch {
    return null;
  }
}

/**
 * Makes one image in HD or Full HD. Returns null when that is not possible now (the caller
 * then makes a standard image), or "blocked" when the model's content filter refused.
 */
async function requestSizedImage(
  prompt: string,
  seed: number,
  width: number,
  height: number,
): Promise<FastImage | "blocked" | null> {
  const ai = cloudflareAi();
  if (!ai) return null;
  // The model works in steps of 16 pixels; the browser trims the few extra rows.
  const step = (side: number) => Math.min(1920, Math.ceil(side / 16) * 16);
  const form = new FormData();
  form.append("prompt", prompt.slice(0, 2048));
  form.append("seed", String(seed));
  form.append("width", String(step(width)));
  form.append("height", String(step(height)));

  try {
    const res = await fetch(`${ai.base}/run/${CF_SIZED_MODEL}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ai.token}` },
      body: form,
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 500);
      console.error("Cloudflare sized image failed", res.status, detail);
      return /flagged|nsfw|safety|moderat/i.test(detail) ? "blocked" : null;
    }
    const data = (await res.json().catch(() => null)) as { result?: { image?: unknown } } | null;
    const base64 = typeof data?.result?.image === "string" ? data.result.image : "";
    if (base64.length < 100) return null;
    return { dataUrl: `data:${imageMime(base64)};base64,${base64}`, width: step(width), height: step(height) };
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  if (fromOtherSite(req)) return jsonError(403, "FORBIDDEN", "בקשה לא מורשית.");
  const wait = overLimit(req, "generate", 60, 3_600_000);
  if (wait) return jsonError(429, "RATE_LIMIT", "יותר מדי תמונות בזמן קצר. נסה שוב מאוחר יותר.", wait);

  let body: { prompt?: unknown; aspect?: unknown; style?: unknown; seed?: unknown; quality?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonError(400, "BAD_REQUEST", "בקשה לא תקינה.");
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 2000) : "";
  if (!prompt) return jsonError(400, "BAD_REQUEST", "כתוב תיאור לפני היצירה.");

  const aspectId: Aspect = ASPECTS.find((a) => a.id === body.aspect)?.id ?? "1:1";
  const aspect = ASPECTS.find((a) => a.id === aspectId)!;
  const styleId = typeof body.style === "string" && STYLES.some((s) => s.id === body.style) ? body.style : "none";
  const seedNum = Number(body.seed);
  const seed = Number.isFinite(seedNum)
    ? Math.abs(Math.floor(seedNum)) % 2_000_000_000
    : Math.floor(Math.random() * 1_000_000_000);

  // The image models understand only English.
  const english = await translateOnServer(prompt);
  if (!english) return jsonError(503, "TRANSLATE", "התרגום לאנגלית לא זמין כרגע. נסה שוב בעוד רגע, או כתוב את התיאור באנגלית.");

  const fullPrompt = buildPrompt(english, styleId);

  // 0. HD and up: an engine that draws in the requested size.
  const quality = qualityInfo(body.quality);
  if (quality.id !== "standard") {
    const sized = await requestSizedImage(fullPrompt, seed, ...sizeFor(aspectId, quality.render));
    if (sized === "blocked") {
      return jsonError(422, "BLOCKED", "מסנן התוכן של המודל חסם את הבקשה. נסה לנסח אותה אחרת.");
    }
    if (sized) {
      return NextResponse.json({ ok: true, ...sized, sized: true, seed, cached: false, provider: "cf", sourceUrl: "" });
    }
  }

  // 1. Fast engine first: seconds per image, no waiting window.
  const fast = await requestFastImage(fullPrompt);
  if (fast) {
    return NextResponse.json({
      ok: true,
      dataUrl: fast.dataUrl,
      seed,
      cached: false,
      provider: "cf",
      sourceUrl: "",
      width: fast.width,
      height: fast.height,
    });
  }

  // 2. Fallback: Pollinations (paid key when set, otherwise the free classic service).
  const key = process.env.POLLINATIONS_API_KEY;
  const useKey = Boolean(key);
  const [width, height] = useKey ? aspect.key : aspect.free;

  const headers: Record<string, string> = { Accept: "image/*" };
  let sourceUrl: string;
  if (useKey) {
    const model = process.env.POLLINATIONS_IMAGE_MODEL || "black-forest-labs/flux.1-schnell";
    sourceUrl = `${KEY_BASE}${encodeURIComponent(fullPrompt)}?width=${width}&height=${height}&seed=${seed}&model=${encodeURIComponent(model)}&nologo=true`;
    headers.Authorization = `Bearer ${key}`;
  } else {
    sourceUrl = `${FREE_BASE}${encodeURIComponent(fullPrompt)}?width=${width}&height=${height}&seed=${seed}`;
  }

  let res: Response;
  try {
    res = await fetch(sourceUrl, { headers, cache: "no-store", signal: AbortSignal.timeout(110_000) });
  } catch {
    return jsonError(504, "TIMEOUT", "שירות יצירת התמונות לא ענה בזמן. נסה שוב.");
  }

  if (res.status === 402 || res.status === 429) {
    const ra = Number(res.headers.get("retry-after"));
    const retryAfter = Number.isFinite(ra) && ra > 0 ? Math.ceil(ra) : 45;
    return jsonError(
      429,
      "RATE_LIMIT",
      useKey
        ? "אין יתרה או שיש חריגה במכסה בחשבון Pollinations. נסה שוב בעוד רגע."
        : "המנוע המהיר לא זמין כרגע, וגם המכסה החינמית של Pollinations מלאה. נסה שוב בעוד רגע.",
      retryAfter,
      english,
    );
  }
  if (res.status === 401 || res.status === 403) {
    return jsonError(502, "AUTH", "מפתח ה-API של Pollinations אינו תקין או שאין לו הרשאה למודל הזה.");
  }
  if (res.status === 502 || res.status === 503) {
    return jsonError(503, "BUSY", "המודל עמוס כרגע. נסה שוב בעוד כמה שניות.", 6, english);
  }
  if (!res.ok) {
    return jsonError(502, "UPSTREAM", `יצירת התמונה נכשלה (שגיאה ${res.status}). נסה שוב.`);
  }

  const type = res.headers.get("content-type") || "";
  if (!type.startsWith("image/")) {
    return jsonError(502, "UPSTREAM", "התקבלה תשובה לא צפויה משירות התמונות. נסה שוב.");
  }

  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) return jsonError(502, "UPSTREAM", "התמונה שהתקבלה ריקה. נסה שוב.");

  const mime = type.split(";")[0];
  return NextResponse.json({
    ok: true,
    dataUrl: `data:${mime};base64,${buf.toString("base64")}`,
    seed,
    cached: (res.headers.get("x-cache") || "").toUpperCase() === "HIT",
    provider: useKey ? "key" : "free",
    sourceUrl,
    width,
    height,
  });
}
