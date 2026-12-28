/**
 * Hebrew to English translation for image prompts, without a sign-in. The image
 * models understand only English. The server translates first; when it cannot, the
 * browser does.
 */

const HEBREW = /[\u0590-\u05FF]/;
const TIMEOUT_MS = 12_000;
const MAX_CACHE = 200;
const CF_MODEL = "@cf/meta/m2m100-1.2b";
const FREE_URL = "https://text.pollinations.ai/openai";
const INSTRUCTION =
  "You translate image descriptions from Hebrew to English. Keep every detail, the mood and any style words. Reply with the English translation only, without quotes or notes.";

type Reply = { text: string; retryAfter: number };
const NO_TEXT: Reply = { text: "", retryAfter: 0 };

const cache = new Map<string, string>();

/** Returns usable English text, or "" when the answer is empty, still Hebrew or far too long. */
function clean(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").trim().replace(/^["'`“”]+|["'`“”]+$/g, "").trim();
  return !text || HEBREW.test(text) || text.length > 4000 ? "" : text;
}

/** Free Pollinations text service: no key needed. */
async function viaPollinations(prompt: string): Promise<Reply> {
  const res = await fetch(FREE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "openai",
      messages: [
        { role: "system", content: INSTRUCTION },
        { role: "user", content: prompt },
      ],
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 402 || res.status === 429) {
    const seconds = Number(res.headers.get("retry-after"));
    return { text: "", retryAfter: seconds > 0 ? Math.min(Math.ceil(seconds), 60) : 45 };
  }
  if (!res.ok) return NO_TEXT;
  const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
  return { text: clean(data.choices?.[0]?.message?.content), retryAfter: 0 };
}

/** Cloudflare Workers AI, with the same account as the fast image engine. */
async function viaCloudflare(prompt: string): Promise<string> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !token) return "";
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${CF_MODEL}`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: prompt, source_lang: "hebrew", target_lang: "english" }),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!res.ok) return "";
  const data = (await res.json()) as { result?: { translated_text?: unknown } };
  return clean(data.result?.translated_text);
}

/** Known translation of this prompt, or the prompt itself when it has no Hebrew. */
export function knownEnglish(prompt: string): string | null {
  return HEBREW.test(prompt) ? (cache.get(prompt) ?? null) : prompt;
}

function remember(prompt: string, english: string): string {
  if (cache.size >= MAX_CACHE) cache.clear();
  cache.set(prompt, english);
  return english;
}

/**
 * Server: returns the prompt in English, or null when no service could translate it.
 * The caller must not send Hebrew to the image model, which would draw something unrelated.
 */
export async function translateOnServer(prompt: string): Promise<string | null> {
  const known = knownEnglish(prompt);
  if (known) return known;
  const english =
    (await viaCloudflare(prompt).catch(() => "")) || (await viaPollinations(prompt).catch(() => NO_TEXT)).text;
  return english ? remember(prompt, english) : null;
}

/**
 * Browser: the free service allows one reply every 45 seconds per network, and the
 * server's network is shared, so the visitor's own allowance is the second chance.
 * "wait" sleeps the given seconds and returns false when the visitor cancelled.
 */
export async function translateInBrowser(
  prompt: string,
  wait: (seconds: number) => Promise<boolean>,
): Promise<string | null> {
  const known = knownEnglish(prompt);
  if (known) return known;
  for (let attempt = 0; attempt < 3; attempt++) {
    const reply = await viaPollinations(prompt).catch(() => NO_TEXT);
    if (reply.text) return remember(prompt, reply.text);
    if (!reply.retryAfter || !(await wait(reply.retryAfter))) return null;
  }
  return null;
}
