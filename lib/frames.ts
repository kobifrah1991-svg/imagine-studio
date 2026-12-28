import { getCloudflareContext } from "@opennextjs/cloudflare";

/**
 * Short-lived public copies of first frames. The video service accepts a picture only as
 * a public address, so the frame waits in the site's file storage until the clip is ready.
 */
type Bucket = {
  put(key: string, value: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  delete(key: string | string[]): Promise<void>;
  list(options: { prefix: string; limit?: number }): Promise<{ objects: { key: string; uploaded: Date }[] }>;
};

const PREFIX = "imagine-frames/";
const MAX_AGE_MS = 60 * 60 * 1000;
const FRAME_ID = /^[0-9a-f-]{36}$/;

/** Outside Cloudflare (local runs) frames stay in memory. */
const shared = globalThis as { __frames?: Map<string, ArrayBuffer> };

function bucket(): Bucket | null {
  try {
    return (getCloudflareContext().env as { FILES?: Bucket }).FILES ?? null;
  } catch {
    return null;
  }
}

export async function saveFrame(image: Blob): Promise<string> {
  const id = crypto.randomUUID();
  const bytes = await image.arrayBuffer();
  const files = bucket();
  if (!files) {
    (shared.__frames ??= new Map()).set(id, bytes);
    return id;
  }
  await files.put(PREFIX + id, bytes, { httpMetadata: { contentType: "image/jpeg" } });
  // Frames of visitors who left before their clip was ready.
  try {
    const { objects } = await files.list({ prefix: PREFIX, limit: 200 });
    const old = objects.filter((o) => Date.now() - o.uploaded.getTime() > MAX_AGE_MS).map((o) => o.key);
    if (old.length) await files.delete(old);
  } catch {
    /* the next upload tries again */
  }
  return id;
}

export async function readFrame(id: string): Promise<ArrayBuffer | null> {
  if (!FRAME_ID.test(id)) return null;
  const files = bucket();
  if (!files) return shared.__frames?.get(id) ?? null;
  return (await (await files.get(PREFIX + id))?.arrayBuffer()) ?? null;
}

export async function dropFrame(id: string): Promise<void> {
  if (!FRAME_ID.test(id)) return;
  shared.__frames?.delete(id);
  try {
    await bucket()?.delete(PREFIX + id);
  } catch {
    /* removed by age later */
  }
}
