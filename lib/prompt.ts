export type Aspect = "1:1" | "16:9" | "9:16" | "4:3" | "3:4";
export type Mode = "image" | "video";
export type Motion = "auto" | "zoom-in" | "zoom-out" | "pan-left" | "pan-right";

export type AspectInfo = {
  id: Aspect;
  label: string;
  /** Dimensions for the free (no key) image service. */
  free: [number, number];
  /** Dimensions for the keyed image service. */
  key: [number, number];
  /** Canvas size for client-side motion videos. */
  video: [number, number];
  /** Size of the small ratio icon in the composer. */
  icon: [number, number];
  /** CSS aspect-ratio value. */
  ratio: string;
};

export const ASPECTS: AspectInfo[] = [
  { id: "1:1", label: "מרובע", free: [768, 768], key: [1024, 1024], video: [960, 960], icon: [14, 14], ratio: "1 / 1" },
  { id: "16:9", label: "רוחבי", free: [768, 432], key: [1344, 768], video: [1280, 720], icon: [18, 10], ratio: "16 / 9" },
  { id: "9:16", label: "אנכי", free: [432, 768], key: [768, 1344], video: [720, 1280], icon: [10, 18], ratio: "9 / 16" },
  { id: "4:3", label: "4:3", free: [768, 576], key: [1152, 864], video: [1024, 768], icon: [16, 12], ratio: "4 / 3" },
  { id: "3:4", label: "3:4", free: [576, 768], key: [864, 1152], video: [768, 1024], icon: [12, 16], ratio: "3 / 4" },
];

export function aspectInfo(aspect: Aspect): AspectInfo {
  return ASPECTS.find((a) => a.id === aspect) ?? ASPECTS[0];
}

export function aspectCss(aspect: Aspect): string {
  return aspectInfo(aspect).ratio;
}

export function videoDims(aspect: Aspect): [number, number] {
  return aspectInfo(aspect).video;
}

export const STYLES: { id: string; label: string; suffix: string }[] = [
  { id: "none", label: "ללא סגנון", suffix: "" },
  { id: "photo", label: "פוטוריאליסטי", suffix: ", photorealistic, cinematic lighting, 35mm photo, high detail" },
  { id: "anime", label: "אנימה", suffix: ", anime style, vibrant colors, studio quality illustration" },
  { id: "oil", label: "ציור שמן", suffix: ", oil painting, expressive brush strokes, canvas texture" },
  { id: "cyber", label: "סייברפאנק", suffix: ", cyberpunk, neon lights, futuristic, cinematic" },
  { id: "minimal", label: "מינימליסטי", suffix: ", minimalist, clean composition, flat design, negative space" },
  { id: "3d", label: "תלת־ממד", suffix: ", 3d render, octane render, soft studio lighting" },
  { id: "water", label: "צבעי מים", suffix: ", watercolor painting, soft edges, paper texture" },
];

export const MOTIONS: { id: Motion; label: string }[] = [
  { id: "auto", label: "אוטומטי" },
  { id: "zoom-in", label: "זום פנימה" },
  { id: "zoom-out", label: "זום החוצה" },
  { id: "pan-right", label: "תנועה ימינה" },
  { id: "pan-left", label: "תנועה שמאלה" },
];

export function buildPrompt(prompt: string, styleId: string): string {
  const base = prompt.trim().replace(/\s+/g, " ").slice(0, 1800);
  const style = STYLES.find((s) => s.id === styleId);
  if (!style || style.id === "none" || !style.suffix) return base;
  return `${base}${style.suffix}`;
}
