"use client";

import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { ACCEPTED_FILES, type Upload } from "@/lib/edit";
import { ASPECTS, MOTIONS, STYLES, type Aspect, type Mode, type Motion } from "@/lib/prompt";
import { QUALITIES, qualityInfo, qualityName, quotaCost, sizeFor, type Quality } from "@/lib/quality";
import { ImageIcon, SparklesIcon, StopIcon, UploadIcon, VideoIcon, XIcon } from "./icons";

export type ComposerProps = {
  mode: Mode;
  onMode: (mode: Mode) => void;
  prompt: string;
  onPrompt: (value: string) => void;
  aspect: Aspect;
  onAspect: (aspect: Aspect) => void;
  style: string;
  onStyle: (style: string) => void;
  quality: Quality;
  onQuality: (quality: Quality) => void;
  motion: Motion;
  onMotion: (motion: Motion) => void;
  duration: number;
  onDuration: (value: number) => void;
  count: number;
  onCount: (value: number) => void;
  busy: boolean;
  onGenerate: () => void;
  onStop: () => void;
  hasKey: boolean;
  fastEngine: boolean;
  aiVideo: boolean;
  onAiVideo: (value: boolean) => void;
  canAnimate: boolean;
  upload: Upload | null;
  onFile: (file: File) => void;
  onRemoveUpload: () => void;
  editEngine: "free" | "puter";
  onEditEngine: (value: "free" | "puter") => void;
  /** The site has a free video engine that needs no sign-in. */
  freeVideo: boolean;
  videoEngine: "free" | "puter";
  onVideoEngine: (value: "free" | "puter") => void;
  /** The free video engine just turned a clip down. */
  offerPuter: boolean;
  videoEdit: "source" | "frame";
  onVideoEdit: (value: "source" | "frame") => void;
};

