import { readFrame } from "@/lib/frames";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Read by the video service while it makes a clip from this picture. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const bytes = await readFrame((await params).id.replace(/\.jpg$/, ""));
  if (!bytes) return new Response("Not found", { status: 404 });
  return new Response(bytes, {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}
