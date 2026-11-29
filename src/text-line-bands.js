function height({ rect }) {
  return rect.top - rect.bottom;
}

function center({ rect }) {
  return (rect.top + rect.bottom) / 2;
}

function advance({ rect, charCount }) {
  return (rect.right - rect.left) / charCount;
}

function extendLine(line, part) {
  line.rect = {
    left: Math.min(line.rect.left, part.rect.left),
    right: Math.max(line.rect.right, part.rect.right),
    bottom: Math.min(line.rect.bottom, part.rect.bottom),
    top: Math.max(line.rect.top, part.rect.top),
  };
  line.inkBottom = Math.min(line.inkBottom, part.inkBottom);
  line.inkTop = Math.max(line.inkTop, part.inkTop);
  line.lastGlyph = part.lastGlyph;
}

// The reading-order pass has already checked that these fragments belong to
// one horizontal body. Use that same grouping for the painted selection.
export function joinReorderedLines(parts, ranges) {
  const lines = [];
  let rangeIndex = 0;
  let joined;
  for (const part of parts) {
    while (ranges[rangeIndex]?.end <= part.firstGlyph) {
      rangeIndex++;
      joined = undefined;
    }
    const range = ranges[rangeIndex];
    if (!range || part.firstGlyph < range.start || part.lastGlyph >= range.end) {
      lines.push(part);
    } else if (joined) {
      extendLine(joined, part);
    } else {
      joined = { ...part };
      lines.push(joined);
    }
  }
  return lines;
}

// The native layout provides oriented cells but no baseline origins. Keep a
// full-size fragment as the reference while visiting smaller stacked scripts.
export function groupInlineScripts(parts) {
  const lines = [];
  let line;
  let main;
  let reference;
  let hasScripts = false;
  for (const part of parts) {
    if (main && main.frame === part.frame && main.lastX >= main.firstX && part.lastX >= part.firstX) {
      const size = height(main);
      const ratio = height(part) / size;
      const shift = Math.abs(center(main) - center(part)) / size;
      const step = Math.max(advance(main), advance(part));
      const nearby = part.rect.left >= main.rect.right - step &&
        part.rect.left <= line.rect.right + 2 * step;
      const script = ratio <= 0.85 && ratio >= 0.55 && shift <= 0.55;
      const continuation = hasScripts && ratio > 0.85 && ratio < 1.18 &&
        Math.abs(center(reference) - center(part)) <= height(reference) * 0.2 &&
        part.rect.left >= line.rect.right - step;
      if (nearby && (script || continuation)) {
        extendLine(line, part);
        if (continuation) main = part;
        hasScripts ||= script;
        continue;
      }
    }
    main = part;
    reference = part;
    line = { ...part };
    lines.push(line);
    hasScripts = false;
  }
  return lines;
}

function sharesColumn(a, b) {
  return a.frame === b.frame && a.rect.left < b.rect.right && b.rect.left < a.rect.right;
}

function hasInk(line) {
  return line.inkBottom < line.inkTop;
}

// PDFium's loose cells reflect the font metrics, but can be taller than the
// actual line spacing. Measure the ink relative to those cells across nearby
// lines with the same metrics, then reuse one band wherever it fits.
export function normalizeLineBands(lines) {
  const bands = lines.slice();
  for (let start = 0; start < lines.length;) {
    const first = lines[start];
    const height = first.rect.top - first.rect.bottom;
    let bottom = first.inkBottom - first.rect.top;
    let top = first.inkTop - first.rect.top;
    let minPitch = Infinity;
    let direction;
    let end = start + 1;

    for (; hasInk(first) && end < lines.length; end++) {
      const previous = lines[end - 1];
      const next = lines[end];
      const step = next.rect.top - previous.rect.top;
      const pitch = Math.abs(step);
      const nextHeight = next.rect.top - next.rect.bottom;
      // Allow rounding in PDFium's cell coordinates. A gap larger than a
      // whole cell, a different orientation, or a column break starts a group.
      if (!hasInk(next) || !sharesColumn(previous, next) || pitch === 0 ||
          (direction && direction !== Math.sign(step)) ||
          pitch > height + nextHeight || Math.abs(height - nextHeight) > 0.05) break;
      direction = Math.sign(step);
      minPitch = Math.min(minPitch, pitch);
      bottom = Math.min(bottom, next.inkBottom - next.rect.top);
      top = Math.max(top, next.inkTop - next.rect.top);
    }

    if (end > start + 1 && top - bottom < minPitch) {
      for (let index = start; index < end; index++) {
        const line = lines[index];
        bands[index] = {
          ...line,
          inkBottom: line.rect.top + bottom,
          inkTop: line.rect.top + top,
        };
      }
    }
    start = end;
  }

  // Nearby text of a different style can still sit against a group boundary.
  // Keep the original ink on both sides if the expansion would cross it.
  for (let index = 1; index < bands.length; index++) {
    const previous = bands[index - 1];
    const next = bands[index];
    if (sharesColumn(previous, next) &&
        Math.max(previous.inkBottom, next.inkBottom) < Math.min(previous.inkTop, next.inkTop)) {
      bands[index - 1] = lines[index - 1];
      bands[index] = lines[index];
    }
  }
  return bands;
}
