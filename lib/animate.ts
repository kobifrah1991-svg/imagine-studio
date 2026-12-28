import { videoDims, type Aspect, type Motion } from "./prompt";

export const CANCEL_MESSAGE = "הפעולה בוטלה.";

export type RenderOptions = {
  image: Blob;
  aspect: Aspect;
  durationMs: number;
  motion: Motion;
  onProgress?: (progress: number) => void;
  isCancelled?: () => boolean;
};

type ResolvedMotion = Exclude<Motion, "auto">;

function pickMimeType(): string {
  if (typeof window === "undefined") return "";
  if (typeof MediaRecorder === "undefined") return "";
  if (typeof HTMLCanvasElement === "undefined" || typeof HTMLCanvasElement.prototype.captureStream !== "function") {
    return "";
  }
  const candidates = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
  for (const candidate of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) return candidate;
    } catch {
      /* ignore */
    }
  }
  return "";
}

export function canRenderVideo(): boolean {
  return pickMimeType() !== "";
}

function resolveMotion(motion: Motion): ResolvedMotion {
  if (motion !== "auto") return motion;
  const order: ResolvedMotion[] = ["zoom-in", "pan-right", "zoom-out", "pan-left"];
  return order[Math.floor(Math.random() * order.length)];
}

async function loadImage(blob: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(blob);
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      /* fall through to <img> */
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

/**
 * Turns one still image into a short, playable video clip with a smooth camera move,
 * rendered on a canvas and recorded with MediaRecorder. Runs fully in the browser.
 */
export async function renderMotionVideo(
  opts: RenderOptions,
): Promise<{ blob: Blob; mime: string; width: number; height: number }> {
  const mime = pickMimeType();
  if (!mime) throw new Error("הדפדפן הזה לא תומך ביצירת וידאו. נסה Chrome או Edge.");

  const [width, height] = videoDims(opts.aspect);
  const img = await loadImage(opts.image);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    img.close();
    throw new Error("לא ניתן להכין את משטח הציור.");
  }

  const motion = resolveMotion(opts.motion);
  const vignette = ctx.createRadialGradient(
    width / 2,
    height / 2,
    Math.min(width, height) * 0.35,
    width / 2,
    height / 2,
    Math.max(width, height) * 0.75,
  );
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(0,0,0,0.34)");

  const coverScale = Math.max(width / img.width, height / img.height);

  const draw = (t: number) => {
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; // easeInOutQuad
    let zoom = 1.06;
    let cx = 0.5;
    let cy = 0.5;
    if (motion === "zoom-in") {
      zoom = 1.04 + 0.24 * e;
    } else if (motion === "zoom-out") {
      zoom = 1.28 - 0.24 * e;
    } else if (motion === "pan-left") {
      zoom = 1.22;
      cx = 0.555 - 0.11 * e;
      cy = 0.5 + 0.025 * Math.sin(Math.PI * e);
    } else {
      zoom = 1.22;
      cx = 0.445 + 0.11 * e;
      cy = 0.5 - 0.025 * Math.sin(Math.PI * e);
    }

    const dw = img.width * coverScale * zoom;
    const dh = img.height * coverScale * zoom;
    const dx = Math.min(0, Math.max(width - dw, width / 2 - cx * dw));
    const dy = Math.min(0, Math.max(height - dh, height / 2 - cy * dh));

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img.source, dx, dy, dw, dh);
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    const fadeOut = 0.1;
    if (t > 1 - fadeOut) {
      ctx.fillStyle = `rgba(0,0,0,${(t - (1 - fadeOut)) / fadeOut})`;
      ctx.fillRect(0, 0, width, height);
    }
  };

  draw(0);

  const stream = canvas.captureStream(30);
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 7_000_000 });
  } catch {
    stream.getTracks().forEach((track) => track.stop());
    img.close();
    throw new Error("לא ניתן להפעיל את מקליט הווידאו בדפדפן הזה.");
  }

  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  recorder.start(250);

  const startedAt = performance.now();
  let cancelled = false;
  let lastPct = -1;

  await new Promise<void>((resolve) => {
    const tick = () => {
      if (opts.isCancelled?.()) {
        cancelled = true;
        resolve();
        return;
      }
      const t = Math.min(1, (performance.now() - startedAt) / opts.durationMs);
      draw(t);
      const pct = Math.round(t * 100);
      if (pct !== lastPct) {
        lastPct = pct;
        opts.onProgress?.(t);
      }
      if (t >= 1) {
        window.setTimeout(resolve, 250);
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  recorder.stop();
  await stopped;
  stream.getTracks().forEach((track) => track.stop());
  img.close();

  if (cancelled) throw new Error(CANCEL_MESSAGE);

  const blob = new Blob(chunks, { type: mime.split(";")[0] });
  if (blob.size === 0) throw new Error("יצירת הווידאו נכשלה. נסה שוב.");
  return { blob, mime: blob.type, width, height };
}
