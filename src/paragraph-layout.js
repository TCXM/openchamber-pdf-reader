const prose = /(?:\p{L}{2,}[\p{P}\s]+){3}\p{L}{2,}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{8}/u;
const list = /^(?:[-*•▪‣]|\(?(?:\p{Nd}+|[a-z]|[ivxlcdm]{2,})[.)])\s/iu;
const caption = /^(?:fig(?:ure)?\.?|table|algorithm|listing)\s+\d+[.:]?\s|^(?:图|表)\s*\d/u;
const sentenceEnd = /[.!?。！？:：][”’"')\]]*$/u;

function looksLikeProse(text) {
  // Numbered citations interrupt word sequences but are part of the prose.
  return prose.test(text.replace(/\[\s*\d+(?:\s*[,;–-]\s*\d+)*\s*\]/g, ' '));
}

function quantile(values, fraction) {
  values.sort((a, b) => a - b);
  return values[Math.round((values.length - 1) * fraction)];
}

function sameColumn(a, b) {
  const height = Math.max(a.height, b.height);
  const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const pitch = a.top - b.top;
  return Math.abs(a.height - b.height) <= height * 0.16 &&
    Math.abs(a.left - b.left) <= height * 1.8 &&
    overlap >= Math.min(a.width, b.width) * 0.55 &&
    pitch >= height * 0.55 && pitch <= height * 2;
}

function toProseLine(line, slice) {
  if (line.frame !== 0 || line.lastX < line.firstX) return null;
  const text = slice(line.firstGlyph, line.lastGlyph + 1).replace(/\s+/g, ' ').trim();
  const isProse = looksLikeProse(text);
  if (!text || list.test(text) || caption.test(text) ||
      /\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text) ||
      /[=≠≈∑∏∫∈]/u.test(text) && !isProse) return null;
  const { left, right, top, bottom } = line.rect;
  return { line, text, isProse, left, right, top, height: top - bottom, width: right - left };
}

function appendBlockWraps(lines, wraps) {
  if (lines.length < 2 || !lines.some(line => line.isProse)) return;
  const pitch = quantile(lines.slice(1).map((line, i) => lines[i].top - line.top), 0.4);
  const right = quantile(lines.map(line => line.right), 0.85);
  const left = quantile(lines.map(line => line.left), 0.25);

  for (let index = 1; index < lines.length; index++) {
    const previous = lines[index - 1];
    const next = lines[index];
    const size = previous.height;
    const maxPitch = lines.length === 2 ? size * 1.35 : pitch * 1.18;
    if (next.left - previous.left > size * 0.22 ||
        previous.top - next.top > maxPitch ||
        !previous.isProse || !/^\p{L}/u.test(next.text)) continue;

    const slack = right - previous.right;
    const word = next.text.match(/^\p{L}+/u)[0];
    const averageAdvance = previous.width / Array.from(previous.text).length;
    const wordFits = slack > Math.min(previous.height * 2, (word.length + 1) * averageAdvance);
    const continuesSentence = /^\p{Ll}/u.test(next.text) && !sentenceEnd.test(previous.text);
    if (slack <= size * 0.65 || !wordFits ||
        (continuesSentence && previous.right - left >= (right - left) * 0.6)) {
      wraps.add(next.line.firstGlyph);
    }
  }
}

// Use vertical runs of matching lines in source reading order. Disconnected
// areas (columns, headers, equations) never acquire a shared paragraph.
export function paragraphWraps(lines, slice) {
  const wraps = new Set();
  let column = [];
  for (const line of lines) {
    const part = toProseLine(line, slice);
    const previous = column.at(-1);
    if (previous && (!part || !sameColumn(previous, part))) {
      appendBlockWraps(column, wraps);
      column = [];
    }
    if (part) column.push(part);
  }
  appendBlockWraps(column, wraps);
  return wraps;
}
