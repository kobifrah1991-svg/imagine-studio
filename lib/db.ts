import type { Aspect } from "./prompt";
import type { Quality } from "./quality";

export type StoredItem = {
  id: string;
  kind: "image" | "video";
  prompt: string;
  aspect: Aspect;
  style: string;
  createdAt: number;
  blob: Blob;
  mime: string;
  seed?: number;
  motion?: string;
  durationMs?: number;
  aiVideo?: boolean;
  /** Made from a file the user uploaded. */
  edited?: boolean;
  /** The English prompt the model received for an edit. */
  professionalPrompt?: string;
  /** Set for images made in HD and up. */
  quality?: Quality;
  size?: [number, number];
};

const DB_NAME = "imagine-studio";
const STORE = "items";

const memory = new Map<string, StoredItem>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function loadAll(): Promise<StoredItem[]> {
  const db = await openDb();
  if (!db) return [...memory.values()].sort((a, b) => b.createdAt - a.createdAt);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredItem[]).filter((i) => i && i.blob instanceof Blob);
        resolve(items.sort((a, b) => b.createdAt - a.createdAt));
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/** Returns false when the item could not be saved (private mode, quota, etc.). */
export async function saveItem(item: StoredItem): Promise<boolean> {
  memory.set(item.id, item);
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(item);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function removeItem(id: string): Promise<void> {
  memory.delete(id);
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
