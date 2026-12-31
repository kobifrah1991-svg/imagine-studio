/**
 * The free allowances are shared by everyone, so one visitor may use only part of them.
 * Counted in memory per server instance: a brake on abuse, not an exact quota.
 */
const hits = new Map<string, number[]>();

function visitor(req: Request): string {
  // Written by the Cloudflare edge; a visitor cannot choose it.
  return req.headers.get("cf-connecting-ip") ?? "local";
}

/** Seconds to wait when this visitor went over `max` requests in `windowMs`, otherwise 0. */
export function overLimit(req: Request, bucket: string, max: number, windowMs: number, now = Date.now()): number {
  const key = `${bucket}:${visitor(req)}`;
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) for (const [k, times] of hits) if (now - times[times.length - 1] > 3_600_000) hits.delete(k);
  return 0;
}
