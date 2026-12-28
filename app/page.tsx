"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Composer from "@/components/Composer";
import Gallery, { type GalleryEntry, type Working } from "@/components/Gallery";
import { DownloadIcon, FilmIcon, SparklesIcon, XIcon } from "@/components/icons";
import { CANCEL_MESSAGE, canRenderVideo, renderMotionVideo } from "@/lib/animate";
import { AiVideoError, generateAiVideo, toEnglishPrompt } from "@/lib/ai-video";
import { loadAll, removeItem, saveItem, type StoredItem } from "@/lib/db";
import { downloadItem } from "@/lib/download";
import { generateFreeVideo, isFreeVideoDown } from "@/lib/free-video";
import { editUpload, readUpload, type Upload } from "@/lib/edit";
import { ApiError, dataUrlToBlob, fitToAspect, requestImage, resizeImage } from "@/lib/generate-client";
import { buildPrompt, type Aspect, type Mode, type Motion } from "@/lib/prompt";
import { qualityInfo, sizeFor, type Quality } from "@/lib/quality";
import { knownEnglish, translateInBrowser } from "@/lib/translate";

type Status = { title: string; detail?: string; progress?: number };
type KeyInfo = { fastEngine?: boolean; freeVideo?: boolean; hasKey: boolean; imageModel: string } | null;

const SUGGESTIONS = [
  "חתול אסטרונאוט מרחף בתחנת חלל",
  "עיר ניאון בגשם, סייברפאנק",
  "שועל אדום בשלג בשעת שקיעה",
  "אי טרופי מלמעלה, מים צלולים",
  "רכב ספורט עתידני ברחוב טוקיו",
  "דיוקן קינמטי של מטייל בהרים",
];

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

