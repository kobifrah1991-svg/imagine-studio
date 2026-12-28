import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const fastEngine = Boolean(
    process.env.CLOUDFLARE_ACCOUNT_ID?.trim() && process.env.CLOUDFLARE_API_TOKEN?.trim(),
  );
  return NextResponse.json({
    ok: true,
    fastEngine,
    freeVideo: Boolean(process.env.AGNES_API_KEY?.trim()),
    hasKey: Boolean(process.env.POLLINATIONS_API_KEY),
    imageModel: fastEngine
      ? "FLUX.1 schnell (Cloudflare Workers AI)"
      : process.env.POLLINATIONS_IMAGE_MODEL || "black-forest-labs/flux.1-schnell",
  });
}
