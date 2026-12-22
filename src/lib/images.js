// Image helpers that work in the service worker, the offscreen document and
// extension pages (OffscreenCanvas + createImageBitmap, no DOM needed).

export const THUMB_WIDTH = 520;

export async function toBlob(src) {
  if (!src) return null;
  if (src instanceof Blob) return src;
  return (await fetch(src)).blob();
}

export async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`;
}

// A small JPEG for the board's cards.
export async function thumbnail(src, width = THUMB_WIDTH) {
  const bmp = await createImageBitmap(await toBlob(src));
  const ratio = Math.min(1, width / bmp.width);
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * ratio)), Math.max(1, Math.round(bmp.height * ratio)));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return blobToDataUrl(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 }));
}

// Crops a screenshot of the visible tab to a rectangle given in CSS pixels.
// Returns the original when the rectangle is too small to be useful.
export async function crop(dataUrl, rect, viewport) {
  const bmp = await createImageBitmap(await toBlob(dataUrl));
  const scale = bmp.width / viewport.width;
  const x = Math.max(0, rect.x) * scale;
  const y = Math.max(0, rect.y) * scale;
  const w = Math.min(rect.x + rect.width, viewport.width) * scale - x;
  const h = Math.min(rect.y + rect.height, viewport.height) * scale - y;
  if (w < 2 || h < 2) {
    bmp.close();
    return dataUrl;
  }
  const canvas = new OffscreenCanvas(Math.round(w), Math.round(h));
  canvas.getContext('2d').drawImage(bmp, x, y, w, h, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return blobToDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
}
