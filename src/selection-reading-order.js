const equationLabel = /^(?:\(\s*\p{Nd}+(?:[.\-]\p{Nd}+)*[a-z]?\s*\)|\[\s*\p{Nd}+(?:[.\-]\p{Nd}+)*[a-z]?\s*\])$/iu;
const relation = /[=≠≈≡≤≥∈∉∝→←]/u;
const mathSyntax = /[()[\]∑∏∫√′″]/u;

function sameRow(a, b, height) {
  return Math.abs(a.y + a.height / 2 - b.y - b.height / 2) <= height * 0.55;
}

function right(rect) {
  return rect.x + rect.width;
}

function bodyContinues(left, rightRun, reference) {
  if ('rotation' in left || 'rotation' in rightRun) return false;
  const a = left.rect;
  const b = rightRun.rect;
  const scale = Math.max(a.height, b.height);
  const gap = b.x - right(a);
  return sameRow(a, b, scale) && sameRow(reference, b, Math.max(reference.height, b.height)) &&
    gap >= -scale && gap <= scale;
}

function isLabelSized(run) {
  return !('rotation' in run) && run.glyphs.length >= 3 && run.glyphs.length <= 12;
}

// First find a break in source order using geometry alone. The returned
// resolver confirms labels using text only on pages with candidates.
export function prepareSelectionReadingOrder(layout, createLayout) {
  const runs = layout.runs.filter(run => run.rect.width > 0 && run.rect.height > 0);
  const candidates = [];
  for (let index = 1; index + 1 < runs.length; index++) {
    const before = runs[index - 1];
    const marker = runs[index];
    const after = runs[index + 1];
    const scale = Math.max(before.rect.height, after.rect.height);
    if (!isLabelSized(marker) || !bodyContinues(before, after, before.rect) ||
        !sameRow(marker.rect, before.rect, scale) || marker.rect.x < right(after.rect)) continue;

    let first = index - 1;
    while (first > 0 && bodyContinues(runs[first - 1], runs[first], before.rect) &&
        sameRow(before.rect, runs[first - 1].rect, scale)) first--;
    let last = index + 1;
    while (last + 1 < runs.length && right(runs[last + 1].rect) <= marker.rect.x &&
        bodyContinues(runs[last], runs[last + 1], before.rect)) last++;
    const endRun = runs[last];
    // There must be a body to move the fragment past, even if it reaches
    // almost to the label. Do not infer separation from the terminal gap.
    if (after.rect.x >= before.rect.x && right(endRun.rect) > right(before.rect)) candidates.push({
      marker,
      start: runs[first].start,
      markerStart: marker.start,
      bodyTail: after.start,
      end: endRun.start + endRun.glyphs.length,
    });
  }
  if (!candidates.length) return null;

  return slice => {
    const markers = runs.filter(run => isLabelSized(run) &&
      equationLabel.test(slice(run.start, run.start + run.glyphs.length).trim()));
    const markerSet = new Set(markers);
    const repairs = [];
    for (const candidate of candidates) {
      const { marker, start, markerStart, bodyTail, end } = candidate;
      if (!markerSet.has(marker) || repairs.at(-1)?.end > start) continue;
      const body = slice(start, markerStart) + slice(bodyTail, end);
      if (!relation.test(body)) continue;
      // Peer labels on other lines are evidence of this column's numbering
      // pattern. A solitary label needs recognizably mathematical body text.
      const edge = right(marker.rect);
      const hasAlignedPeer = markers.some(peer => peer !== marker &&
        Math.abs(right(peer.rect) - edge) <= marker.rect.height * 0.15 &&
        !sameRow(marker.rect, peer.rect, marker.rect.height));
      if (hasAlignedPeer || mathSyntax.test(body)) repairs.push(candidate);
    }
    return buildReadingOrder(layout, createLayout, repairs);
  };
}

function buildReadingOrder(layout, createLayout, repairs) {
  if (!repairs.length) return null;

  const order = Array.from({ length: layout.charCount }, (_, index) => index);
  for (const { markerStart, bodyTail, end } of repairs) {
    let position = markerStart;
    for (let raw = bodyTail; raw < end; raw++) order[position++] = raw;
    for (let raw = markerStart; raw < bodyTail; raw++) order[position++] = raw;
  }
  const rank = new Uint32Array(order.length);
  order.forEach((raw, index) => { rank[raw] = index; });
  const visualRuns = layout.runs.map(run => ({ ...run, start: rank[run.start] }));
  visualRuns.sort((a, b) => a.start - b.start);
  const reorderedLines = repairs.map(({ start, markerStart, bodyTail, end }) => ({
    start,
    end: end - (bodyTail - markerStart),
  }));
  const visual = createLayout({ runs: visualRuns, reorderedLines });

  function read(slice, from, to) {
    to = Math.min(to, order.length);
    if (from >= to) return '';
    let at = from;
    let text = '';
    for (const { start, end } of repairs) {
      if (start >= to) break;
      if (end <= at) continue;
      if (at < start) text += readVisualText(visual, slice, at, start);
      let reordered = '';
      let cursor = Math.max(at, start);
      let previousEnd = -1;
      const stop = Math.min(end, to);
      while (cursor < stop) {
        const chunkStart = cursor;
        const raw = order[cursor++];
        let next = raw + 1;
        while (cursor < stop && order[cursor] === next) {
          cursor++;
          next++;
        }
        const offset = raw - chunkStart;
        const chunk = readVisualText(visual, (a, b) => slice(a + offset, b + offset), chunkStart, cursor, false);
        reordered += raw < previousEnd ? ` ${chunk}` : chunk;
        previousEnd = next;
      }
      text += reordered.replace(/\s+/g, ' ').replace(/ ([′″‴])/g, '$1').trimEnd();
      at = stop;
    }
    return text + (at < to ? readVisualText(visual, slice, at, to) : '');
  }

  return {
    index: raw => rank[raw] ?? raw,
    segments: (from, to) => visual.segments({ start: from, count: to - from }),
    read,
  };
}
const eastAsian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff01-\uff60]/u;
const pageParagraphWraps = new WeakMap();

export function readVisualText(layout, slice, from, to, unwrap = true) {
  const gaps = layout?.textGaps?.(from, to) ?? [];
  let cursor = from;
  let text = '';
  for (const { start, end, nextLine } of gaps) {
    const gap = slice(start, end);
    if (!/[\r\n]/.test(gap)) continue;
    if (nextLine === null) {
      // Synthetic line break between glyphs in the same visual line.
      text += slice(cursor, start) + gap.replace(/[\r\n]+/g, '');
    } else {
      if (!unwrap || !/^[^\S\r\n]*(?:\r\n|\n|\r)[^\S\r\n]*$/.test(gap)) continue;
      if (!pageParagraphWraps.has(layout)) pageParagraphWraps.set(layout, paragraphWraps(layout.visualLines(), slice));
      if (!pageParagraphWraps.get(layout).has(nextLine)) continue;

      const prefix = slice(cursor, start).trimEnd();
      const tail = prefix.at(-1) ?? '';
      const head = slice(end, end + 1);
      // Preserve a printed hyphen; a discretionary soft hyphen can disappear.
      const joinedWord = /[\u00ad\u002d\u2010]/.test(tail);
      const noSpace = joinedWord || (eastAsian.test(tail) && eastAsian.test(head));
      text += prefix.replace(/\u00ad$/, '') + (noSpace ? '' : ' ');
    }
    cursor = end;
  }
  return text + slice(cursor, to);
}
import { paragraphWraps } from './paragraph-layout.js';
