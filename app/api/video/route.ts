import { NextResponse } from "next/server";
import { dropFrame, saveFrame } from "@/lib/frames";
import { ASPECTS, STYLES, buildPrompt } from "@/lib/prompt";
import { overLimit } from "@/lib/rate-limit";
import { fromOtherSite } from "@/lib/same-origin";
import { writePrompt } from "@/lib/server-prompt";
import { translateOnServer } from "@/lib/translate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Free while Agnes AI's promotion lasts. The other Agnes video models are paid: do not switch to them. */
const MODEL = "agnes-video-2.5-flash";
const API = "https://apihub.agnes-ai.com";
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const VIDEO_ID = /^[\w.=:+/-]{4,1000}$/;

function jsonError(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: false, code, message, ...extra }, { status });
}

function apiKey(): string {
  return process.env.AGNES_API_KEY?.trim() ?? "";
}

const notConfigured = () => jsonError(503, "NOT_CONFIGURED", "מנוע הסרטונים החינמי לא מופעל באתר כרגע.");
const otherSite = () => jsonError(403, "FORBIDDEN", "בקשה לא מורשית.");

/** What the visitor should know about a refused request or a failed clip. */
function refusal(status: number, detail: string, prompt?: string) {
  if (status === 401 || status === 403) {
    return jsonError(502, "AUTH", "מנוע הסרטונים החינמי לא מוגדר נכון באתר. אפשר לעבור למנוע Puter.");
  }
  if (status === 402 || /insufficient|balance|credit|quota/i.test(detail)) {
    return jsonError(429, "LIMIT", "המכסה החינמית של האתר לסרטונים נגמרה כרגע. אפשר לנסות מאוחר יותר או לעבור למנוע Puter.");
  }
  if (status === 429 || status === 503 || /queue_full/i.test(detail)) {
    return jsonError(503, "BUSY", "מנוע הסרטונים החינמי עמוס כרגע. נסה שוב מאוחר יותר, או עבור למנוע Puter.", { retryAfter: 15, prompt });
  }
  if (/moderat|sensitive|safety|nsfw|policy|violat/i.test(detail)) {
    return jsonError(422, "BLOCKED", "מסנן התוכן של המודל חסם את הבקשה. נסה לנסח אותה אחרת.");
  }
  return jsonError(502, "UPSTREAM", "מנוע הסרטונים החינמי לא הצליח ליצור את הסרטון. נסה שוב, או עבור למנוע Puter.");
}

/** Starts a clip from text, or from a first frame when an image is attached. */
export async function POST(req: Request) {
  if (fromOtherSite(req)) return otherSite();
  const key = apiKey();
  if (!key) return notConfigured();
  if (overLimit(req, "video", 15, 3_600_000)) return jsonError(429, "LIMIT", "יותר מדי סרטונים בזמן קצר. נסה שוב מאוחר יותר.");

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return jsonError(400, "BAD_REQUEST", "בקשה לא תקינה.");
  }
  const text = String(form.get("instruction") ?? "").trim().slice(0, 1800);
  if (!text) return jsonError(400, "BAD_REQUEST", "כתוב מה יקרה בסרטון.");
  const image = form.get("image");
  if (image !== null && (!(image instanceof Blob) || !image.size || image.size > MAX_IMAGE_BYTES || image.type !== "image/jpeg")) {
    return jsonError(400, "BAD_REQUEST", "התמונה לא התקבלה כראוי. נסה להעלות אותה שוב.");
  }
  const aspect = ASPECTS.find((a) => a.id === form.get("aspect"))?.id ?? "16:9";
  const styleId = String(form.get("style") ?? "");
  const style = STYLES.some((s) => s.id === styleId) ? styleId : "none";
  const seconds = Math.min(12, Math.max(4, Math.round(Number(form.get("seconds"))) || 5));

  // A repeated attempt after "busy" brings back the prompt that was already written.
  let prompt: string | null = String(form.get("prompt") ?? "").trim().slice(0, 3000);
  if (!prompt) {
    if (image) prompt = await writePrompt(buildPrompt(text, style), image, "animate");
    else {
      const english = await translateOnServer(text);
      prompt = english && buildPrompt(english, style);
    }
  }
  if (!prompt) return jsonError(503, "TRANSLATE", "תרגום ההנחיות לאנגלית לא הצליח כרגע. נסה שוב בעוד רגע.");

  const frame = image ? await saveFrame(image) : "";
  const fail = async (response: NextResponse) => {
    if (frame) await dropFrame(frame);
    return response;
  };
  let res: Response;
  try {
    res = await fetch(`${API}/v1/videos`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        prompt,
        seconds: String(seconds),
        size: "720P",
        aspect_ratio: aspect,
        ...(frame
          ? { mode: "keyframe", first_frame: new URL(`/api/frame/${frame}.jpg`, publicOrigin(req)).href }
          : { mode: "text" }),
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    return fail(jsonError(504, "TIMEOUT", "מנוע הסרטונים החינמי לא ענה בזמן. נסה שוב."));
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 500);
    console.error("Agnes video request failed", res.status, detail);
    return fail(refusal(res.status, detail, prompt));
  }
  const task = (await res.json().catch(() => null)) as { video_id?: unknown } | null;
  if (typeof task?.video_id !== "string" || !VIDEO_ID.test(task.video_id)) {
    return fail(jsonError(502, "UPSTREAM", "מנוע הסרטונים החינמי לא התחיל את הסרטון. נסה שוב."));
  }
  return NextResponse.json({ ok: true, id: task.video_id, frame, prompt });
}

