import { NextResponse } from "next/server";
import { KEEP, promptRequest, usablePrompt } from "@/lib/edit-prompt";
import { STYLES, buildPrompt } from "@/lib/prompt";
import { translateOnServer } from "@/lib/translate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Edits the image: about 126 of the 10,000 free daily Neurons for a 1024x1024 result. */
const EDIT_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
/** Reads Hebrew and sees the picture. */
const PROMPT_MODEL = "@cf/google/gemma-4-26b-a4b-it";
/** The browser sends a picture under 512x512, which is far below this. */
const MAX_IMAGE_BYTES = 1024 * 1024;

function jsonError(status: number, code: string, message: string) {
  return NextResponse.json({ ok: false, code, message }, { status });
}

function side(value: FormDataEntryValue | null): number {
  const n = Math.round(Number(value) / 16) * 16;
  return Number.isFinite(n) && n > 0 ? Math.min(1024, Math.max(256, n)) : 1024;
}

function imageMime(base64: string): string {
  return base64.startsWith("iVBOR") ? "image/png" : base64.startsWith("UklGR") ? "image/webp" : "image/jpeg";
}

async function writePrompt(base: string, token: string, instruction: string, image: Blob): Promise<string | null> {
  try {
    const picture = Buffer.from(await image.arrayBuffer()).toString("base64");
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: PROMPT_MODEL,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: promptRequest(instruction, "edit-image") },
              { type: "image_url", image_url: { url: `data:image/jpeg;base64,${picture}` } },
            ],
          },
        ],
        max_completion_tokens: 600,
        chat_template_kwargs: { enable_thinking: false },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
    if (res.ok) {
      const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
      const content = data.choices?.[0]?.message?.content;
      const text = typeof content === "string" ? content.trim() : "";
      if (usablePrompt(text)) return text;
    }
  } catch {
    /* fall back to a plain translation */
  }
  const english = await translateOnServer(instruction);
  return english ? KEEP["edit-image"] + english : null;
}

/** Edits an uploaded image with Cloudflare Workers AI, on the site's free daily allowance. */
export async function POST(req: Request) {
  // The allowance is shared by all visitors, so other sites may not spend it.
  const from = req.headers.get("sec-fetch-site");
  if (from && from !== "same-origin") return jsonError(403, "FORBIDDEN", "בקשה לא מורשית.");

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !token) return jsonError(503, "NOT_CONFIGURED", "העריכה החינמית לא מופעלת באתר כרגע.");

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return jsonError(400, "BAD_REQUEST", "בקשה לא תקינה.");
  }
  const image = form.get("image");
  const text = String(form.get("instruction") ?? "").trim().slice(0, 1800);
  if (!text) return jsonError(400, "BAD_REQUEST", "כתוב מה לשנות בתמונה.");
  if (!(image instanceof Blob) || !image.size || image.size > MAX_IMAGE_BYTES || image.type !== "image/jpeg") {
    return jsonError(400, "BAD_REQUEST", "התמונה לא התקבלה כראוי. נסה להעלות אותה שוב.");
  }
  const styleId = String(form.get("style") ?? "");
  const style = STYLES.some((s) => s.id === styleId) ? styleId : "none";

  const base = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai`;
  const prompt = await writePrompt(base, token, buildPrompt(text, style), image);
  if (!prompt) return jsonError(503, "TRANSLATE", "תרגום ההנחיות לאנגלית לא הצליח כרגע. נסה שוב בעוד רגע.");

  const body = new FormData();
  body.append("prompt", prompt);
  body.append("input_image_0", image, "image.jpg");
  body.append("width", String(side(form.get("width"))));
  body.append("height", String(side(form.get("height"))));

  let res: Response;
  try {
    res = await fetch(`${base}/run/${EDIT_MODEL}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(80_000),
    });
  } catch {
    return jsonError(504, "TIMEOUT", "העריכה החינמית לא ענתה בזמן. נסה שוב.");
  }

  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 500);
    console.error("Cloudflare image edit failed", res.status, detail);
    if (/neurons|daily free allocation/i.test(detail)) {
      return jsonError(429, "DAILY_LIMIT", "המכסה החינמית של האתר להיום נגמרה, והיא מתחדשת בכל לילה. אפשר לעבור למנוע Puter ולהמשיך.");
    }
    if (res.status === 429) return jsonError(429, "BUSY", "העריכה החינמית עמוסה כרגע. נסה שוב בעוד דקה.");
    if (res.status === 401 || res.status === 403) {
      return jsonError(502, "AUTH", "העריכה החינמית לא מוגדרת נכון באתר. אפשר לעבור למנוע Puter.");
    }
    if (/flagged|nsfw|safety|moderat/i.test(detail)) {
      return jsonError(422, "BLOCKED", "מסנן התוכן של המודל חסם את הבקשה. נסה לנסח אותה אחרת.");
    }
    return jsonError(502, "UPSTREAM", "העריכה החינמית נכשלה. נסה שוב, או עבור למנוע Puter.");
  }

  const data = (await res.json().catch(() => null)) as { result?: { image?: unknown } } | null;
  const base64 = typeof data?.result?.image === "string" ? data.result.image : "";
  if (base64.length < 100) return jsonError(502, "UPSTREAM", "לא התקבלה תמונה מהמודל. נסה שוב.");
  return NextResponse.json({ ok: true, dataUrl: `data:${imageMime(base64)};base64,${base64}`, prompt });
}
