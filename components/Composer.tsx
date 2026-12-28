"use client";

import type { KeyboardEvent } from "react";
import { ASPECTS, MOTIONS, STYLES, type Aspect, type Mode, type Motion } from "@/lib/prompt";
import { ImageIcon, SparklesIcon, StopIcon, VideoIcon } from "./icons";

export type ComposerProps = {
  mode: Mode;
  onMode: (mode: Mode) => void;
  prompt: string;
  onPrompt: (value: string) => void;
  aspect: Aspect;
  onAspect: (aspect: Aspect) => void;
  style: string;
  onStyle: (style: string) => void;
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
  } = props;

  const useAiVideo = mode === "video" && aiVideo;
  const blocked = mode === "video" && !useAiVideo && !canAnimate;

  const placeholder =
    mode === "image"
      ? "תאר תמונה… למשל: שועל אדום בשלג בשעת שקיעה"
      : "תאר סצנה לסרטון… למשל: גלים נשברים על צוק בזריחה";

  let hint: string;
  if (mode === "image") {
    hint = fastEngine
      ? "מנוע מהיר: תמונות נוצרות בשניות דרך Cloudflare Workers AI (FLUX.1 schnell) במכסה חינמית של 10,000 נקודות ביום. אם המנוע לא זמין, התמונה נוצרת אוטומטית דרך Pollinations. כשאתה מחובר ל-Puter, התיאור בעברית מתורגם לאנגלית אוטומטית."
      : hasKey
        ? "מצב משופר: תמונות באיכות גבוהה יותר דרך Pollinations, בלי המתנה של 45 שניות."
        : "מצב חינמי ללא מפתח: תמונה חדשה מוכנה בערך כל 45 שניות. כשאתה מחובר ל-Puter, התיאור בעברית מתורגם לאנגלית אוטומטית כדי שהתמונה תתאים לו.";
  } else if (useAiVideo) {
    hint = "וידאו AI אמיתי בחינם דרך Puter (מודל MiniMax H3 Lite). בפעם הראשונה תתבקש להתחבר לחשבון Puter חינמי. הסרטון מנוכה ממכסת החינם החודשית שלך, ולכן סרטון ארוך במיוחד עשוי להיות מוקצר או לא להספיק.";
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
    <section className="composer">
      <textarea
        className="prompt-input"
        value={prompt}
        onChange={(e) => onPrompt(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        rows={2}
        maxLength={1800}
        aria-label="תיאור היצירה"
      />

      <div className="controls">
        <div className="seg" role="tablist" aria-label="סוג מדיה">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "image"}
            className={mode === "image" ? "active" : ""}
            onClick={() => onMode("image")}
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

        {mode === "video" && !useAiVideo && (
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

        {mode === "video" && (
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

        {mode === "video" && (
          <button
            type="button"
            className={`toggle-chip ${aiVideo ? "active" : ""}`}
            aria-pressed={aiVideo}
            onClick={() => onAiVideo(!aiVideo)}
            title="וידאו אמיתי ממודל AI (MiniMax H3 Lite) בחינם דרך Puter. כבוי = וידאו מונפש מיידי."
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
            <SparklesIcon size={15} /> צור
          </button>
        )}
      </div>

      <p className="hint">{hint}</p>
    </section>
  );
}