function publicOrigin(req: Request): string {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!host || !/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return new URL(req.url).origin;
  return `${/^(localhost|127\.)/.test(host) ? "http" : "https"}://${host}`;
}

type Task = { status?: string; progress?: unknown; url?: unknown; error?: { message?: unknown } | string | null };

/** Progress of a clip, or with "file=1" the finished clip itself. */
export async function GET(req: Request) {
  if (fromOtherSite(req)) return otherSite();
  const key = apiKey();
  if (!key) return notConfigured();
  const query = new URL(req.url).searchParams;
  const id = query.get("id") ?? "";
  if (!VIDEO_ID.test(id)) return jsonError(400, "BAD_REQUEST", "בקשה לא תקינה.");

  let task: Task | null = null;
  try {
    const res = await fetch(`${API}/agnesapi?video_id=${encodeURIComponent(id)}&model_name=${MODEL}`, {
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 404) return jsonError(404, "NOT_FOUND", "הסרטון לא נמצא. נסה ליצור אותו שוב.");
    if (res.ok) task = (await res.json()) as Task;
  } catch {
    /* the browser asks again */
  }
  if (!task) return jsonError(503, "RETRY", "אין כרגע תשובה ממנוע הסרטונים.");

  const frame = query.get("frame") ?? "";
  if (task.status === "failed") {
    if (frame) await dropFrame(frame);
    const detail = typeof task.error === "string" ? task.error : String(task.error?.message ?? "");
    console.error("Agnes video failed", detail.slice(0, 500));
    return refusal(502, detail);
  }
  if (task.status !== "completed" || typeof task.url !== "string") {
    return NextResponse.json({ ok: true, done: false, progress: Math.min(99, Number(task.progress) || 0) });
  }
  if (frame) await dropFrame(frame);
  if (!query.has("file")) return NextResponse.json({ ok: true, done: true, progress: 100 });

  // The clip's own address may refuse browser reads, so it goes through the site.
  if (!task.url.startsWith("https://")) return jsonError(502, "DOWNLOAD_FAILED", "הסרטון נוצר אבל ההורדה שלו נכשלה. נסה שוב.");
  const clip = await fetch(task.url, { cache: "no-store" }).catch(() => null);
  if (!clip?.ok || !clip.body) return jsonError(502, "DOWNLOAD_FAILED", "הסרטון נוצר אבל ההורדה שלו נכשלה. נסה שוב.");
  const type = clip.headers.get("content-type") ?? "";
  return new Response(clip.body, {
    headers: { "Content-Type": type.startsWith("video/") ? type : "video/mp4", "Cache-Control": "no-store" },
  });
}
