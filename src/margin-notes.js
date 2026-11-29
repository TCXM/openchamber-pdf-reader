import { commentKey } from './inline-comment.js';
import { blankInset, scanPaperMargins } from './paper-margins.js';
import { isPaperOffscreen } from './reading-position.js';

const GAP = 8;
const NOTE_WIDTH = 128;
const MAX_NOTE_HEIGHT = 280;
const OVERLAP_LIMIT = 0.2;
const COLUMN_STEP = NOTE_WIDTH + 16;
const STAGGER = [0, 13, 5, 22, 9, 17];
export const MARGIN_NOTE_LAYOUT_EVENT = 'oc-pdf-margin-note-layout';
const EMPTY = [];
const notesByThreadList = new WeakMap();
const noteFonts = new Map();
const WENKAI = 'LXGW WenKai Lite';
const PATRICK_HAND = 'Patrick Hand';
const patrickDescriptors = { unicodeRange: 'U+0000-024F, U+1E00-1EFF', sizeAdjust: '112%' };
const chineseGlyph = /\p{Script=Han}|[\u3000-\u303f\uff01-\uff60]/u;
const markdownSyntax = /[*_`~\\[<!&]|^ {0,3}(?:[#>+=-]|[0-9]+[.)])|^(?: {4}|\t)/m;
let markdownModule;
let wenkaiIndex;
let localWenkai;
let patrickHand;

async function loadLocalNoteFont(family, names, descriptors) {
  try {
    const source = names.map(name => `local("${name}")`).join(', ');
    document.fonts.add(await new FontFace(family, source, descriptors).load());
    return true;
  } catch {
    // Local faces can be unavailable even when installed, e.g. in private browsing.
    return false;
  }
}

function loadPatrickHand() {
  patrickHand ??= loadLocalNoteFont(PATRICK_HAND, ['PatrickHand-Regular', 'Patrick Hand Regular', 'Patrick Hand'],
    patrickDescriptors).then(found => found || loadNoteFont(PATRICK_HAND, 'PatrickHand-Regular', patrickDescriptors));
  return patrickHand.then(loaded => {
    if (!loaded) patrickHand = undefined;
    return loaded;
  });
}

function loadNoteFont(family, asset, descriptors) {
  if (noteFonts.has(asset)) return noteFonts.get(asset);
  const load = async () => {
    const response = await fetch(new URL(`${asset}.json`, document.baseURI));
    if (!response.ok) throw new Error(`Could not load ${asset}: ${response.status}`);
    const encoded = await response.json();
    const bytes = Uint8Array.fromBase64
      ? Uint8Array.fromBase64(encoded)
      : Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    document.fonts.add(await new FontFace(family, bytes, descriptors).load());
  };
  const ready = load().then(() => true).catch(error => {
    noteFonts.delete(asset);
    console.warn(error);
    return false;
  });
  noteFonts.set(asset, ready);
  return ready;
}

async function loadWenkaiFor(glyphs) {
  if (!glyphs) return true;
  localWenkai ??= loadLocalNoteFont(WENKAI, [
    'LXGWWenKaiLite-Regular', 'LXGW WenKai Lite', 'LXGWWenKai-Regular', 'LXGW WenKai',
  ]);
  if (await localWenkai) return true;
  wenkaiIndex ??= fetch(new URL('wenkai-index.json', document.baseURI)).then(async response => {
    if (!response.ok) throw new Error(`Could not load WenKai index: ${response.status}`);
    const subsets = await response.json();
    const lookup = new Map();
    subsets.forEach((characters, index) => {
      for (const character of characters) lookup.set(character, index);
    });
    return lookup;
  }).catch(error => {
    wenkaiIndex = undefined;
    console.warn(error);
    return null;
  });
  const index = await wenkaiIndex;
  if (!index) return false;
  const subsets = new Set(Array.from(glyphs, glyph => index.get(glyph)));
  subsets.delete(undefined);
  const loaded = await Promise.all([...subsets].map(subset => loadNoteFont(WENKAI, `wenkai-${subset}`)));
  return loaded.every(Boolean);
}

export function marginNotesOf(threads) {
  if (notesByThreadList.has(threads)) return notesByThreadList.get(threads);
  const notes = [];
  for (const { root, replies } of threads) {
    if (!root.rect) continue;
    // Free-text contents are drawn on the PDF itself. Only its replies are notes.
    const body = root.subtype === 'free-text' ? '' : root.contents?.trim();
    const text = body || replies.find(reply => reply.contents?.trim())?.contents.trim();
    if (text) notes.push({ annotation: root, text });
  }
  notesByThreadList.set(threads, notes);
  return notes;
}

function noteSide(annotation, pageWidth) {
  return annotation.rect.x + annotation.rect.width / 2 < pageWidth / 2 ? 'left' : 'right';
}

function placeNote(note, lanes, pageWidth, pageHeight, index, margins) {
  const { height, anchorY, preferredSide } = note;
  const lastTop = pageHeight - height;
  const stagger = STAGGER[index % STAGGER.length];
  const target = anchorY - height / 2 + Math.round(stagger / 2);
  let best;
  for (const [side, placed] of Object.entries(lanes)) {
    const candidates = [[stagger, target], [stagger, 0], [stagger, lastTop]];
    let outer = 0;
    for (const other of placed) {
      const x = Math.floor(Math.max(0, other.x) / COLUMN_STEP) * COLUMN_STEP + stagger;
      const shift = x === other.x ? x + 13 : x;
      const bottom = other.top + other.height;
      const blankTop = other.top + other.inkBottom + 4;
      const allowed = Math.min(height, other.height) * OVERLAP_LIMIT * NOTE_WIDTH / (NOTE_WIDTH - Math.abs(shift - other.x));
      candidates.push([x, target], [x, other.top - height - GAP], [x, bottom + GAP],
        [shift, Math.max(blankTop, bottom - allowed)],
        [other.x + COLUMN_STEP, target]);
      outer = Math.max(outer, other.x + COLUMN_STEP);
    }
    candidates.push([outer + stagger, target]);
    for (const [offset, candidate] of candidates) {
      const top = Math.max(0, Math.min(lastTop, candidate));
      const inset = note.measured && offset < COLUMN_STEP
        ? blankInset(margins, side, top, height, pageWidth, pageHeight)
        : 0;
      const offsets = inset > GAP ? [offset - inset, offset] : [offset];
      for (const x of offsets) {
        let cost = Math.abs(top - target) + x * 0.32 + (side === preferredSide ? 0 : 50);
        for (const other of placed) {
          const across = NOTE_WIDTH - Math.abs(x - other.x);
          const down = Math.min(top + height, other.top + other.height) - Math.max(top, other.top);
          if (across <= 0 || down <= 0) continue;
          // Later papers sit on top. They may only touch the bottom blank area of earlier papers.
          if (Math.abs(x - other.x) < 8 || top < other.top + other.inkBottom + 4 ||
              across * down > NOTE_WIDTH * Math.min(height, other.height) * OVERLAP_LIMIT + 1e-6) {
            cost = Infinity;
            break;
          }
        }
        if (Number.isFinite(cost) && (!best || cost < best.cost)) best = { side, x, top, cost };
      }
    }
  }
  const placed = { ...note, side: best.side, x: best.x, top: best.top };
  lanes[best.side].push(placed);
  return placed;
}

export function layoutMarginNotes(notes, pageWidth, pageHeight, transform, measurements = {}, paperWidth = pageWidth, margins) {
  if (!(pageHeight > 0)) return EMPTY;
  const maxHeight = Math.min(MAX_NOTE_HEIGHT, pageHeight);
  const minHeight = Math.min(NOTE_WIDTH, maxHeight);
  const lanes = { left: [], right: [] };
  const projected = [];
  for (const note of notes) {
    const { annotation } = note;
    const { rect } = annotation;
    const anchor = transform.pageToView({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
    if (!Number.isFinite(anchor.y)) continue;
    const key = commentKey(annotation.ref);
    const measured = measurements[key];
    const height = Math.max(minHeight, Math.min(maxHeight, measured?.height ?? minHeight));
    // Until the browser measures the text, treat the entire card as occupied.
    const inkBottom = Math.min(height, measured?.inkBottom ?? height);
    projected.push({ ...note, key, height, inkBottom, measured: Boolean(measured),
      anchorY: anchor.y * pageHeight / transform.viewHeight,
      preferredSide: noteSide(annotation, pageWidth) });
  }
  projected.sort((left, right) => left.anchorY - right.anchorY || left.key.localeCompare(right.key));
  return projected.map((note, index) => placeNote(note, lanes, paperWidth, pageHeight, index, margins));
}

export function marginPageSignature(notes) {
  // Object numbers may change when PDFium writes the annotations. Only the
  // layout inputs matter, and the cache never needs to store the comment text.
  const input = JSON.stringify(notes.map(({ annotation: { rect }, text }) =>
    [rect.x, rect.y, rect.width, rect.height, text]));
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619);
  return `${input.length}:${hash >>> 0}`;
}

export function createMarginNotes(jsx, hooks, useAnnotations, useCommands, useSettings, useTranslator, useRender) {
  const { useState, useRef, useLayoutEffect, useEffect, useMemo } = hooks;
  return function MarginNotes({ page, frame, zoom, viewRotation, viewport }) {
    const [measurements, setMeasurements] = useState(null);
    const [paperScan, setPaperScan] = useState(null);
    const [fonts, setFonts] = useState(null);
    const [revision, setRevision] = useState(0);
    const overlay = useRef(null);
    const { marginNotes: enabled, marginCache, marginFontSize: fontSize, marginCacheReady } = useSettings();
    const commands = useCommands();
    const translate = useTranslator();
    const pageNotes = useAnnotations(annotations => enabled && marginCacheReady
      ? marginNotesOf(annotations.comments.listThreads())
        .filter(note => note.annotation.ref.page.objectNumber === page.ref.objectNumber)
      : EMPTY);
    const pageWidth = commands.pageWidth(page.ref);
    const hasNotes = pageNotes.length > 0 && Boolean(pageWidth && page.height > 0);
    const render = useRender();
    const rotation = page.transform.rotation;
    const pageRef = page.ref;
    const pageId = pageRef.objectNumber;
    const signature = useMemo(() => marginPageSignature(pageNotes), [pageNotes]);
    const cacheKey = `${page.pageIndex}:${viewRotation}:${fontSize}`;
    const saved = marginCache.entries[cacheKey];
    const cached = hasNotes && saved?.signature === signature && !saved.stale && saved.rotation === rotation &&
      saved.width === page.width && saved.height === page.height && saved.cards.length === pageNotes.length
      ? saved : null;
    const chinese = useMemo(() => [...new Set(pageNotes.flatMap(note =>
      Array.from(note.text).filter(glyph => chineseGlyph.test(glyph))))].sort().join(''), [pageNotes]);
    const fontReady = fonts?.chinese === chinese;
    const hasMarkdown = useMemo(() => pageNotes.some(note => markdownSyntax.test(note.text)), [pageNotes]);
    const [renderMarkdown, setRenderMarkdown] = useState(null);
    const markdownReady = !hasMarkdown || renderMarkdown !== null;
    useEffect(() => {
      if (!hasMarkdown || renderMarkdown) return;
      let cancelled = false;
      markdownModule ??= import('./note-markdown.js').catch(error => {
        console.warn(error);
        markdownModule = undefined;
        return { renderNoteMarkdown: (_, text) => text };
      });
      void markdownModule.then(({ renderNoteMarkdown }) => {
        if (!cancelled) setRenderMarkdown(() => renderNoteMarkdown);
      });
      return () => { cancelled = true; };
    }, [hasMarkdown, renderMarkdown]);
    const noteBodies = useMemo(() => new Map(pageNotes.map(({ text }) => [
      text, renderMarkdown && markdownSyntax.test(text) ? renderMarkdown(jsx, text) : text,
    ])), [pageNotes, renderMarkdown]);
    const paperOffscreen = isPaperOffscreen(page, viewport);
    useEffect(() => {
      if (!hasNotes || !render) return;
      let frame;
      let cancelled = false;
      const load = () => {
        if (frame !== undefined || (!paperOffscreen && render.getPictureState(pageRef, 'stage').status !== 'ready')) return;
        frame = requestAnimationFrame(() => {
          void Promise.all([loadPatrickHand(), loadWenkaiFor(chinese)]).then(results => {
            if (!cancelled) setFonts({ chinese, loaded: results.every(Boolean) });
          });
        });
      };
      const stop = render.onPictureStateChanged(event => {
        if (event.view === 'stage') load();
      });
      load();
      return () => {
        cancelled = true;
        cancelAnimationFrame(frame);
        stop();
      };
    }, [hasNotes, chinese, render, pageId, paperOffscreen]);
    useEffect(() => render?.onInvalidated(({ pages, scope }) => {
      if (!pages.some(ref => ref.objectNumber === pageId) ||
          (scope === 'content' && marginCache.installingFallback)) return;
      setRevision(value => value + 1);
    }), [render, pageId, marginCache]);
    useEffect(() => {
      if (!hasNotes || !render || cached) return;
      let controller;
      let frame;
      const scan = () => {
        if (controller || (!paperOffscreen && render.getPictureState(pageRef, 'stage').status !== 'ready')) return;
        const job = new AbortController();
        controller = job;
        frame = requestAnimationFrame(() => {
          void scanPaperMargins(render, pageRef, rotation, job.signal).then(margins => {
            if (!job.signal.aborted) setPaperScan({ rotation, revision, margins });
          }).catch(() => {
            // If the page can't be sampled, keep the notes outside its paper.
            if (!job.signal.aborted) setPaperScan({ rotation, revision, margins: null });
          });
        });
      };
      scan();
      const stopPicture = render.onPictureStateChanged(event => {
        if (event.view === 'stage') scan();
      });
      return () => {
        controller?.abort();
        cancelAnimationFrame(frame);
        stopPicture();
      };
    }, [hasNotes, render, pageId, rotation, revision, Boolean(cached), paperOffscreen]);
    const measureKey = `${cacheKey}:${signature}`;
    useLayoutEffect(() => {
      if (!hasNotes || cached || !fontReady || !markdownReady || !overlay.current) return;
      const cards = [...overlay.current.querySelectorAll('.oc-margin-note')];
      const sizes = Object.fromEntries(cards.map(card => {
        const text = card.firstElementChild;
        return [card.dataset.noteKey, { height: card.offsetHeight, inkBottom: text.offsetTop + text.offsetHeight }];
      }));
      setMeasurements({ key: measureKey, sizes });
    }, [hasNotes, Boolean(cached), fontReady, markdownReady, measureKey, page.height]);
    const scanReady = paperScan?.rotation === rotation && paperScan.revision === revision;
    const settled = hasNotes && fontReady && markdownReady && measurements?.key === measureKey && scanReady;
    // Layout is in page units; scrolling and zooming only move the rendered result.
    const notes = useMemo(() => {
      if (cached) return cached.cards.map(({ index, ...card }) => {
        const note = pageNotes[index];
        return { ...note, ...card, key: commentKey(note.annotation.ref) };
      });
      return settled ? layoutMarginNotes(pageNotes, pageWidth, page.height, page.transform, measurements.sizes,
        page.width, paperScan.margins) : EMPTY;
    }, [cached, settled, pageNotes, pageWidth, page.width, page.height, rotation, measurements, paperScan]);
    useLayoutEffect(() => {
      if (!notes.length || cached) return;
      const bounds = { left: 0, right: 0 };
      for (const note of notes) bounds[note.side] = Math.max(bounds[note.side], GAP + note.x + NOTE_WIDTH);
      const target = overlay.current;
      const indices = new Map(pageNotes.map((note, index) => [commentKey(note.annotation.ref), index]));
      const cards = notes.map(({ key, side, x, top, height }) =>
        ({ index: indices.get(key), side, x, top, height }));
      const entry = { signature, bounds, cards, rotation, viewRotation, fontSize, width: page.width, height: page.height };
      const detail = { cacheKey, entry, persist: fonts.loaded && Boolean(paperScan.margins) };
      let cancelled = false;
      queueMicrotask(() => {
        if (!cancelled && target?.isConnected) {
          target.dispatchEvent(new CustomEvent(MARGIN_NOTE_LAYOUT_EVENT, { bubbles: true, composed: true, detail }));
        }
      });
      return () => { cancelled = true; };
    }, [notes, cached, pageNotes, cacheKey, signature, rotation, viewRotation, fontSize, page.width, page.height, fonts, paperScan]);
    if (!hasNotes) return null;
    const maxHeight = Math.min(MAX_NOTE_HEIGHT, page.height);
    if (!notes.length) {
      return jsx('div', { ref: overlay, style: { visibility: 'hidden' }, 'aria-hidden': true,
        children: pageNotes.map(({ annotation, text }) => {
          const key = commentKey(annotation.ref);
          return jsx('button', {
            className: 'oc-margin-note',
            'data-note-key': key,
            style: { width: NOTE_WIDTH, minHeight: Math.min(NOTE_WIDTH, maxHeight), maxHeight },
            children: jsx('span', { className: 'oc-note-body', children: noteBodies.get(text) }),
          }, key);
        }),
      });
    }
    const children = notes.map(note => {
      const { annotation, key, side, text } = note;
      const distance = GAP + note.x;
      const left = side === 'left'
        ? frame.left - (distance + NOTE_WIDTH) * zoom
        : frame.left + page.transform.viewWidth + distance * zoom;
      const ink = /^#[\da-f]{6}$/i.test(annotation.color) ? annotation.color : '#eabe53';
      const label = translate('openchamber.margin.open', { fallback: 'Open comment' });
      return jsx('button', {
        type: 'button',
        className: 'oc-margin-note',
        'data-note-key': key,
        title: `${text}\n\n${label}`,
        'aria-label': `${label}: ${text}`,
        style: {
          top: frame.top + note.top * zoom,
          left,
          width: NOTE_WIDTH,
          height: note.height,
          transform: `scale(${zoom})`,
          '--oc-note-ink': ink,
        },
        onClick: () => commands.select(annotation.ref),
        children: jsx('span', {
          className: 'oc-note-body',
          style: { visibility: fontReady && markdownReady ? undefined : 'hidden' },
          children: noteBodies.get(text),
        }),
      }, key);
    });
    return jsx('div', { ref: overlay, children });
  };
}
