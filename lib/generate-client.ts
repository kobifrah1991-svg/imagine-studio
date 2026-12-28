import { aspectInfo, type Aspect } from "./prompt";

export class ApiError extends Error {
  code: string;
  retryAfter: number;

  constructor(message: string, code = "ERROR", retryAfter = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export type ImageResult = {
  ok: true;
  dataUrl: string;
  seed: number;
  cached: boolean;
  provider: "cf" | "free" | "key";
  sourceUrl: string;
  width: number;
  height: number;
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

  let data: { ok?: boolean; message?: unknown; code?: unknown; retryAfter?: unknown } | null = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }

  if (!res.ok || !data?.ok) {
    const message =
      typeof data?.message === "string" && data.message ? data.message : "היצירה נכשלה. נסה שוב.";
    const code = typeof data?.code === "string" ? data.code : "ERROR";
    throw new ApiError(message, code, Number(data?.retryAfter) || 0);
  }
  return data as T;
}

export function requestImage(body: { prompt: string; aspect: Aspect; style: string; seed: number }) {
  return post<ImageResult>("/api/generate", body);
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
