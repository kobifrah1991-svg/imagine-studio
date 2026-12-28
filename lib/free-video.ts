import { AiVideoError } from "./ai-video";
import { fitToAspect } from "./generate-client";
import type { Aspect } from "./prompt";

/** Long side of the frame sent to the model, which answers in 720p. */
const FRAME_SIDE = 1280;
const POLL_MS = 5_000;
const MAX_WAIT_MS = 15 * 60_000;
/** The queue can stay full for hours, so give up quickly and let the visitor choose. */
const MAX_ATTEMPTS = 2;

/** The free engine cannot take work now; the visitor's Puter account can. */
export function isFreeVideoDown(err: unknown): boolean {
  return err instanceof AiVideoError && ["BUSY", "LIMIT", "AUTH", "TIMEOUT", "UPSTREAM"].includes(err.code);
}

export type FreeVideoOptions = {
  instruction: string;
  style: string;
  aspect: Aspect;
  seconds: number;
  /** When given, the clip starts from this image. */
  image?: Blob;
  onStep: (detail: string, progress?: number) => void;
  isCancelled: () => boolean;
};

type Reply = {
  ok?: boolean;
  code?: string;
  message?: string;
  retryAfter?: number;
  id?: string;
  frame?: string;
  prompt?: string;
  done?: boolean;
  progress?: number;
};

async function toFrame(image: Blob, aspect: Aspect): Promise<Blob> {
  const bmp = await createImageBitmap(await fitToAspect(image, aspect));
  try {
    const scale = FRAME_SIDE / Math.max(bmp.width, bmp.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob?.size) throw new AiVideoError("הדפדפן לא הצליח לקרוא את התמונה.", "BAD_INPUT");
    return blob;
  } finally {
    bmp.close();
  }
}

async function ask(url: string, init: RequestInit | undefined, timeoutMs: number): Promise<Reply | null> {
  try {
    return (await (await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })).json()) as Reply;
  } catch {
    return null;
  }
}

/** Makes a clip on the site's own free allowance (Agnes AI), without a sign-in. */
export async function generateFreeVideo(
  opts: FreeVideoOptions,
): Promise<{ blob: Blob; mime: string; professionalPrompt: string }> {
  const { onStep, isCancelled } = opts;
  const pause = async (ms: number, tick?: (left: number) => void) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      if (isCancelled()) throw new AiVideoError("היצירה נעצרה.", "CANCELLED");
      tick?.(Math.ceil((end - Date.now()) / 1000));
      await new Promise<void>((resolve) => window.setTimeout(resolve, 250));
    }
  };

  const form = new FormData();
  form.append("instruction", opts.instruction);
  form.append("style", opts.style);
  form.append("aspect", opts.aspect);
  form.append("seconds", String(opts.seconds));
  if (opts.image) form.append("image", await toFrame(opts.image, opts.aspect), "frame.jpg");

  onStep("כותב פרומפט ושולח את הסרטון ליצירה…");
  let task: Reply | null = null;
  for (let attempt = 1; ; attempt++) {
    task = await ask("/api/video", { method: "POST", body: form }, 118_000);
    if (task?.ok && task.id) break;
    if (task?.code !== "BUSY" || attempt === MAX_ATTEMPTS) {
      throw new AiVideoError(task?.message || "מנוע הסרטונים החינמי לא ענה. בדוק את החיבור ונסה שוב.", task?.code || "UPSTREAM");
    }
    if (task.prompt) form.set("prompt", task.prompt);
    await pause((task.retryAfter || 15) * 1000, (left) => onStep(`המנוע החינמי עמוס. ניסיון נוסף בעוד ${left} שניות`));
  }

  const { id, frame = "", prompt = "" } = task;
  const address = `/api/video?${new URLSearchParams({ id: id!, frame })}`;
  const started = Date.now();
  let progress = 0;
  for (;;) {
    onStep("הסרטון בתור או ביצירה. זה יכול לקחת כמה דקות…", progress);
    await pause(POLL_MS);
    if (Date.now() - started > MAX_WAIT_MS) {
      throw new AiVideoError("יצירת הסרטון נמשכה יותר מדי זמן. נסה שוב מאוחר יותר.", "TIMEOUT");
    }
    const reply = await ask(address, undefined, 40_000);
    // A lost answer is not a lost clip: ask again.
    if (!reply || reply.code === "RETRY") continue;
    if (!reply.ok) throw new AiVideoError(reply.message || "יצירת הסרטון נכשלה.", reply.code);
    if (reply.done) break;
    progress = Math.max(progress, reply.progress ?? 0);
  }

  onStep("מוריד את הסרטון…", 100);
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`${address}&file=1`, { signal: AbortSignal.timeout(120_000) });
      const blob = res.ok ? await res.blob() : null;
      if (blob?.size && blob.type.startsWith("video/")) return { blob, mime: blob.type, professionalPrompt: prompt };
    } catch {
      /* try again */
    }
    await pause(2_000);
  }
  throw new AiVideoError("הסרטון נוצר אבל ההורדה שלו נכשלה. נסה שוב.", "DOWNLOAD_FAILED");
}
