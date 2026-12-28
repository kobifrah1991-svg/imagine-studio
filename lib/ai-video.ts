import { aspectInfo, type Aspect } from "./prompt";

/**
 * Cheapest video model on Puter (MiniMax H3 Lite), chosen so the free monthly
 * Puter allowance covers short clips. It makes video from text and from a still image.
 * The free allowance is small (1,000 credits a month), so we ask for the 480p tier;
 * Puter shortens the clip when the remaining allowance cannot cover it.
 */
export const AI_VIDEO_MODEL = "minimax-h3-lite";
export const AI_VIDEO_SIZE = "480p";
/** The model's shortest clip, 4 seconds, in Puter credits (about 6,000 credits to a dollar). */
export const MIN_CLIP_CREDITS = 600;

type PuterVideo = {
  src?: string;
  currentSrc?: string;
  getAttribute?: (name: string) => string | null;
};

export type Puter = {
  ai?: {
    txt2img?: (options: Record<string, unknown>) => Promise<{ src?: string } | string>;
    txt2vid?: (options: Record<string, unknown>) => Promise<PuterVideo | string>;
    chat?: {
      (prompt: string, options?: Record<string, unknown>): Promise<unknown>;
      (prompt: string, media: File, testMode: boolean, options?: Record<string, unknown>): Promise<unknown>;
    };
  };
  auth?: {
    isSignedIn?: () => boolean;
    signIn?: () => Promise<unknown>;
    getMonthlyUsage?: () => Promise<{ allowanceInfo?: { remaining?: unknown } } | undefined>;
  };
  net?: { fetch?: (url: string, init?: RequestInit) => Promise<Response> };
  fs?: { read?: (path: string) => Promise<Blob>; delete?: (path: string) => Promise<unknown> };
};

declare global {
  interface Window {
    puter?: Puter;
  }
}

export class AiVideoError extends Error {
  code: string;

  constructor(message: string, code = "ERROR") {
    super(message);
    this.name = "AiVideoError";
    this.code = code;
  }
}

/** Waits for the Puter.js script to load. Returns null when it is not available. */
export async function waitForPuter(timeoutMs = 10_000): Promise<Puter | null> {
  if (typeof window === "undefined") return null;
  const started = Date.now();
  for (;;) {
    if (window.puter?.ai?.txt2vid) return window.puter;
    if (Date.now() - started >= timeoutMs) return null;
    await new Promise<void>((resolve) => window.setTimeout(resolve, 200));
  }
}

export function isSignedInToPuter(): boolean {
  try {
    return Boolean(typeof window !== "undefined" && window.puter?.auth?.isSignedIn?.());
  } catch {
    return false;
  }
}

/** Puter credits left this month, or null when Puter does not say. */
export async function creditsLeft(puter: Puter): Promise<number | null> {
  try {
    const usage = await Promise.race([
      puter.auth?.getMonthlyUsage?.(),
      new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 5_000)),
    ]);
    const left = usage?.allowanceInfo?.remaining;
    return typeof left === "number" && Number.isFinite(left) ? Math.max(0, Math.floor(left)) : null;
  } catch {
    return null;
  }
}

/** "need" reads like: "לעריכת תמונה נדרשות כ-240 נקודות". */
export function fundsError(need: string, left: number | null): AiVideoError {
  const have = left === null ? "אין מספיק נקודות בחשבון Puter" : `נשארו לך ${left.toLocaleString("en-US")} נקודות ב-Puter`;
  return new AiVideoError(`${have}. ${need}. המכסה החינמית מתחדשת פעם בחודש.`, "insufficient_funds");
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new AiVideoError("התמונה לא נקראה. נסה שוב.", "BAD_INPUT"));
    reader.readAsDataURL(blob);
  });
}

function sourceOf(result: PuterVideo | string): string {
  if (typeof result === "string") return result;
  return result?.currentSrc || result?.src || "";
}

function asMp4(blob: Blob, declaredMime: string | null): Blob {
  if (blob.type && blob.type !== "application/octet-stream") return blob;
  const type = declaredMime && declaredMime.startsWith("video/") ? declaredMime : "video/mp4";
  return new Blob([blob], { type });
}