function newId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch {
    /* ignore */
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function Page() {
  const [mode, setMode] = useState<Mode>("image");
  const [prompt, setPrompt] = useState("");
  const [aspect, setAspect] = useState<Aspect>("16:9");
  const [style, setStyle] = useState("none");
  const [motion, setMotion] = useState<Motion>("auto");
  const [duration, setDuration] = useState(6);
  const [count, setCount] = useState(1);
  const [aiVideo, setAiVideo] = useState(true);
  const [info, setInfo] = useState<KeyInfo>(null);
  const [items, setItems] = useState<GalleryEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [workingAspect, setWorkingAspect] = useState<Aspect>("16:9");
  const [view, setView] = useState<GalleryEntry | null>(null);
  const [toast, setToast] = useState<{ id: number; msg: string } | null>(null);
  const [canAnimate, setCanAnimate] = useState(true);
  const [quality, setQuality] = useState<Quality>("standard");
  const [upload, setUpload] = useState<Upload | null>(null);
  const [editEngine, setEditEngine] = useState<"free" | "puter">("free");
  const [videoEngine, setVideoEngine] = useState<"free" | "puter">("free");
  /** Offers Puter after the free video engine turned a clip down. */
  const [offerPuter, setOfferPuter] = useState(false);
  const [videoEdit, setVideoEdit] = useState<"source" | "frame">("source");

  const busyRef = useRef(false);
  const cancelRef = useRef(false);
  /** Timestamp until which the free image service will refuse new images. */
  const freeCooldownRef = useRef(0);
  const toastTimer = useRef<number | null>(null);
  const itemsRef = useRef<GalleryEntry[]>([]);
  itemsRef.current = items;

  const hasKey = Boolean(info?.hasKey);
  const fastEngine = Boolean(info?.fastEngine);
  const freeVideo = Boolean(info?.freeVideo);

  useEffect(() => {
    setCanAnimate(canRenderVideo());
    let alive = true;
    fetch("/api/status")
      .then((r) => r.json())
      .then((data) => {
        if (alive && data?.ok) setInfo(data as KeyInfo);
      })
      .catch(() => {
        /* offline: stay in free mode */
      });
    loadAll()
      .then((stored) => {
        if (!alive) return;
        setItems(stored.map((item) => ({ ...item, url: URL.createObjectURL(item.blob) })));
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      alive = false;
      itemsRef.current.forEach((item) => URL.revokeObjectURL(item.url));
    };
  }, []);

  useEffect(() => {
    if (!view) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setView(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view]);

  const showToast = useCallback((msg: string) => {
    setToast({ id: Date.now(), msg });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 6500);
  }, []);

  const addItem = useCallback(
    async (data: Omit<StoredItem, "id" | "createdAt">) => {
      const item: StoredItem = { ...data, id: newId(), createdAt: Date.now() };
      const url = URL.createObjectURL(item.blob);
      setItems((prev) => [{ ...item, url }, ...prev]);
      const saved = await saveItem(item);
      if (!saved) showToast("האחסון המקומי מלא או חסום — הקובץ לא יישמר אחרי רענון הדף.");
    },
    [showToast],
  );

  const handleDelete = useCallback(async (id: string) => {
    const target = itemsRef.current.find((i) => i.id === id);
    if (target) URL.revokeObjectURL(target.url);
    setItems((prev) => prev.filter((i) => i.id !== id));
    setView((v) => (v && v.id === id ? null : v));
    await removeItem(id);
  }, []);

  /** Waits while the free image service is in its 45 second window. Returns false when cancelled. */
  const waitForFreeQuota = useCallback(async (title: string): Promise<boolean> => {
    for (;;) {
      const remaining = freeCooldownRef.current - Date.now();
      if (remaining <= 50) return true;
      if (cancelRef.current) return false;
      setStatus({
        title,
        detail: `ממתין למכסת השימוש החינמית: ${Math.ceil(remaining / 1000)} שניות`,
      });
      await sleep(Math.min(250, remaining));
    }
  }, []);

  const generateImageOnce = useCallback(
    async (text: string, aspectValue: Aspect, styleId: string, seed: number, title: string, wanted: Quality = "standard") => {
      // Translates with Puter when signed in; otherwise the server translates a Hebrew prompt.
      let promptText = knownEnglish(text) ?? (await toEnglishPrompt(text));
      let translateTried = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const ok = await waitForFreeQuota(title);
        if (!ok) throw new ApiError(CANCEL_MESSAGE, "CANCELLED");
        setStatus({ title, detail: wanted === "standard" ? "יוצר את התמונה…" : `יוצר את התמונה באיכות ${qualityInfo(wanted).label}…` });
        try {
          const result = await requestImage({ prompt: promptText, aspect: aspectValue, style: styleId, seed, quality: wanted });
          // An image from the server leaves the visitor's own allowance untouched, so no wait.
          if (result.provider === "visitor") {
            freeCooldownRef.current = Date.now() + 46_000;
          }
          return result;
        } catch (err) {
          if (err instanceof ApiError && err.code === "TRANSLATE" && !translateTried) {
            translateTried = true;
            setStatus({ title, detail: "מתרגם את התיאור לאנגלית…" });
            const english = await translateInBrowser(text, async (seconds) => {
              for (let left = seconds + 1; left > 0; left--) {
                if (cancelRef.current) return false;
                setStatus({ title, detail: `ממתין לתרגום החינמי: ${left} שניות` });
                await sleep(1000);
              }
              return !cancelRef.current;
            });
            if (cancelRef.current) throw new ApiError(CANCEL_MESSAGE, "CANCELLED");
            if (!english) throw err;
            promptText = english;
            attempt--;
            continue;
          }
          if (err instanceof ApiError && err.code === "RATE_LIMIT" && attempt < 2) {
            const seconds = Math.max(err.retryAfter || 45, 5);
            freeCooldownRef.current = Date.now() + seconds * 1000 + 500;
            continue;
          }
          if (err instanceof ApiError && err.code === "BUSY" && attempt < 2) {
            freeCooldownRef.current = Date.now() + (err.retryAfter || 6) * 1000;
            continue;
          }
          throw err;
        }
      }
      throw new ApiError("המכסה החינמית עמוסה כרגע. נסה שוב בעוד רגע.", "RATE_LIMIT");
    },
    [waitForFreeQuota],
  );

  const runAiVideo = useCallback(
    async (text: string, aspectValue: Aspect, styleId: string, title: string, imageBlob?: Blob): Promise<boolean> => {
      const free = freeVideo && videoEngine === "free";
      setStatus({
        title,
        detail: imageBlob
          ? "המודל מנפיש את התמונה עם AI. זה יכול לקחת כמה דקות…"
          : "המודל יוצר וידאו AI. זה יכול לקחת כמה דקות…",
      });
      try {
        const result = free
          ? await generateFreeVideo({
              instruction: text,
              style: styleId,
              aspect: aspectValue,
              seconds: duration,
              image: imageBlob,
              onStep: (detail, progress) => setStatus({ title, detail, progress }),
              isCancelled: () => cancelRef.current,
            })
          : {
              ...(await generateAiVideo({
                prompt: buildPrompt(text, styleId),
                aspect: aspectValue,
                seconds: duration,
                image: imageBlob,
              })),
              professionalPrompt: undefined,
            };
        if (cancelRef.current) return true;
        await addItem({
          kind: "video",
          prompt: text,
          aspect: aspectValue,
          style: styleId,
          blob: result.blob,
          mime: result.mime,
          aiVideo: true,
          professionalPrompt: result.professionalPrompt,
          durationMs: duration * 1000,
        });
        return true;
      } catch (err) {
        if (cancelRef.current) return true;
        if (free && isFreeVideoDown(err)) setOfferPuter(true);
        const reason = err instanceof AiVideoError ? err.message : "יצירת הווידאו ב-AI נכשלה.";
        showToast(`${reason} נוצר וידאו מונפש במקום.`);
        return false;
      }
    },
    [addItem, duration, freeVideo, showToast, videoEngine],
  );

  const animateImage = useCallback(
    async (imageBlob: Blob, text: string, aspectValue: Aspect, styleId: string) => {
      if (busyRef.current) return;
      if (!aiVideo && !canRenderVideo()) {
        showToast("הדפדפן הזה לא תומך ביצירת וידאו. נסה Chrome או Edge.");
        return;
      }
      busyRef.current = true;
      cancelRef.current = false;
      setBusy(true);
      setWorkingAspect(aspectValue);
      try {
        if (aiVideo) {
          const done = await runAiVideo(text, aspectValue, styleId, "יוצר וידאו AI", imageBlob);
          if (done) return;
        }
        if (!canRenderVideo()) {
          showToast("הדפדפן הזה לא תומך ביצירת וידאו מונפש. נסה Chrome או Edge.");
          return;
        }
        setStatus({ title: "יוצר וידאו מונפש", detail: "מנפיש את התמונה…", progress: 0 });
        const result = await renderMotionVideo({
          image: imageBlob,
          aspect: aspectValue,
          durationMs: duration * 1000,
          motion,
          onProgress: (t) =>
            setStatus({ title: "יוצר וידאו מונפש", detail: "מנפיש את התמונה…", progress: Math.round(t * 100) }),
          isCancelled: () => cancelRef.current,
        });
        await addItem({
          kind: "video",
          prompt: text,
          aspect: aspectValue,
          style: styleId,
          blob: result.blob,
          mime: result.mime,
          motion,
          durationMs: duration * 1000,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "יצירת הווידאו נכשלה.";
        if (message !== CANCEL_MESSAGE) showToast(message);
      } finally {
        busyRef.current = false;
        setBusy(false);
        setStatus(null);
      }
    },
    [addItem, aiVideo, duration, motion, runAiVideo, showToast],
  );

  const handleFile = async (file: File) => {
    if (busyRef.current) return;
    try {
      const next = await readUpload(file);
      setUpload(next);
      setMode(next.kind);
    } catch (err) {
      showToast(err instanceof Error && err.message ? err.message : "לא ניתן לקרוא את הקובץ.");
    }
  };

  /** Continues from something in the gallery, the same way as from an uploaded file. */
  const handleEditItem = async (item: GalleryEntry) => {
    const type = (item.mime || item.blob.type).split(";")[0];
    await handleFile(new File([item.blob], item.prompt.slice(0, 60), { type }));
    setPrompt("");
    window.scrollTo({ top: 0, behavior: "smooth" });
    document.querySelector<HTMLTextAreaElement>(".prompt-input")?.focus({ preventScroll: true });
  };

  const handleEdit = async (source: Upload, text: string) => {
    busyRef.current = true;
    cancelRef.current = false;
    setBusy(true);
    setWorkingAspect(source.aspect);
    const output = source.kind === "video" ? "video" : mode;
    const title = source.kind === "video" ? "עורך וידאו" : output === "image" ? "עורך תמונה" : "מנפיש תמונה";
    // The services cannot be interrupted, so "stop" frees the screen and drops the late result.
    const stopped = { value: false };
    try {
      const work = editUpload({
        upload: source,
        instruction: text,
        style,
        output,
        videoMode: videoEdit,
        seconds: duration,
        engine: fastEngine ? editEngine : "puter",
        quality,
        // A new clip from an uploaded clip starts with a free edit of its first frame.
        videoEngine: freeVideo && (source.kind === "image" || fastEngine) ? videoEngine : "puter",
        onStep: (detail, progress) => {
          if (!stopped.value) setStatus({ title, detail, progress });
        },
        isCancelled: () => stopped.value,
      });
      work.catch(() => {
        /* reported below unless the user stopped */
      });
      const cancelled = (async () => {
        while (!cancelRef.current && busyRef.current) await sleep(200);
        return null;
      })();
      const result = await Promise.race([work, cancelled]);
      if (!result) return;
      await addItem({
        kind: output,
        prompt: text,
        aspect: source.aspect,
        style,
        blob: result.blob,
        mime: result.mime,
        aiVideo: output === "video",
        edited: true,
        professionalPrompt: result.professionalPrompt,
        quality: result.size && quality,
        size: result.size,
      });
    } catch (err) {
      if (output === "video" && freeVideo && videoEngine === "free" && isFreeVideoDown(err)) setOfferPuter(true);
      showToast(err instanceof Error && err.message ? err.message : "העריכה נכשלה. נסה שוב.");
    } finally {
      stopped.value = true;
      busyRef.current = false;
      setBusy(false);
      setStatus(null);
    }
  };

  const handleGenerate = async () => {
    const text = prompt.trim();
    if (!text || busyRef.current) return;
    if (upload) return handleEdit(upload, text);

    const useAiVideo = mode === "video" && aiVideo;
    if (mode === "video" && !useAiVideo && !canRenderVideo()) {
      showToast("הדפדפן הזה לא תומך ביצירת וידאו מונפש. נסה Chrome או Edge.");
      return;
    }

    busyRef.current = true;
    cancelRef.current = false;
    setBusy(true);
    setWorkingAspect(aspect);

    try {
      for (let i = 0; i < count; i++) {
        if (cancelRef.current) break;
        const seed = Math.floor(Math.random() * 1_000_000_000);
        const step = count > 1 ? ` ${i + 1} מתוך ${count}` : "";

        if (mode === "image") {
          const result = await generateImageOnce(text, aspect, style, seed, `יוצר תמונה${step}`, fastEngine ? quality : "standard");
          if (cancelRef.current) break;
          let blob = await dataUrlToBlob(result.dataUrl);
          let size: [number, number] | undefined;
          if (result.sized) ({ blob, size } = await resizeImage(blob, ...sizeFor(aspect, qualityInfo(quality).output)));
          else blob = await fitToAspect(blob, aspect);
          if (fastEngine && quality !== "standard" && !size) {
            showToast("האיכות הגבוהה לא זמינה כרגע, אז התמונה נוצרה באיכות רגילה.");
          }
          await addItem({
            kind: "image",
            prompt: text,
            aspect,
            style,
            blob,
            mime: blob.type || "image/jpeg",
            seed: result.seed,
            quality: size && quality,
            size,
          });
          continue;
        }

        if (useAiVideo) {
          const done = await runAiVideo(text, aspect, style, `יוצר וידאו${step}`);
          if (done || cancelRef.current) continue;
          if (!canRenderVideo()) {
            showToast("הדפדפן הזה לא תומך ביצירת וידאו מונפש. נסה Chrome או Edge.");
            break;
          }
        }

        const result = await generateImageOnce(text, aspect, style, seed, `יוצר וידאו${step} · שלב 1 מתוך 2`);
        if (cancelRef.current) break;
        const imageBlob = await fitToAspect(await dataUrlToBlob(result.dataUrl), aspect);
        setStatus({ title: `יוצר וידאו${step} · שלב 2 מתוך 2`, detail: "מנפיש את התמונה…", progress: 0 });
        const video = await renderMotionVideo({
          image: imageBlob,
          aspect,
          durationMs: duration * 1000,
          motion,
          onProgress: (t) =>
            setStatus({ title: `יוצר וידאו${step} · שלב 2 מתוך 2`, detail: "מנפיש את התמונה…", progress: Math.round(t * 100) }),
          isCancelled: () => cancelRef.current,
        });
        await addItem({
          kind: "video",
          prompt: text,
          aspect,
          style,
          blob: video.blob,
          mime: video.mime,
          motion,
          durationMs: duration * 1000,
        });
      }
    } catch (err) {
      const isCancel = err instanceof ApiError ? err.code === "CANCELLED" : err instanceof Error && err.message === CANCEL_MESSAGE;
      if (!isCancel) {
        showToast(err instanceof Error && err.message ? err.message : "משהו השתבש. נסה שוב.");
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
      setStatus(null);
    }
  };

  const handleStop = () => {
    cancelRef.current = true;
  };

  const working: Working | null = busy
    ? {
        aspect: workingAspect,
        title: status?.title ?? "יוצר…",
        detail: status?.detail,
        progress: status?.progress,
      }
    : null;

  return (
    <div className="shell">
      <header className="header">
        <div className="brand">
          <span className="brand-mark">
            <SparklesIcon size={18} />
          </span>
          <span className="brand-name">Imagine Studio</span>
          <span className="brand-tag">בסגנון Grok</span>
        </div>
        <div className={`mode-pill ${fastEngine || hasKey ? "on" : ""}`}>
          <span className="dot" />
          {info === null
            ? "בודק חיבור…"
            : fastEngine
              ? "מנוע מהיר · Cloudflare"
              : hasKey
                ? "מצב משופר · מפתח מחובר"
                : "מצב חינמי · ללא מפתח"}
        </div>
      </header>

      <main className="main">
        {items.length === 0 && !busy && (
          <section className="hero">
            <h1>מה תיצור היום?</h1>
            <p>תמונות וסרטונים מפרומפט אחד, או עריכה של תמונה וסרטון שלך לפי הנחיות בעברית.</p>
          </section>
        )}

        <Composer
          mode={mode}
          onMode={setMode}
          prompt={prompt}
          onPrompt={setPrompt}
          aspect={aspect}
          onAspect={setAspect}
          style={style}
          onStyle={setStyle}
          quality={quality}
          onQuality={setQuality}
          motion={motion}
          onMotion={setMotion}
          duration={duration}
          onDuration={setDuration}
          count={count}
          onCount={setCount}
          busy={busy}
          onGenerate={handleGenerate}
          onStop={handleStop}
          hasKey={hasKey}
          fastEngine={fastEngine}
          aiVideo={aiVideo}
          onAiVideo={setAiVideo}
          canAnimate={canAnimate}
          upload={upload}
          onFile={handleFile}
          onRemoveUpload={() => setUpload(null)}
          editEngine={editEngine}
          onEditEngine={setEditEngine}
          freeVideo={freeVideo}
          videoEngine={videoEngine}
          onVideoEngine={(value) => {
            setVideoEngine(value);
            setOfferPuter(false);
          }}
          offerPuter={offerPuter}
          videoEdit={videoEdit}
          onVideoEdit={setVideoEdit}
        />

        {!upload && (
          <div className="suggestions">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" className="chip-s" onClick={() => setPrompt(s)}>
                {s}
              </button>
            ))}
          </div>
        )}

        <Gallery
          items={items}
          working={working}
          onDelete={handleDelete}
          onOpen={setView}
          onAnimate={(item) => animateImage(item.blob, item.prompt, item.aspect, item.style)}
          onEdit={handleEditItem}
          canAnimate={canAnimate && !busy}
          busy={busy}
        />
      </main>

      {toast && (
        <div className="toast" key={toast.id} role="status">
          {toast.msg}
        </div>
      )}

      {view && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label="תצוגת מדיה" onClick={() => setView(null)}>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="lb-close" aria-label="סגירה" onClick={() => setView(null)}>
              <XIcon size={18} />
            </button>
            <div className="lb-media">
              {view.kind === "image" ? (
                <img src={view.url} alt={view.prompt} />
              ) : (
                <video src={view.url} controls autoPlay loop playsInline />
              )}
            </div>
            <div className="lb-bar">
              <div className="lb-text">
                <p>{view.prompt}</p>
                {view.professionalPrompt && (
                  <details>
                    <summary>הפרומפט המקצועי</summary>
                    <p dir="ltr">{view.professionalPrompt}</p>
                  </details>
                )}
              </div>
              <div className="lb-actions">
                {view.kind === "image" && canAnimate && (
                  <button
                    type="button"
                    className="soft-btn"
                    onClick={() => {
                      const target = view;
                      setView(null);
                      animateImage(target.blob, target.prompt, target.aspect, target.style);
                    }}
                  >
                    <FilmIcon size={16} /> הנפש לסרטון
                  </button>
                )}
                <button type="button" className="soft-btn" onClick={() => downloadItem(view)}>
                  <DownloadIcon size={16} /> הורדה
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
