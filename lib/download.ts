export function downloadItem(item: { url: string; kind: string; mime: string }) {
  const mime = item.mime || "";
  let ext = "jpg";
  if (mime.includes("mp4")) ext = "mp4";
  else if (mime.includes("webm")) ext = "webm";
  else if (mime.includes("png")) ext = "png";
  else if (mime.includes("webp")) ext = "webp";
  else if (mime.includes("gif")) ext = "gif";

  const a = document.createElement("a");
  a.href = item.url;
  a.download = `imagine-${item.kind}-${Date.now()}.${ext}`;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
