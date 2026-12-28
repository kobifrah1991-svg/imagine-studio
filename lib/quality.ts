import { aspectInfo, type Aspect } from "./prompt";

export type Quality = "standard" | "hd" | "fhd" | "2k" | "4k";

type QualityInfo = {
  id: Quality;
  label: string;
  /** The familiar name of a 16:9 picture of this size. */
  lines: string;
  /** Long side the model draws. Its limit is 1920. */
  render: number;
  /** Long side of the finished picture. Above `render`, the browser enlarges it. */
  output: number;
};

export const QUALITIES: QualityInfo[] = [
  { id: "standard", label: "רגילה", lines: "", render: 1024, output: 1024 },
  { id: "hd", label: "HD", lines: "720p", render: 1280, output: 1280 },
  { id: "fhd", label: "Full HD", lines: "1080p", render: 1920, output: 1920 },
  { id: "2k", label: "2K", lines: "1440p", render: 1920, output: 2560 },
  { id: "4k", label: "4K", lines: "2160p", render: 1920, output: 3840 },
];

export function qualityInfo(id: unknown): QualityInfo {
  return QUALITIES.find((q) => q.id === id) ?? QUALITIES[0];
}

/** Width and height of a picture in this ratio with the given long side. */
export function sizeFor(aspect: Aspect, long: number): [number, number] {
  const [w, h] = aspectInfo(aspect).free;
  const scale = long / Math.max(w, h);
  return [Math.round(w * scale), Math.round(h * scale)];
}

export function qualityName(id: Quality, wide: boolean): string {
  const { label, lines } = qualityInfo(id);
  return wide && lines ? `${label} · ${lines}` : label;
}

/** Workers AI charges 104 Neurons a megapixel here, one at least, and about 58 for a standard image. */
export function quotaCost(width: number, height: number): number {
  return Math.round((Math.max(1, (width * height) / 1024 ** 2) * 104) / 58);
}