/** Reads a finished file from the provider address, directly or through Puter's relay. */
export async function readRemote(src: string, puter: Puter): Promise<Blob | null> {
  let blob: Blob | null = null;

  if (src.startsWith("data:")) {
    try {
      blob = await (await fetch(src)).blob();
    } catch {
      blob = null;
    }
  } else {
    try {
      const res = await fetch(src, { mode: "cors", credentials: "omit" });
      if (res.ok) blob = await res.blob();
    } catch {
      /* the provider address may refuse browser reads: try the relay below */
    }
    if (!blob && puter.net?.fetch) {
      try {
        const res = await puter.net.fetch(src);
        if (res.ok) blob = await res.blob();
      } catch {
        /* ignore */
      }
    }
  }
  return blob;
}

async function blobFromSource(src: string, puter: Puter, declaredMime: string | null): Promise<Blob> {
  const blob = await readRemote(src, puter);
  if (!blob || !blob.size) {
    throw new AiVideoError("הווידאו נוצר אבל לא ניתן היה להוריד אותו.", "DOWNLOAD_FAILED");
  }
  return asMp4(blob, declaredMime);
}

type RawError = {
  code?: unknown;
  errorCode?: unknown;
  message?: unknown;
  msg?: unknown;
  error?: unknown;
};

/** Puter errors come as { code, message } or as { error: "some_code", msg: "..." }. */
export function toAiVideoError(err: unknown): AiVideoError {
  if (err instanceof AiVideoError) return err;
  const e = (err && typeof err === "object" ? err : {}) as RawError;
  const nested = e.error && typeof e.error === "object" ? (e.error as Omit<RawError, "error">) : undefined;
  const code = String(e.code || nested?.code || (typeof e.error === "string" ? e.error : ""));
  const why = String(e.errorCode || nested?.errorCode || "");
  const raw = String(e.message || e.msg || nested?.message || nested?.msg || "").trim();

  let message = "יצירת הווידאו ב-AI נכשלה.";
  if (code === "auth_window_closed") {
    message = "חלון ההתחברות ל-Puter נסגר לפני שההתחברות הושלמה.";
  } else if (code === "unsupported_origin") {
    message = "הכתובת הזאת לא מורשית להשתמש ב-Puter.";
  } else if (code === "insufficient_funds" || why === "insufficient_funds") {
    message = "אין מספיק נקודות בחשבון Puter.";
  } else if (why === "moderation_flagged" || code === "moderation_flagged") {
    message = "הבקשה נדחתה על ידי מסנן התוכן. נסה תיאור אחר.";
  } else if (code === "upstream_timeout") {
    message = "יצירת הווידאו ארכה זמן רב מדי.";
  } else if (code === "too_many_requests" || why === "too_many_requests") {
    message = "יותר מדי בקשות לווידאו כרגע. נסה שוב בעוד רגע.";
  } else if (code === "upstream_failed" || why === "upstream_bad_request") {
    message = "שירות הווידאו לא הצליח ליצור את הסרטון.";
  } else if (code === "network_error" || code === "request_timeout" || err instanceof TypeError) {
    message = "לא ניתן להגיע לשירות הווידאו. בדוק את החיבור.";
  } else if (raw) {
    message = raw;
  }
  if (why === "insufficient_funds") return new AiVideoError(message, why);
  return new AiVideoError(message, code || why || "ERROR");
}

const HEBREW = /[\u0590-\u05FF]/;
const TRANSLATION_TIMEOUT_MS = 9_000;
const translations = new Map<string, string>();

type ChatReply = { text?: unknown; message?: { content?: unknown } };

export function replyText(reply: unknown): string {
  if (typeof reply === "string") return reply;
  const r = (reply && typeof reply === "object" ? reply : {}) as ChatReply;
  let content: unknown = r.text ?? r.message?.content ?? "";
  if (Array.isArray(content)) {
    content = content.map((part) => (typeof part === "string" ? part : ((part as { text?: unknown })?.text ?? ""))).join(" ");
  }
  return String(content || "")
    .replace(/^["'`“”]+|["'`“”]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Turns a prompt written in Hebrew into English, because the free image model
 * understands only English. Uses Puter's small text model when the user is already
 * signed in to Puter (a tiny cost from the free allowance); otherwise, or on any
 * failure, the prompt is returned unchanged.
 */
export async function toEnglishPrompt(text: string): Promise<string> {
  const prompt = text.trim();
  if (!prompt || !HEBREW.test(prompt)) return text;
  const cached = translations.get(prompt);
  if (cached) return cached;

  const puter = typeof window === "undefined" ? undefined : window.puter;
  if (!puter?.ai?.chat || !puter.auth?.isSignedIn?.()) return text;

  let timer = 0;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = window.setTimeout(() => resolve(null), TRANSLATION_TIMEOUT_MS);
    });
    const reply = await Promise.race([
      puter.ai.chat(
        "Translate this Hebrew image prompt to English. Keep every detail, the mood and any style words. Reply with the English translation only, without quotes or notes.\n\n" + prompt.slice(0, 1000),
        { model: "gpt-5-nano" },
      ),
      timeout,
    ]);
    window.clearTimeout(timer);
    if (!reply) return text;
    const english = replyText(reply);
    if (!english || HEBREW.test(english) || english.length > 1500) return text;
    translations.set(prompt, english);
    return english;
  } catch {
    window.clearTimeout(timer);
    return text;
  }
}