export default function Composer(props: ComposerProps) {
  const {
    mode,
    onMode,
    prompt,
    onPrompt,
    aspect,
    onAspect,
    style,
    onStyle,
    quality,
    onQuality,
    motion,
    onMotion,
    duration,
    onDuration,
    count,
    onCount,
    busy,
    onGenerate,
    onStop,
    hasKey,
    fastEngine,
    aiVideo,
    onAiVideo,
    canAnimate,
    upload,
    onFile,
    onRemoveUpload,
    editEngine,
    onEditEngine,
    freeVideo,
    videoEngine,
    onVideoEngine,
    offerPuter,
    videoEdit,
    onVideoEdit,
  } = props;

  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [thumb, setThumb] = useState("");
  useEffect(() => {
    if (!upload) return;
    const url = URL.createObjectURL(upload.still);
    setThumb(url);
    return () => {
      setThumb("");
      URL.revokeObjectURL(url);
    };
  }, [upload]);

  const takeFile = (files: FileList | null | undefined): boolean => {
    const file = files?.[0];
    if (!file || busy) return false;
    onFile(file);
    return true;
  };
  const handlePaste = (event: ClipboardEvent) => {
    if (takeFile(event.clipboardData?.files)) event.preventDefault();
  };
  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    takeFile(event.dataTransfer?.files);
  };

  const useAiVideo = mode === "video" && aiVideo;
  const blocked = !upload && mode === "video" && !useAiVideo && !canAnimate;

  const placeholder = upload
    ? upload.kind === "video"
      ? "מה לשנות בסרטון? למשל: תחליף את הרקע לחוף ים בשקיעה"
      : mode === "video"
        ? "מה יקרה בסרטון? למשל: האישה מסתובבת למצלמה ומחייכת"
        : "מה לשנות בתמונה? למשל: תוסיף משקפי שמש ותהפוך את השמיים לסגולים"
    : mode === "image"
      ? "תאר תמונה… למשל: שועל אדום בשלג בשעת שקיעה"
      : "תאר סצנה לסרטון… למשל: גלים נשברים על צוק בזריחה";

  const canPickEngine = fastEngine && upload?.kind === "image" && mode === "image";

  const canPickVideoEngine =
    freeVideo &&
    mode === "video" &&
    (upload ? upload.kind === "image" || (videoEdit === "frame" && fastEngine) : useAiVideo);

  /** Only the site's own Cloudflare engine draws in a chosen size. */
  const canPickQuality = fastEngine && mode === "image" && (!upload || (canPickEngine && editEngine === "free"));
  const picked = qualityInfo(quality);
  const shape = upload?.aspect ?? aspect;
  const wide = shape === "16:9" || shape === "9:16";
  let qualityHint = "";
  if (canPickQuality && quality !== "standard") {
    const cost = quotaCost(...sizeFor(shape, picked.render));
    // An uploaded picture keeps its own shape, so only its long side is known here.
    const size = upload ? `עד ${picked.output} פיקסלים בצד הארוך` : `${sizeFor(shape, picked.output).join("×")} פיקסלים`;
    qualityHint = `איכות ${picked.label}: ${size}. ${
      picked.output > picked.render ? "המודל יוצר ב-Full HD, והאתר מגדיל את התמונה בלי להוסיף פרטים חדשים. " : ""
    }כל תמונה כזו מנצלת מהמכסה היומית כמו ${cost} תמונות רגילות.`;
  }

  let hint: string;
  if (canPickEngine && editEngine === "free") {
    hint =
      "עריכה חינמית בלי התחברות, במכסה יומית משותפת לכל המבקרים. ההנחיות בעברית הופכות לפרומפט מקצועי באנגלית לפי התמונה. המודל מקבל עותק מוקטן, ולכן פרטים קטנים ופנים עלולים להשתנות. לדיוק גבוה יותר בחר Puter. התמונה נשלחת ל-Cloudflare.";
  } else if (canPickVideoEngine && videoEngine === "free") {
    hint = `וידאו AI חינמי בלי התחברות (מודל Agnes Video 2.5 Flash), במכסה משותפת לכל המבקרים. ${
      upload ? "כשהמנוע עמוס אפשר לעבור ל-Puter." : "כשהמנוע עמוס נוצר במקומו וידאו מונפש."
    } ${
      upload ? "התמונה וההנחיות נשלחות" : "התיאור נשלח"
    } ל-Agnes AI, שעשויה להשתמש בהם לאימון מודלים, אז אל תשלח תוכן פרטי.`;
  } else if (upload) {
    const cost =
      upload.kind === "video" && videoEdit === "source"
        ? "עריכת הסרטון עצמו (עד 10 שניות) היא בתשלום: Puter דורש יתרה של כ-4$, והמכסה החינמית לא מספיקה."
        : mode === "image"
          ? "המכסה החינמית של Puter, כ-1,000 נקודות בחודש, מספיקה לכ-4 עריכות תמונה."
          : upload.kind === "video"
            ? "המכסה החינמית של Puter, כ-1,000 נקודות בחודש, מספיקה לסרטון אחד כזה של 4 שניות (כ-840 נקודות)."
            : "המכסה החינמית של Puter, כ-1,000 נקודות בחודש, מספיקה לסרטון אחד של 4 שניות (כ-600 נקודות).";
    hint = `ההנחיות בעברית הופכות לפרומפט מקצועי באנגלית לפי הקובץ. ${cost} הקובץ נשלח ל-Puter ולספקי ה-AI שלו.`;
  } else if (mode === "image") {
    hint = fastEngine
      ? "מנוע מהיר: תמונות נוצרות בשניות דרך Cloudflare Workers AI (FLUX.1 schnell) במכסה חינמית של 10,000 נקודות ביום. אם המנוע לא זמין, התמונה נוצרת אוטומטית דרך Pollinations. כשאתה מחובר ל-Puter, התיאור בעברית מתורגם לאנגלית אוטומטית."
      : hasKey
        ? "מצב משופר: תמונות באיכות גבוהה יותר דרך Pollinations, בלי המתנה של 45 שניות."
        : "מצב חינמי ללא מפתח: תמונה חדשה מוכנה בערך כל 45 שניות. תיאור בעברית מתורגם לאנגלית אוטומטית.";
  } else if (useAiVideo) {
    hint = "וידאו AI אמיתי בחינם דרך Puter (מודל MiniMax H3 Lite). בפעם הראשונה תתבקש להתחבר לחשבון Puter חינמי. המכסה החינמית, כ-1,000 נקודות בחודש, מספיקה לסרטון אחד של 4 שניות (כ-600 נקודות). סרטון ארוך יותר עשוי להתקצר.";
  } else if (blocked) {
    hint = "הדפדפן הזה לא תומך ביצירת וידאו מונפש. נסה Chrome או Edge.";
  } else {
    hint = "וידאו מונפש מהתמונה: תנועת מצלמה קינמטית, בלי הגבלה ובלי עלות.";
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!busy) onGenerate();
    }
  };

  return (
    <section
      className={`composer ${dragging ? "dragging" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={handleDrop}
      onPaste={handlePaste}
    >
      {upload && (
        <div className="upload">
          {thumb && <img src={thumb} alt="" />}
          <div className="upload-text">
            <strong>{upload.kind === "video" ? "סרטון לעריכה" : "תמונה לעריכה"}</strong>
            <span dir="auto">
              {upload.name}
              {upload.seconds > 0 && ` · ${Math.max(1, Math.round(upload.seconds))} שנ׳`}
            </span>
          </div>
          <button type="button" className="icon-btn" aria-label="הסרת הקובץ" title="הסרת הקובץ" onClick={onRemoveUpload} disabled={busy}>
            <XIcon size={16} />
          </button>
        </div>
      )}
      <textarea
        className="prompt-input"
        value={prompt}
        onChange={(e) => onPrompt(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        rows={2}
        maxLength={1800}
        aria-label={upload ? "הנחיות עריכה" : "תיאור היצירה"}
      />

      <div className="controls">
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPTED_FILES}
          hidden
          onChange={(e) => {
            takeFile(e.target.files);
            e.target.value = "";
          }}
        />
        <button type="button" className="toggle-chip" onClick={() => fileInput.current?.click()} disabled={busy}>
          <UploadIcon size={14} /> {upload ? "החלף קובץ" : "העלה תמונה או וידאו"}
        </button>

        <div className="seg" role="tablist" aria-label="סוג מדיה">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "image"}
            className={mode === "image" ? "active" : ""}
            onClick={() => onMode("image")}
            disabled={upload?.kind === "video"}
          >
            <ImageIcon size={15} /> תמונה
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "video"}
            className={mode === "video" ? "active" : ""}
            onClick={() => onMode("video")}
          >
            <VideoIcon size={15} /> וידאו
          </button>
        </div>

        {!upload && (
          <div className="aspects" role="group" aria-label="יחס גובה־רוחב">
            {ASPECTS.map((a) => (
              <button
                key={a.id}
                type="button"
                title={a.label}
                aria-label={`יחס ${a.label}`}
                aria-pressed={aspect === a.id}
                className={`aspect-btn ${aspect === a.id ? "active" : ""}`}
                onClick={() => onAspect(a.id)}
              >
                <span className="ratio-icon" style={{ width: a.icon[0], height: a.icon[1] }} />
              </button>
            ))}
          </div>
        )}

        {canPickEngine && (
          <label className="field">
            <span className="field-label">מנוע</span>
            <select
              value={editEngine}
              onChange={(e) => onEditEngine(e.target.value as "free" | "puter")}
              aria-label="מנוע עריכת התמונה"
            >
              <option value="free">חינם · Cloudflare</option>
              <option value="puter">מדויק · Puter</option>
            </select>
          </label>
        )}

        {canPickVideoEngine && (
          <label className="field">
            <span className="field-label">מנוע</span>
            <select
              value={videoEngine}
              onChange={(e) => onVideoEngine(e.target.value as "free" | "puter")}
              aria-label="מנוע הסרטונים"
            >
              <option value="free">חינם · Agnes</option>
              <option value="puter">חשבון Puter</option>
            </select>
          </label>
        )}

        {upload?.kind === "video" && (
          <label className="field">
            <span className="field-label">שיטה</span>
            <select
              value={videoEdit}
              onChange={(e) => onVideoEdit(e.target.value as "source" | "frame")}
              aria-label="שיטת עריכת הסרטון"
            >
              <option value="source">עריכת הסרטון עצמו</option>
              <option value="frame">סרטון חדש מהפריים הראשון</option>
            </select>
          </label>
        )}

        <label className="field">
          <span className="field-label">סגנון</span>
          <select value={style} onChange={(e) => onStyle(e.target.value)} aria-label="סגנון">
            {STYLES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>

        {canPickQuality && (
          <label className="field">
            <span className="field-label">איכות</span>
            <select value={quality} onChange={(e) => onQuality(e.target.value as Quality)} aria-label="איכות התמונה">
              {QUALITIES.map((q) => (
                <option key={q.id} value={q.id}>
                  {qualityName(q.id, wide)}
                </option>
              ))}
            </select>
          </label>
        )}

        {!upload && mode === "video" && !useAiVideo && (
          <label className="field">
            <span className="field-label">תנועה</span>
            <select value={motion} onChange={(e) => onMotion(e.target.value as Motion)} aria-label="תנועת מצלמה">
              {MOTIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        )}

        {mode === "video" && !(upload?.kind === "video" && videoEdit === "source") && (
          <label className="field">
            <span className="field-label">אורך</span>
            <select value={duration} onChange={(e) => onDuration(Number(e.target.value))} aria-label="אורך הווידאו">
              {[4, 6, 8].map((d) => (
                <option key={d} value={d}>
                  {d} שנ׳
                </option>
              ))}
            </select>
          </label>
        )}

        {!upload && (
          <label className="field">
            <span className="field-label">כמות</span>
            <select value={count} onChange={(e) => onCount(Number(e.target.value))} aria-label="מספר יצירות">
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}

        {!upload && mode === "video" && (
          <button
            type="button"
            className={`toggle-chip ${aiVideo ? "active" : ""}`}
            aria-pressed={aiVideo}
            onClick={() => onAiVideo(!aiVideo)}
            title="וידאו אמיתי ממודל AI. כבוי = וידאו מונפש מיידי."
          >
            <SparklesIcon size={14} /> וידאו AI
          </button>
        )}

        {busy ? (
          <button type="button" className="gen-btn stop" onClick={onStop}>
            <StopIcon size={14} /> עצור
          </button>
        ) : (
          <button type="button" className="gen-btn" onClick={onGenerate} disabled={!prompt.trim() || blocked}>
            <SparklesIcon size={15} /> {!upload ? "צור" : upload.kind === "image" && mode === "video" ? "הנפש" : "ערוך"}
          </button>
        )}
      </div>

      {offerPuter && !busy && canPickVideoEngine && videoEngine === "free" && (
        <div className="offer" role="note">
          <span>המנוע החינמי לא זמין כרגע. אפשר ליצור את הסרטון עם חשבון Puter חינמי.</span>
          <button type="button" className="soft-btn" onClick={() => onVideoEngine("puter")}>
            עבור ל-Puter
          </button>
        </div>
      )}

      <p className="hint">{!upload && qualityHint ? qualityHint : `${qualityHint} ${hint}`.trim()}</p>
    </section>
  );
}
