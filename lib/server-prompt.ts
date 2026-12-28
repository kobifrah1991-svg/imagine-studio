import { KEEP, promptRequest, usablePrompt, type Task } from "./edit-prompt";
import { translateOnServer } from "./translate";

/** Reads Hebrew and sees the picture. */
const PROMPT_MODEL = "@cf/google/gemma-4-26b-a4b-it";

/** Account address and token for Cloudflare Workers AI, or null when they are not configured. */
export function cloudflareAi(): { base: string; token: string } | null {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !token) return null;
  return { base: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai`, token };
}

/**
 * Writes a professional English prompt after looking at the picture. Falls back to a
 * plain translation, and returns null when that fails too.
 */
export async function writePrompt(instruction: string, image: Blob, task: Task): Promise<string | null> {
  const ai = cloudflareAi();
  if (ai) {
    try {
      const picture = Buffer.from(await image.arrayBuffer()).toString("base64");
      const res = await fetch(`${ai.base}/v1/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${ai.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: PROMPT_MODEL,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: promptRequest(instruction, task) },
                { type: "image_url", image_url: { url: `data:image/jpeg;base64,${picture}` } },
              ],
            },
          ],
          max_completion_tokens: 600,
          chat_template_kwargs: { enable_thinking: false },
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(25_000),
      });
      if (res.ok) {
        const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
        const content = data.choices?.[0]?.message?.content;
        const text = typeof content === "string" ? content.trim() : "";
        if (usablePrompt(text)) return text;
      }
    } catch {
      /* fall back to a plain translation */
    }
  }
  const english = await translateOnServer(instruction);
  return english ? KEEP[task] + english : null;
}

/** The models answer with bare base64. */
export function imageMime(base64: string): string {
  return base64.startsWith("iVBOR") ? "image/png" : base64.startsWith("UklGR") ? "image/webp" : "image/jpeg";
}
