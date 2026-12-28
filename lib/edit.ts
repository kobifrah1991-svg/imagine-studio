import {
  AiVideoError,
  collectClip,
  creditsLeft,
  ensurePuterSignIn,
  fundsError,
  generateAiVideo,
  MIN_CLIP_CREDITS,
  newClipPath,
  readRemote,
  replyText,
  toAiVideoError,
  type Puter,
} from "./ai-video";
import { generateFreeVideo } from "./free-video";
import { KEEP, promptRequest, usablePrompt, type Task } from "./edit-prompt";
import { resizeImage } from "./generate-client";
import { ASPECTS, buildPrompt, type Aspect } from "./prompt";
import { qualityInfo, type Quality } from "./quality";
import { translateInBrowser } from "./translate";

/** Edits a still image and follows the instruction closely; about $0.03 an image. */
const IMAGE_EDIT_MODEL = "gemini-nano-banana-2.1";
/** Edits the uploaded clip itself. Puter holds about $3.63 before it starts. */
const VIDEO_EDIT_MODEL = "gemini-omni-1.2-flash";
/** One image edit in Puter credits, as charged. */
const IMAGE_EDIT_CREDITS = 240;
const PROMPT_MODEL = "gpt-5-nano";
const PROMPT_TIMEOUT_MS = 25_000;

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_VIDEO_BYTES = 32 * 1024 * 1024;
export const MAX_VIDEO_SECONDS = 10;
const IMAGE_SIDE = 1536;
const PREVIEW_SIDE = 768;
/** The free model takes pictures under 512x512. */
const FREE_INPUT_SIDE = 511;

/** The user's request went into the frame itself, so the clip only needs motion. */
const FRAME_MOTION =
  "Bring this frame to life with natural, realistic motion that fits the scene. Keep the subject, look and framing steady.";

export const ACCEPTED_FILES = "image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm";

export type Upload = {
  kind: "image" | "video";
  name: string;
  /** The file sent to the model: the image (scaled down when large) or the original clip. */
  blob: Blob;
  /** The image itself, or the first frame of the clip. */
  still: Blob;
  aspect: Aspect;
  portrait: boolean;
  /** Clip length; 0 for an image. */
  seconds: number;
};

export type EditResult = { blob: Blob; mime: string; professionalPrompt: string; size?: [number, number] };

function nearestAspect(width: number, height: number): Aspect {
  const ratio = Math.log(width / height);
  const distance = ([w, h]: [number, number]) => Math.abs(Math.log(w / h) - ratio);
  return ASPECTS.reduce((best, a) => (distance(a.free) < distance(best.free) ? a : best)).id;
}

async function drawScaled(source: CanvasImageSource, width: number, height: number, side: number, type: string): Promise<Blob> {
  const scale = Math.min(1, side / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new AiVideoError("הדפדפן לא הצליח לקרוא את הקובץ.", "BAD_INPUT");
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.93));
  if (!blob?.size) throw new AiVideoError("הדפדפן לא הצליח לקרוא את הקובץ.", "BAD_INPUT");
  return blob;
}

async function readImage(file: File): Promise<Upload> {
  if (file.size > MAX_IMAGE_BYTES) throw new AiVideoError("התמונה גדולה מדי. אפשר להעלות עד 25MB.", "BAD_INPUT");
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new AiVideoError("לא ניתן לפתוח את התמונה. נסה קובץ JPG, PNG או WebP.", "BAD_INPUT");
  }
  try {
    // Redrawing also applies the phone's rotation and drops location details from the photo.
    const blob = await drawScaled(bmp, bmp.width, bmp.height, IMAGE_SIDE, file.type);
    return {
      kind: "image",
      name: file.name,
      blob,
      still: blob,
      aspect: nearestAspect(bmp.width, bmp.height),
      portrait: bmp.height > bmp.width,
      seconds: 0,
    };
  } finally {
    bmp.close();
  }
}

