"use client";

import type { Aspect } from "@/lib/prompt";
import { aspectCss } from "@/lib/prompt";
import type { StoredItem } from "@/lib/db";
import { qualityInfo } from "@/lib/quality";
import { downloadItem } from "@/lib/download";
import { DownloadIcon, EditIcon, FilmIcon, TrashIcon } from "./icons";

export type GalleryEntry = StoredItem & { url: string };

export type Working = {
  aspect: Aspect;
  title: string;
  detail?: string;
  progress?: number;
};

type GalleryProps = {
  items: GalleryEntry[];
  working: Working | null;
  onDelete: (id: string) => void;
  onOpen: (item: GalleryEntry) => void;
  onAnimate: (item: GalleryEntry) => void;
  onEdit: (item: GalleryEntry) => void;
  canAnimate: boolean;
  busy: boolean;
};

export default function Gallery({ items, working, onDelete, onOpen, onAnimate, onEdit, canAnimate, busy }: GalleryProps) {
  if (items.length === 0 && !working) return null;

  return (
    <section className="gallery" aria-live="polite">
      {working && (
        <article className="card skeleton">
          <div className="frame" style={{ aspectRatio: aspectCss(working.aspect) }}>
            <div className="skeleton-shine" />
            <div className="skeleton-status">
              <span className="spinner" />
              <div className="skeleton-text">
                <strong>{working.title}</strong>
                {working.detail && <span>{working.detail}</span>}
                {typeof working.progress === "number" && (
                  <div className="progress">
                    <div style={{ width: `${working.progress}%` }} />
                  </div>
                )}
              </div>
            </div>
          </div>
        </article>
      )}

      {items.map((item) => (
        <article key={item.id} className="card">
          <div className="frame" style={{ aspectRatio: aspectCss(item.aspect) }}>
            {item.kind === "image" ? (
              <button
                type="button"
                className="card-media"
                onClick={() => onOpen(item)}
                aria-label={`הצגה מוגדלת: ${item.prompt}`}
              >
                <img src={item.url} alt={item.prompt} loading="lazy" />
              </button>
            ) : (
              <video className="card-media" src={item.url} controls playsInline preload="metadata" />
            )}

            <div className="card-actions">
              {item.kind === "image" && canAnimate && (
                <button
                  type="button"
                  className="icon-btn"
                  title="הנפש לסרטון"
                  aria-label="הנפש לסרטון"
                  onClick={() => onAnimate(item)}
                >
                  <FilmIcon size={16} />
                </button>
              )}
              {!busy && (
                <button
                  type="button"
                  className="icon-btn"
                  title="ערוך לפי הנחיות"
                  aria-label="ערוך לפי הנחיות"
                  onClick={() => onEdit(item)}
                >
                  <EditIcon size={16} />
                </button>
              )}
              <span className="grow" />
              <button
                type="button"
                className="icon-btn"
                title="הורדה"
                aria-label="הורדה"
                onClick={() => downloadItem(item)}
              >
                <DownloadIcon size={16} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title="מחיקה"
                aria-label="מחיקה"
                onClick={() => onDelete(item.id)}
              >
                <TrashIcon size={16} />
              </button>
            </div>
          </div>

          <div className="card-foot">
            <p title={item.prompt}>{item.prompt}</p>
            <span className="tag">
              {item.kind === "video" ? (item.edited ? "וידאו ערוך" : item.aiVideo ? "וידאו AI" : "וידאו מונפש") : item.edited ? "תמונה ערוכה" : "תמונה"} · {item.aspect}
              {item.quality && item.size && (
                <>
                  {" · "}
                  <bdi>
                    {qualityInfo(item.quality).label} {item.size[0]}×{item.size[1]}
                  </bdi>
                </>
              )}
            </span>
          </div>
        </article>
      ))}
    </section>
  );
}
