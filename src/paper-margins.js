const MAX_INSET = 64;
const INK_CLEARANCE = 6;

// For each scanline, record the first visible mark from either paper edge.
// Scanning the rendered page also catches figures, rules and scanned text.
export function paperMargins({ data, width, height }) {
  const left = new Uint16Array(height);
  const right = new Uint16Array(height);
  for (let y = 0; y < height; y++) {
    let first = width;
    let last = -1;
    for (let x = 0; x < width; x++) {
      const pixel = (y * width + x) * 4;
      const alpha = data[pixel + 3] / 255;
      if ((255 - Math.min(data[pixel], data[pixel + 1], data[pixel + 2])) * alpha < 6) continue;
      first = Math.min(first, x);
      last = x;
    }
    left[y] = first;
    right[y] = width - 1 - last;
  }
  return { left, right, width, height };
}

export function blankInset(margins, side, top, height, pageWidth, pageHeight) {
  if (!margins) return 0;
  const scale = margins.height / pageHeight;
  const start = Math.max(0, Math.floor((top - INK_CLEARANCE) * scale));
  const end = Math.min(margins.height, Math.ceil((top + height + INK_CLEARANCE) * scale));
  let blank = margins.width;
  for (let row = start; row < end; row++) blank = Math.min(blank, margins[side][row]);
  return Math.max(0, Math.min(MAX_INSET, Math.floor(blank * pageWidth / margins.width) - INK_CLEARANCE));
}

export async function scanPaperMargins(render, page, rotation, signal) {
  const image = await render.renderPage(page, {
    width: 760, rotation, format: 'png', includeAnnotations: true, includeFormFields: true, signal,
  });
  if (signal.aborted) return null;
  const bitmap = await createImageBitmap(await image.blob());
  try {
    if (signal.aborted) return null;
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    return paperMargins(context.getImageData(0, 0, bitmap.width, bitmap.height));
  } finally {
    bitmap.close();
  }
}
