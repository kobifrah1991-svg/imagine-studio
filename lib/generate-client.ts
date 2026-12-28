import { aspectInfo, buildPrompt, type Aspect } from "./prompt";
import type { Quality } from "./quality";
import { knownEnglish } from "./translate";

export class ApiError extends Error {
  code: string;
  retryAfter: number;
  /** The translated prompt, when the server got that far before it failed. */
  english: string;

  constructor(message: string, code = "ERROR", retryAfter = 0, english = "") {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.retryAfter = retryAfter;
    this.english = english;
  }
}

export type ImageResult = {
  ok: true;
  dataUrl: string;
  seed: number;
  cached: boolean;
  /** "visitor": made by the browser with the visitor's own free allowance. */
  provider: "cf" | "free" | "key" | "visitor";
  sourceUrl: string;
  width: number;
  height: number;
  /** Drawn in the requested HD size, and not by the standard engine. */
  sized?: boolean;
};

async function post<T>(url: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError("אין חיבור לשרת. בדוק את החיבור ונסה שוב.", "NETWORK");
  }

  let data: { ok?: boolean; message?: unknown; code?: unknown; retryAfter?: unknown; english?: unknown } | null = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }

  if (!res.ok || !data?.ok) {
    const message =
      typeof data?.message === "string" && data.message ? data.message : "היצירה נכשלה. נסה שוב.";
    const code = typeof data?.code === "string" ? data.code : "ERROR";
    throw new ApiError(
      message,
      code,
      Number(data?.retryAfter) || 0,
      typeof data?.english === "string" ? data.english : "",
    );
  }
  return data as T;
}

type ImageRequest = { prompt: string; aspect: Aspect; style: string; seed: number; quality?: Quality };

/** Server first; when its shared free allowance is used up, the visitor's own. */
export async function requestImage(body: ImageRequest): Promise<ImageResult> {
  try {
    return await post<ImageResult>("/api/generate", body);
  } catch (err) {
    if (!(err instanceof ApiError) || (err.code !== "RATE_LIMIT" && err.code !== "BUSY")) throw err;
    // The image model understands only English, so never send it a Hebrew prompt.
    const english = err.english || knownEnglish(body.prompt);
    if (!english) throw err;
    return requestImageAsVisitor({ ...body, prompt: english }, err);
  }
}

/** Asks Pollinations straight from the browser: one image about every 45 seconds per network. */
async function requestImageAsVisitor(body: ImageRequest, serverError: ApiError): Promise<ImageResult> {
  const [width, height] = aspectInfo(body.aspect).free;
  const prompt = encodeURIComponent(buildPrompt(body.prompt, body.style));
  const sourceUrl = `https://image.pollinations.ai/prompt/${prompt}?width=${width}&height=${height}&seed=${body.seed}`;

  let blob: Blob;
  try {
    const res = await fetch(sourceUrl, { signal: AbortSignal.timeout(90_000) });
    if (res.status === 402 || res.status === 429) {
      const retryAfter = Number(res.headers.get("retry-after")) || 45;
      throw new ApiError("המכסה החינמית מלאה כרגע. נסה שוב בעוד רגע.", "RATE_LIMIT", retryAfter);
    }
    if (!res.ok) throw serverError;
    blob = await res.blob();
  } catch (err) {
    throw err instanceof ApiError ? err : serverError;
  }
  if (!blob.size || !blob.type.startsWith("image/")) throw serverError;

  return {
    ok: true,
    dataUrl: await blobToDataUrl(blob),
    seed: body.seed,
    cached: false,
    provider: "visitor",
    sourceUrl,
    width,
    height,
  };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new ApiError("קריאת התמונה נכשלה. נסה שוב.", "ERROR"));
    reader.readAsDataURL(blob);
  });
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob();
}

/**
 * Crops an image to the aspect ratio the user picked, keeping the largest centered
 * area (the fast engine returns a square). Images that already match pass through.
 */
export async function fitToAspect(blob: Blob, aspect: Aspect): Promise<Blob> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return blob;
  const [ratioW, ratioH] = aspectInfo(aspect).free;
  const ratio = ratioW / ratioH;

  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(blob);
  } catch {
    return blob;
  }

  try {
    const current = bmp.width / bmp.height;
    if (Math.abs(current - ratio) < 0.01) return blob;

    let sw = bmp.width;
    let sh = bmp.height;
    if (current > ratio) sw = Math.round(sh * ratio);
    else sh = Math.round(sw / ratio);
    const sx = Math.round((bmp.width - sw) / 2);
    const sy = Math.round((bmp.height - sh) / 2);

    const canvas = document.createElement("canvas");
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext("2d");
    if (!ctx) return blob;
    ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);

    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.93));
    return out && out.size ? out : blob;
  } catch {
    return blob;
  } finally {
    bmp.close();
  }
}

/**
 * Brings an image to an exact size: crops it to the ratio, keeping the largest centered area,
 * and scales it. Without a height, the image keeps its own ratio and `width` is its long side.
 */
export async function resizeImage(blob: Blob, width: number, height?: number): Promise<{ blob: Blob; size: [number, number] }> {
  const bmp = await createImageBitmap(blob);
  try {
    let w = width;
    let h = height ?? width;
    if (!height) {
      const scale = width / Math.max(bmp.width, bmp.height);
      w = Math.round(bmp.width * scale);
      h = Math.round(bmp.height * scale);
    }
    if (bmp.width === w && bmp.height === h) return { blob, size: [w, h] };

    const cover = Math.min(bmp.width / w, bmp.height / h);
    const sw = w * cover;
    const sh = h * cover;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, 0, 0, w, h);
      const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.93));
      if (out?.size) return { blob: out, size: [w, h] };
    }
    return { blob, size: [bmp.width, bmp.height] };
  } finally {
    bmp.close();
  }
}