function once(video: HTMLVideoElement, event: string, timeoutMs = 15_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new AiVideoError("לא ניתן לפתוח את הסרטון. נסה קובץ MP4 או WebM.", "BAD_INPUT"));
    const timer = window.setTimeout(fail, timeoutMs);
    video.addEventListener(event, () => (window.clearTimeout(timer), resolve()), { once: true });
    video.addEventListener("error", () => (window.clearTimeout(timer), fail()), { once: true });
  });
}

async function readVideo(file: File): Promise<Upload> {
  if (file.size > MAX_VIDEO_BYTES) throw new AiVideoError("הסרטון גדול מדי. אפשר להעלות עד 32MB.", "BAD_INPUT");
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  try {
    const loaded = once(video, "loadeddata");
    video.src = url;
    await loaded;
    if (!Number.isFinite(video.duration)) {
      // Clips recorded in a browser carry no length until they are read to the end.
      const known = once(video, "seeked");
      video.currentTime = 1e7;
      await known;
    }
    const seconds = Number.isFinite(video.duration) ? video.duration : video.currentTime;
    const back = once(video, "seeked");
    video.currentTime = Math.min(0.05, seconds / 2);
    await back;
    const { videoWidth: width, videoHeight: height } = video;
    if (!width || !height) throw new AiVideoError("בקובץ הזה אין תמונת וידאו.", "BAD_INPUT");
    return {
      kind: "video",
      name: file.name,
      blob: file,
      still: await drawScaled(video, width, height, IMAGE_SIDE, "image/jpeg"),
      aspect: nearestAspect(width, height),
      portrait: height > width,
      seconds,
    };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** Checks a picked file and prepares it for editing. Throws a message the user can act on. */
export async function readUpload(file: File): Promise<Upload> {
  const type = file.type.split(";")[0];
  if (!ACCEPTED_FILES.split(",").includes(type)) {
    throw new AiVideoError("אפשר להעלות תמונה (JPG, PNG, WebP) או סרטון (MP4, MOV, WebM).", "BAD_INPUT");
  }
  return type.startsWith("video/") ? readVideo(file) : readImage(file);
}

/**
 * Turns the user's instruction (Hebrew or English) into a professional English prompt,
 * written after looking at the uploaded picture. Falls back to a plain translation.
 */
async function professionalPrompt(puter: Puter, instruction: string, upload: Upload, task: Task): Promise<string> {
  const request = promptRequest(instruction, task);

  let timer = 0;
  try {
    const bmp = await createImageBitmap(upload.still);
    const small = await drawScaled(bmp, bmp.width, bmp.height, PREVIEW_SIDE, "image/jpeg");
    bmp.close();
    const reply = await Promise.race([
      puter.ai!.chat!(request, new File([small], "reference.jpg", { type: "image/jpeg" }), false, { model: PROMPT_MODEL }),
      new Promise<null>((resolve) => {
        timer = window.setTimeout(() => resolve(null), PROMPT_TIMEOUT_MS);
      }),
    ]);
    const text = replyText(reply);
    if (usablePrompt(text)) return text;
  } catch {
    /* fall back to a plain translation */
  } finally {
    window.clearTimeout(timer);
  }

  const english = await translateInBrowser(instruction, async () => false).catch(() => null);
  if (!english) throw new AiVideoError("תרגום ההנחיות לאנגלית לא הצליח כרגע. נסה שוב בעוד רגע.", "TRANSLATE");
  return KEEP[task] + english;
}

async function editError(err: unknown, what: "image" | "video", puter: Puter): Promise<AiVideoError> {
  const error = toAiVideoError(err);
  if (error.code === "insufficient_funds") {
    return what === "image"
      ? fundsError(`לעריכת תמונה נדרשות כ-${IMAGE_EDIT_CREDITS}`, await creditsLeft(puter))
      : new AiVideoError(
          "עריכת הסרטון עצמו דורשת יתרה בתשלום של כ-4$ בחשבון Puter. אפשר לבחור במקום זה \"סרטון חדש מהפריים הראשון\".",
          "insufficient_funds",
        );
  }
  if (what === "image" && error.message.includes("וידאו")) {
    return new AiVideoError("עריכת התמונה נכשלה. נסה שוב, או נסח את הבקשה אחרת.", error.code);
  }
  return error;
}

async function runImageEdit(puter: Puter, image: Blob, prompt: string): Promise<Blob> {
  if (!puter.ai?.txt2img) throw new AiVideoError("שירות העריכה (Puter) לא נטען. רענן את הדף ונסה שוב.", "UNAVAILABLE");
  try {
    const result = await puter.ai.txt2img({ prompt, model: IMAGE_EDIT_MODEL, input_image: image });
    const src = typeof result === "string" ? result : (result?.src ?? "");
    const blob = src ? await readRemote(src, puter) : null;
    if (!blob?.size) throw new AiVideoError("לא התקבלה תמונה מהמודל. נסה שוב.", "EMPTY");
    return blob;
  } catch (err) {
    throw await editError(err, "image", puter);
  }
}

async function runVideoEdit(puter: Puter, upload: Upload, prompt: string): Promise<{ blob: Blob; mime: string }> {
  const path = newClipPath();
  try {
    const result = await puter.ai!.txt2vid!({
      model: VIDEO_EDIT_MODEL,
      prompt: prompt.slice(0, 4000),
      inputVideo: upload.blob,
      size: upload.portrait ? "720x1280" : "1280x720",
      puter_output_path: path,
    });
    return await collectClip(puter, result, path);
  } catch (err) {
    throw await editError(err, "video", puter);
  }
}

/** Edits an image on the site's own free daily allowance, without a sign-in. */
async function runFreeImageEdit(
  upload: Upload,
  instruction: string,
  style: string,
  quality: Quality = "standard",
): Promise<EditResult> {
  const { render, output } = qualityInfo(quality);
  const bmp = await createImageBitmap(upload.blob);
  const form = new FormData();
  try {
    const scale = render / Math.max(bmp.width, bmp.height);
    form.append("image", await drawScaled(bmp, bmp.width, bmp.height, FREE_INPUT_SIDE, "image/jpeg"), "image.jpg");
    form.append("width", String(Math.round(bmp.width * scale)));
    form.append("height", String(Math.round(bmp.height * scale)));
  } finally {
    bmp.close();
  }
  form.append("instruction", instruction);
  form.append("style", style);

  type Reply = { ok?: boolean; code?: string; message?: string; dataUrl?: string; prompt?: string };
  let reply: Reply | null = null;
  try {
    const res = await fetch("/api/edit", { method: "POST", body: form, signal: AbortSignal.timeout(118_000) });
    reply = (await res.json()) as Reply;
  } catch {
    /* reported below */
  }
  if (!reply?.ok || !reply.dataUrl) {
    throw new AiVideoError(reply?.message || "העריכה החינמית לא ענתה. בדוק את החיבור ונסה שוב.", reply?.code || "UPSTREAM");
  }
  const blob = await (await fetch(reply.dataUrl)).blob();
  const professionalPrompt = reply.prompt ?? "";
  if (quality === "standard") return { blob, mime: blob.type, professionalPrompt };
  const done = await resizeImage(blob, output);
  return { blob: done.blob, mime: done.blob.type, size: done.size, professionalPrompt };
}

export type EditOptions = {
  upload: Upload;
  instruction: string;
  style: string;
  output: "image" | "video";
  /** For an uploaded clip: change the clip itself, or make a new one from its edited first frame. */
  videoMode: "source" | "frame";
  seconds: number;
  /** Image edits only: the site's free allowance, or the visitor's Puter account. */
  engine: "free" | "puter";
  /** Free image edits only. */
  quality: Quality;
  /** New clips only: the site's free allowance, or the visitor's Puter account. */
  videoEngine: "free" | "puter";
  onStep: (detail: string, progress?: number) => void;
  isCancelled: () => boolean;
};

/** Edits the uploaded image or clip as the user asked. Returns null when cancelled. */
export async function editUpload(opts: EditOptions): Promise<EditResult | null> {
  const { upload, output, onStep, isCancelled } = opts;
  if (upload.kind === "video" && opts.videoMode === "source" && upload.seconds > MAX_VIDEO_SECONDS + 0.2) {
    throw new AiVideoError(
      `אפשר לערוך סרטון עד ${MAX_VIDEO_SECONDS} שניות, והסרטון הזה באורך ${Math.round(upload.seconds)}. קצר אותו ונסה שוב.`,
      "BAD_INPUT",
    );
  }

  if (output === "image" && opts.engine === "free") {
    onStep("כותב פרומפט מקצועי ועורך את התמונה…");
    const result = await runFreeImageEdit(upload, opts.instruction, opts.style, opts.quality);
    return isCancelled() ? null : result;
  }

  if (output === "video" && opts.videoEngine === "free" && !(upload.kind === "video" && opts.videoMode === "source")) {
    let start = upload.still;
    let instruction = opts.instruction;
    let style = opts.style;
    let edited = "";
    if (upload.kind === "video") {
      onStep("עורך את הפריים הראשון…");
      const frame = await runFreeImageEdit({ ...upload, blob: upload.still }, instruction, style);
      if (isCancelled()) return null;
      start = frame.blob;
      edited = frame.professionalPrompt;
      instruction = FRAME_MOTION;
      style = "none";
    }
    const clip = await generateFreeVideo({
      instruction,
      style,
      aspect: upload.aspect,
      seconds: opts.seconds,
      image: start,
      onStep,
      isCancelled,
    });
    return { ...clip, professionalPrompt: edited || clip.professionalPrompt };
  }

  onStep("מתחבר ל-Puter…");
  const puter = await ensurePuterSignIn();
  if (isCancelled()) return null;

  const task: Task = output === "image" ? "edit-image" : upload.kind === "image" ? "animate" : "edit-video";
  const fromFrame = task === "edit-video" && opts.videoMode === "frame";
  if (fromFrame) {
    // Two paid steps: do not spend credits on the frame when the clip cannot follow.
    const need = IMAGE_EDIT_CREDITS + MIN_CLIP_CREDITS;
    const left = await creditsLeft(puter);
    if (left !== null && left < need) throw fundsError(`לסרטון חדש מהפריים הראשון נדרשות כ-${need}`, left);
    if (isCancelled()) return null;
  }
  onStep("כותב פרומפט מקצועי לפי ההנחיות והקובץ…");
  const instruction = buildPrompt(opts.instruction, opts.style);
  const prompt = await professionalPrompt(puter, instruction, upload, fromFrame ? "edit-image" : task);
  if (isCancelled()) return null;

  if (task === "edit-image") {
    onStep("עורך את התמונה…");
    const blob = await runImageEdit(puter, upload.blob, prompt);
    return { blob, mime: blob.type || "image/png", professionalPrompt: prompt };
  }

  if (task === "edit-video" && !fromFrame) {
    onStep("עורך את הסרטון. זה יכול לקחת כמה דקות…");
    return { ...(await runVideoEdit(puter, upload, prompt)), professionalPrompt: prompt };
  }

  let start = upload.still;
  let motion = prompt;
  if (fromFrame) {
    onStep("עורך את הפריים הראשון…");
    start = await runImageEdit(puter, upload.still, prompt);
    if (isCancelled()) return null;
    motion = FRAME_MOTION;
  }
  onStep("יוצר את הסרטון. זה יכול לקחת כמה דקות…");
  const clip = await generateAiVideo({ prompt: motion, aspect: upload.aspect, seconds: opts.seconds, image: start });
  return { ...clip, professionalPrompt: prompt };
}