export type AiVideoOptions = {
  prompt: string;
  aspect: Aspect;
  seconds: number;
  /** When given, the clip starts from this image (image-to-video). */
  image?: Blob;
};

export function newClipPath(): string {
  return `clips/imagine-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.mp4`;
}

async function deleteQuietly(puter: Puter, path: string): Promise<void> {
  try {
    await puter.fs?.delete?.(path);
  } catch {
    /* the temp copy is small; ignore cleanup errors */
  }
}

async function generateWithSize(puter: Puter, opts: AiVideoOptions, size: string): Promise<{ blob: Blob; mime: string }> {
  const seconds = Math.min(15, Math.max(4, Math.round(opts.seconds)));
  const [width, height] = aspectInfo(opts.aspect).video;
  // MiniMax links are temporary and refuse browser reads, so Puter saves the clip in
  // the user's Puter files and we read it back from there.
  const path = newClipPath();
  const options: Record<string, unknown> = {
    model: AI_VIDEO_MODEL,
    prompt: (await toEnglishPrompt(opts.prompt)).slice(0, 1500),
    seconds,
    size,
    width,
    height,
    puter_output_path: path,
  };
  if (opts.image) options.input_reference = await blobToDataUrl(opts.image);

  let result: PuterVideo | string;
  try {
    result = await puter.ai!.txt2vid!(options);
  } catch (err) {
    const error = toAiVideoError(err);
    // Puter already shortens a clip to fit, so this means even 4 seconds do not.
    if (error.code === "insufficient_funds") {
      throw fundsError(`לסרטון הקצר ביותר, 4 שניות, נדרשות כ-${MIN_CLIP_CREDITS}`, await creditsLeft(puter));
    }
    throw error;
  }

  return collectClip(puter, result, path);
}

/** Reads the clip Puter saved at "path" (then deletes that copy), or the provider address. */
export async function collectClip(
  puter: Puter,
  result: PuterVideo | string,
  path: string,
): Promise<{ blob: Blob; mime: string }> {
  const declared = typeof result === "string" ? null : (result.getAttribute?.("data-mime-type") ?? null);
  let blob: Blob | null = null;

  if (puter.fs?.read) {
    try {
      const saved = await puter.fs.read(path);
      if (saved && saved.size) blob = saved;
    } catch {
      blob = null;
    }
  }
  await deleteQuietly(puter, path);

  if (!blob) {
    const src = sourceOf(result);
    if (!src) throw new AiVideoError("לא התקבל וידאו מהמודל. נסה שוב.", "EMPTY");
    blob = await blobFromSource(src, puter, declared);
  }

  const clip = asMp4(blob, declared);
  return { blob: clip, mime: clip.type };
}

/** Loads Puter and asks the user to sign in the first time. */
export async function ensurePuterSignIn(): Promise<Puter> {
  const puter = await waitForPuter();
  if (!puter?.ai?.txt2vid) {
    throw new AiVideoError("שירות ה-AI (Puter) לא נטען. בדוק את החיבור לאינטרנט.", "UNAVAILABLE");
  }

  if (puter.auth?.isSignedIn && !puter.auth.isSignedIn()) {
    if (!puter.auth.signIn) {
      throw new AiVideoError("צריך להתחבר לחשבון Puter כדי להשתמש ב-AI.", "AUTH_REQUIRED");
    }
    try {
      await puter.auth.signIn();
    } catch (err) {
      throw toAiVideoError(err);
    }
  }

  return puter;
}

/**
 * Makes a real AI video with Puter.js (no API key). Uses the free monthly Puter allowance
 * of the signed-in user.
 */
export async function generateAiVideo(opts: AiVideoOptions): Promise<{ blob: Blob; mime: string }> {
  return generateWithSize(await ensurePuterSignIn(), opts, AI_VIDEO_SIZE);
}
