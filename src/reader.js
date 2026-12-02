import { localEngine } from '@embedpdf/engine/portable';
import { ActionsToken, AnnotationToken, CommandsToken, DocumentsToken, RenderToken, SelectionToken, ShellToken, StageToken } from '@embedpdf/viewer/portable';
import { connectHost, GUEST_FILE_EDITOR_CONTENT_MAX } from '@openchamber/sdk';
import { highlightDefaults } from './annotation-colors.js';
import { commentKey, inlineCommentSurface, inlineCommentTarget } from './inline-comment.js';
import { MARGIN_NOTE_LAYOUT_EVENT, marginNotesOf } from './margin-notes.js';
import { MARGIN_CACHE_VERSION, marginCacheBounds, pdfLayoutIdentity, readMarginCache } from './margin-note-cache.js';
import { chooseNoteFonts, normalizeNoteFonts, noteFontStack } from './note-font-picker.js';
import { canRestore, isPaperOffscreen, readingPositionKey, rememberReadingPosition, savedCanvas } from './reading-position.js';
import viewerControlsCss from './viewer-controls.css';
import { readViewerAsset } from './viewer-assets.js';

const host = connectHost();
const reader = document.querySelector('#reader');
const status = document.querySelector('#status');
const OPENING_HINT_DELAY = 150;
// Snap tile requests up to a nearby resolution so a continuous gesture can
// reuse in-flight tiles. The last rung matches EmbedPDF's exact-mode ceiling.
const TILE_ZOOM_LEVELS = Array.from({ length: 57 }, (_, index) => 2 ** ((index - 28) / 4));
let openingTimer;
let opening = false;
let current;
let theme;
let locale = navigator.language;
let workerSource;
let fontBytes;
let wasmBytes;
let warmedEngine;
let paperColor = 'original';
let readerPreferences;
let paperStorage;
let directory;

const marginFontSizes = [11, 12, 15];
let marginFontSize = 12;
let marginFonts = normalizeNoteFonts();
const marginFontCommands = marginFontSizes.map(size => ({
  id: `openchamber:margin-font-${size}`,
  label: `${size} px`,
  active: ({ appState }) => appState?.marginFontSize === size,
  run: () => {
    if (!current) return;
    marginFontSize = size;
    applyMarginFont(current.element);
    return host.storage.set('margin-note-font-size', size, paperStorage).catch(console.error);
  },
}));

function applyMarginFont(element) {
  element.style.setProperty('--oc-margin-note-font-size', `${marginFontSize}px`);
  element.style.setProperty('--oc-margin-note-font', noteFontStack(marginFonts.latin));
  element.style.setProperty('--oc-margin-note-font-chinese', noteFontStack(marginFonts.chinese));
  element.appState = { ...element.appState, marginFontSize, marginFontKey: JSON.stringify(marginFonts) };
}

const paperColors = {
  original: { fill: '#fff', label: 'Original' },
  sepia: { fill: '#f5ecd9', label: 'Sepia' },
};
const paperCommands = Object.keys(paperColors).map(color => ({
  id: `openchamber:paper-${color}`,
  label: paperColors[color].label,
  labelKey: `openchamber.paper.${color}`,
  active: ({ appState }) => appState?.paperColor === color,
  run: () => {
    paperColor = color;
    applyPaperColor(current.element);
    return host.storage.set('paper-color', color, paperStorage).catch(console.error);
  },
}));

function applyPaperColor(element) {
  element.style.setProperty('--oc-pdf-paper', paperColors[paperColor].fill);
  element.appState = { ...element.appState, paperColor };
}

function text(english, chinese) {
  return /^zh(?:-|$)/i.test(locale) ? chinese : english;
}

function setStatusVisible(visible) {
  status.classList.toggle('reader-status-visible', visible);
  status.setAttribute('aria-hidden', String(!visible));
}

function showOpening(delay = OPENING_HINT_DELAY) {
  if (opening) return;
  opening = true;
  status.classList.remove('reader-notice');
  setStatusVisible(false);
  status.textContent = text('Opening PDF…', '正在打开 PDF…');
  openingTimer = setTimeout(() => setStatusVisible(true), delay);
}

function finishOpening() {
  opening = false;
  clearTimeout(openingTimer);
  setStatusVisible(false);
}

function showStatusError(message, notice = false) {
  finishOpening();
  status.textContent = message;
  status.classList.toggle('reader-notice', notice);
  setStatusVisible(true);
}

function applyAppearance(element) {
  if (!theme) return;
  const { mode, tokens } = theme;
  element.style.setProperty('--oc-pdf-panel-font', tokens.font);
  element.style.setProperty('--oc-pdf-panel-font-size', tokens.fontSize ?? '13px');
  element.theme = {
    preference: mode,
    tokens: {
      accent: tokens.primary,
      // EmbedPDF also uses its app background while the document opens.
      background: tokens.mutedSurface,
      surface: tokens.background,
      'surface-raised': tokens.elevated,
      canvas: tokens.mutedSurface,
      text: tokens.foreground,
      'text-muted': tokens.muted,
      border: tokens.border,
      hover: tokens.hover,
    },
  };
}

host.onReady(context => {
  ({ theme, locale } = context);
  directory = context.directory;
  if (!readerPreferences) {
    paperStorage = context.features?.deviceStorage ? { scope: 'device' } : undefined;
    readerPreferences = Promise.all([
      host.storage.get('paper-color', paperStorage).then(saved => {
        if (saved === 'sepia') paperColor = saved;
      }).catch(console.error),
      host.storage.get('margin-note-font-size', paperStorage).then(saved => {
        if (marginFontSizes.includes(saved)) marginFontSize = saved;
      }).catch(console.error),
      paperStorage && host.storage.get('margin-note-font-family', paperStorage).then(saved => {
        marginFonts = normalizeNoteFonts(saved);
      }).catch(console.error),
    ]);
  }
  document.documentElement.lang = locale;
  document.documentElement.style.colorScheme = theme.mode;
  document.documentElement.style.setProperty('--oc-pdf-canvas', theme.tokens.mutedSurface);
  for (const name of ['background', 'foreground', 'muted', 'border']) {
    document.documentElement.style.setProperty(`--oc-${name}`, theme.tokens[name]);
  }
  if (current) {
    current.element.locale = locale;
    applyAppearance(current.element);
  }
  if (opening) {
    status.textContent = text('Opening PDF…', '正在打开 PDF…');
  }
});

function sameBytes(left, right) {
  return left?.byteLength === right.byteLength && left.every((byte, index) => byte === right[index]);
}

function selectedNote(context) {
  return context.tryGet(AnnotationToken)?.selection.getSelected().find(annotation => annotation.contents?.trim());
}

const askIcon = [
  'M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.6-3.2A7.5 7.5 0 1 1 20 11.5Z',
  'm12.5 7.5 1.1 2.9 2.9 1.1-2.9 1.1-1.1 2.9-1.1-2.9-2.9-1.1 2.9-1.1z',
];

const askLabel = { label: 'Ask AI', labelKey: 'openchamber.ask', icon: 'ask-ai' };
const strings = {
  'zh-CN': {
    'openchamber.ask': '问 AI', 'openchamber.paper.original': '原色', 'openchamber.paper.sepia': '米色',
    'openchamber.margin.toggle': '显示页边便签',
    'openchamber.margin.open': '打开批注',
  },
  'zh-TW': {
    'openchamber.ask': '問 AI', 'openchamber.paper.original': '原色', 'openchamber.paper.sepia': '米色',
    'openchamber.margin.toggle': '顯示頁邊便箋',
    'openchamber.margin.open': '打開註解',
  },
};

const annotationTools = [
  { id: 'highlight', defaults: highlightDefaults },
  ...['square', 'circle', 'line', 'arrow', 'polygon', 'polyline', 'free-text-callout']
    .map(id => ({ id, defaults: { strokeWidth: 1.5 } })),
  { id: 'ink', defaults: { strokeWidth: 2 } },
  { id: 'free-text', defaults: { strokeWidth: 1 } },
];

async function loadGzipAsset(name) {
  const encoded = JSON.parse(await readViewerAsset(name));
  const packed = Uint8Array.fromBase64
    ? Uint8Array.fromBase64(encoded)
    : Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

function loadWorkerSource() {
  workerSource ??= readViewerAsset('embedpdf-worker.js').catch(error => {
    workerSource = undefined;
    throw error;
  });
  return workerSource;
}

function loadCjkFont() {
  fontBytes ??= loadGzipAsset('cjk-font-gzip.json')
    .then(bytes => new Uint8Array(bytes))
    .catch(error => {
      fontBytes = undefined;
      throw error;
    });
  return fontBytes;
}

function loadPdfium() {
  wasmBytes ??= loadGzipAsset('pdfium-wasm.json').catch(error => {
    wasmBytes = undefined;
    throw error;
  });
  return wasmBytes;
}

function startWorker(source) {
  // OpenChamber's sandbox has an opaque origin. A classic blob worker can start
  // there; a module worker from the same blob fails its origin check.
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    const worker = new Worker(url);
    const release = () => URL.revokeObjectURL(url);
    worker.addEventListener('message', release, { once: true });
    worker.addEventListener('error', release, { once: true });
    return worker;
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function createPdfEngine(workerScript, wasm) {
  return localEngine({
    worker: () => startWorker(workerScript),
    wasmLoader: () => wasm,
    encoderWorker: false,
  });
}

async function enableAnnotationFont(state, engine) {
  if (current !== state) return;
  try {
    const data = await loadCjkFont();
    if (current !== state) return;
    // Both registration and activation emit fonts.changed. Repaint the PDF
    // without dropping the cached note bounds underneath the restored camera.
    state.marginCache.installingFallback = true;
    try {
      const font = await engine.fonts.register({
        key: 'droid-sans-fallback', familyName: 'Droid Sans Fallback', data,
      });
      if (current !== state) return;
      await engine.fonts.addFallback(font);
    } finally {
      state.marginCache.installingFallback = false;
    }
    if (current !== state) return;
    state.fontReady = true;
    state.element.readOnly = state.readOnly;
  } catch (error) {
    if (current !== state) return;
    console.error(error);
    showStatusError(text('Could not load the annotation font. Reopen the file to enable editing.', '无法加载批注字体，请重新打开 PDF 后再编辑。'), true);
  }
}

function watchFirstPicture(state, stage, render, engine) {
  const { element } = state;
  let restored = !element.hasAttribute('data-oc-restoring-view');
  let frame;

  function checkPicture() {
    if (!restored || frame !== undefined || current !== state) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      if (current !== state) return;
      const page = stage.getCurrentPage();
      if (!page) return;
      const { status } = render.getPictureState(page, 'stage');
      // At the edge of the canvas there may be no paper pixels to paint.
      const paperOffscreen = isPaperOffscreen(stage.getPageBox(page), stage.getViewportSize());
      if (!paperOffscreen && status !== 'ready' && status !== 'error' && status !== 'forbidden') return;
      element.removeAttribute('data-oc-restoring-view');
      finishOpening();
      stopPicture();
      // Let the page paint before loading anything used only by annotations.
      frame = requestAnimationFrame(() => {
        void loadOpeningMarginCache(state);
        if (!state.fontReady) void enableAnnotationFont(state, engine);
      });
    });
  }

  const stopPicture = render.onPictureStateChanged(event => {
    if (event.view === 'stage') checkPicture();
  });
  checkPicture();
  return {
    restored() {
      restored = true;
      checkPicture();
    },
    stop() {
      cancelAnimationFrame(frame);
      stopPicture();
    },
  };
}

function watchFile(file, viewer) {
  file.viewer = viewer;
  const markEdited = () => {
    if (current !== file || file.readOnly) return;
    file.version += 1;
    host.reportFileChange({ dirty: true, edited: true });
  };
  // Follow committed annotation edits individually so a later edit stays dirty even
  // if it arrives while an earlier snapshot is being written to disk.
  viewer.watch(
    () => viewer.tryGet('annotation'),
    annotation => {
      if (!annotation) return;
      annotation.onCreated(markEdited);
      annotation.onUpdated(markEdited);
      annotation.onDeleted(markEdited);
      annotation.onReordered(markEdited);
    },
    { immediate: true },
  );
  // Also catch edits made by a viewer tool outside the annotation plugin.
  viewer.documents.onUnsavedChangesChanged(event => {
    if (event.hasUnsavedChanges && file.version === file.savedVersion) markEdited();
  });
}

function layoutFingerprint(state) {
  return state.fingerprint ??= pdfLayoutIdentity(state.savedBytes).catch(() => null);
}

async function loadOpeningMarginCache(state) {
  if (current !== state || state.element.appState.marginCacheReady) return;
  const saved = await host.storage.get(state.layoutKey, state.positionStorage).catch(() => undefined);
  const digest = saved ? await layoutFingerprint(state) : null;
  if (current !== state) return;
  if (!state.version) {
    state.marginCache.entries = readMarginCache(saved, state.layoutIdentity, digest);
  }
  state.element.appState = { ...state.element.appState, marginCacheReady: true };
}

async function persistMarginCache(state) {
  if (state.version !== state.savedVersion) return;
  const bytesAtSave = state.savedBytes;
  const fingerprint = await layoutFingerprint(state);
  if (!fingerprint || state.savedBytes !== bytesAtSave || state.version !== state.savedVersion) return;
  const entries = {};
  let bytes = 512 + new TextEncoder().encode(state.layoutIdentity).length;
  for (const [key, entry] of Object.entries(state.marginCache.entries).reverse()) {
    if (!entry.persist) continue;
    bytes += JSON.stringify(entry).length + key.length + 8;
    if (bytes > 60_000) break;
    entries[key] = entry;
  }
  const snapshot = { version: MARGIN_CACHE_VERSION, identity: state.layoutIdentity, fingerprint, entries };
  state.layoutWrite = (state.layoutWrite ?? Promise.resolve())
    .then(() => host.storage.set(state.layoutKey, snapshot, state.positionStorage))
    .catch(console.warn);
}

function watchMarginFrame(state, viewer, stage, render) {
  const { element, marginCache } = state;
  const original = { ...stage.getSettings().pageFrame, left: 0, right: 0 };
  let openingCanvas = state.openingCanvas;
  let pending = false;
  let stopped = false;
  const updateFrame = () => {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      if (stopped) return;
      const { marginNotes, marginFontSize, marginFontKey } = element.appState;
      const rotation = stage.getSettings().viewRotation;
      const bounds = marginNotes ? marginCacheBounds(marginCache.entries, marginFontSize, marginFontKey, rotation)
        : original;
      if (openingCanvas && marginNotes && rotation === openingCanvas.rotation &&
          marginFontSize === state.openingFontSize && marginFontKey === state.openingFontKey) {
        if (bounds.left >= openingCanvas.left && bounds.right >= openingCanvas.right) openingCanvas = null;
        else {
          bounds.left = Math.max(bounds.left, openingCanvas.left);
          bounds.right = Math.max(bounds.right, openingCanvas.right);
        }
      } else openingCanvas = null;
      const pageFrame = { ...original, left: Math.ceil(bounds.left), right: Math.ceil(bounds.right) };
      const previous = stage.getSettings().pageFrame;
      if (pageFrame.left !== previous.left || pageFrame.right !== previous.right) {
        stage.updateSettings({ pageFrame });
      }
    });
  };
  const onLayout = ({ detail }) => {
    const { cacheKey, entry, persist } = detail;
    marginCache.entries[cacheKey] = { ...entry, persist };
    updateFrame();
    if (persist) persistMarginCache(state);
  };
  element.addEventListener(MARGIN_NOTE_LAYOUT_EVENT, onLayout);
  const stopWatching = viewer.watch(() => {
    const { marginNotes, marginFontSize, marginFontKey, marginCacheReady } = element.appState;
    return `${marginNotes}:${marginFontSize}:${marginCacheReady}:${stage.getSettings().viewRotation}:${marginFontKey}`;
  }, updateFrame, { immediate: true });
  const stopInvalidation = render.onInvalidated(({ pages, scope }) => {
    if (scope === 'content' && marginCache.installingFallback) return;
    const indices = new Set(pages.map(ref => viewer.documents.getPageIndex(ref)));
    const affected = Object.keys(marginCache.entries).filter(key => indices.has(Number(key.split(':', 1)[0])));
    if (!affected.length) return;
    // Keep the old extents until the replacement layout is ready. Shrinking
    // the stage here would clamp a camera looking at the notes back to paper.
    for (const key of affected) {
      marginCache.entries[key] = { ...marginCache.entries[key], stale: true, persist: false };
    }
    persistMarginCache(state);
  });
  const stopWatchingNotes = viewer.watch(() => {
    const annotations = viewer.tryGet(AnnotationToken);
    return annotations ? marginNotesOf(annotations.comments.listThreads()) : null;
  }, notes => {
    if (!notes) return;
    const pagesWithNotes = new Set(notes.map(note => viewer.documents.getPageIndex(note.annotation.ref.page)));
    let removed = false;
    for (const key of Object.keys(marginCache.entries)) {
      if (pagesWithNotes.has(Number(key.split(':', 1)[0]))) continue;
      delete marginCache.entries[key];
      removed = true;
    }
    if (!removed) return;
    openingCanvas = null;
    updateFrame();
    persistMarginCache(state);
  });
  return () => {
    stopped = true;
    stopWatching();
    stopInvalidation();
    stopWatchingNotes();
    element.removeEventListener(MARGIN_NOTE_LAYOUT_EVENT, onLayout);
  };
}

host.onFileOpen(async file => {
  if (file.encoding !== 'binary' || !file.bytes.byteLength) {
    finishOpening();
    host.reportFileUnsupported();
    return;
  }
  if (current?.path === file.path &&
      (sameBytes(current.savedBytes, file.bytes) || sameBytes(current.snapshot?.bytes, file.bytes))) {
    current.readOnly = file.readOnly;
    current.element.readOnly = file.readOnly || !current.fontReady;
    return;
  }

  const element = document.createElement('embedpdf-viewer');
  current?.stopRemembering?.();
  const position = readingPositionKey(directory, file.path);
  const positionStorage = paperStorage;
  const savedPosition = host.storage.get(position.key, positionStorage).catch(() => undefined);
  const layoutKey = position.key.replace('reading-position:', 'margin-layout:');
  const state = {
    element,
    path: file.path,
    readOnly: file.readOnly,
    savedBytes: file.bytes,
    version: 0,
    savedVersion: 0,
    layoutKey,
    layoutIdentity: position.identity,
    positionStorage,
    marginCache: { entries: {} },
  };
  current = state;
  reader.replaceChildren();
  showOpening();

  const wasm = loadPdfium();
  // Observe early failure before the viewer takes over this promise.
  void wasm.catch(() => {});
  let workerScript;
  try {
    const [source, saved] = await Promise.all([loadWorkerSource(), savedPosition, readerPreferences]);
    workerScript = source;
    if (saved?.identity === position.identity) state.viewpoint = saved.viewpoint;
  } catch (error) {
    if (current !== state) return;
    console.error(error);
    showStatusError(text('Could not load the PDF reader. Reopen the file to retry.', '无法加载 PDF 阅读器。请关闭文件后重试。'));
    return;
  }
  if (current !== state) return;
  element.toggleAttribute('data-oc-restoring-view', canRestore(state.viewpoint));
  const compactPanels = matchMedia('not (pointer: coarse)').matches;
  state.openingCanvas = canRestore(state.viewpoint) ? savedCanvas(state.viewpoint) : null;
  state.openingFontSize = marginFontSize;
  state.openingFontKey = JSON.stringify(marginFonts);
  const rotation = state.openingCanvas?.rotation ?? 0;
  let engine;
  element.config = {
    fallback: false,
    src: { kind: 'bytes', bytes: file.bytes.slice() },
    // The factory lets EmbedPDF close the engine when this viewer unmounts.
    engine: () => {
      const standby = warmedEngine;
      warmedEngine = undefined;
      // A failed preload can be retried with a new WASM promise.
      if (standby && wasm !== startupWasm) void standby.destroy().catch(console.error);
      engine = wasm === startupWasm && standby ? standby : createPdfEngine(workerScript, wasm);
      return engine;
    },
    locale,
    strings,
    appState: { paperColor, marginNotes: true, marginCache: state.marginCache, marginFontSize, marginFontKey: state.openingFontKey, marginCacheReady: false },
    plugins: {
      stage: { openingViewpoint: state.viewpoint, viewRotation: rotation, pageFrame: {
        top: 0,
        bottom: 0,
        left: Math.ceil(state.openingCanvas?.left ?? 0),
        right: Math.ceil(state.openingCanvas?.right ?? 0),
      } },
      ...(compactPanels && {
        thumbnails: { zoom: { pageWidth: 112 }, padding: 10, gap: { px: 8 }, pageFrame: { top: 0, right: 0, bottom: 16, left: 0 } },
      }),
      annotation: { tools: annotationTools },
      render: { tiles: { quantize: TILE_ZOOM_LEVELS, settleMs: 0 } },
    },
    readOnly: true,
    icons: { 'ask-ai': askIcon },
    layout: layout => (compactPanels ? layout
      .panels({ width: { initial: 244 } })
      .panel('thumbnails', { width: { initial: 200 } }) : layout)
      .replace('selection:copy', 'openchamber:ask-selection')
      .add('openchamber:ask-note', { to: 'annotation', after: 'annotation:comment' })
      .remove('menu:document', { from: 'main' })
      .addMenu('view', [
        ...layout.toJSON().menus.view,
        { title: text('Margin notes', '页边便签'), items: ['openchamber:margin-notes', 'openchamber:note-font'] },
        { title: text('Note text size', '便签字号'), items: marginFontCommands.map(command => command.id) },
        { title: text('Paper color', '纸张颜色'), items: paperCommands.map(command => command.id) },
      ]),
    commands: [
      ...paperCommands,
      ...marginFontCommands,
      {
        id: 'openchamber:note-font',
        label: text('Font…', '字体…'),
        run: () => chooseNoteFonts(marginFonts, text, fonts => {
          if (marginFonts.latin === fonts.latin && marginFonts.chinese === fonts.chinese) return;
          marginFonts = fonts;
          if (current) applyMarginFont(current.element);
          if (paperStorage) void host.storage.set('margin-note-font-family', fonts, paperStorage).catch(console.error);
        }, url => host.openUrl(url)),
      },
      {
        id: 'openchamber:margin-notes',
        label: 'Show margin notes',
        labelKey: 'openchamber.margin.toggle',
        active: ({ appState }) => appState?.marginNotes !== false,
        run: () => {
          element.appState = { ...element.appState, marginNotes: !element.appState.marginNotes };
        },
      },
      {
        id: 'annotation:comment',
        run: context => {
          const shell = context.get(ShellToken);
          const annotations = context.tryGet(AnnotationToken);
          const selected = inlineCommentTarget(annotations);
          const thread = selected && annotations.comments.getThread(selected.ref);
          if (!shell.isOpen('comments') && thread) {
            shell.open(inlineCommentSurface, { props: { ref: commentKey(thread.root.ref) } });
          } else {
            return context.get(CommandsToken).execute('panel:comments', { documentId: context.documentId });
          }
        },
      },
      {
        id: 'openchamber:ask-selection',
        ...askLabel,
        categories: ['text.copy'],
        visible: context => {
          const selection = context.tryGet(SelectionToken);
          return selection?.canCopy() && selection.hasSelection();
        },
        run: context => {
          const selection = context.tryGet(SelectionToken);
          if (selection?.canCopy() && selection.hasSelection()) {
            return quoteInChat(state, context, selection.listSelectedPages(), () => selection.readText());
          }
        },
      },
      {
        id: 'openchamber:ask-note',
        ...askLabel,
        visible: context => Boolean(selectedNote(context)),
        run: context => {
          const note = selectedNote(context);
          if (note) return quoteInChat(state, context, [note.ref.page], () => note.contents, true);
        },
      },
    ],
    features: {
      'documents.open': false,
      'documents.tabs': false,
      'documents.download': false,
      'documents.print': false,
      forms: false,
      signatures: false,
      pages: false,
      redaction: false,
      measurement: false,
      stamps: false,
      'attachments.adding': false,
    },
  };
  applyPaperColor(element);
  applyMarginFont(element);
  applyAppearance(element);
  element.addEventListener('epdf:ready', () => {
    if (current !== state) return;
    // EmbedPDF renders its toolbars and icons inside a shadow root.
    const style = document.createElement('style');
    style.textContent = viewerControlsCss;
    element.shadowRoot.append(style);
    watchFile(state, element.viewer);
    const handOffToViewer = () => {
      if (current === state) finishOpening();
    };
    element.viewer.documents.onLocked(handOffToViewer);
    element.viewer.documents.onOpenFailed(handOffToViewer);
    element.viewer.watch(
      () => element.viewer.tryGet(StageToken),
      stage => {
        state.stopRemembering?.();
        state.stopRemembering = undefined;
        const render = element.viewer.tryGet(RenderToken);
        if (!stage || !render || current !== state) return;
        const actions = element.viewer.tryGet(ActionsToken);
        const stopMarginFrame = watchMarginFrame(state, element.viewer, stage, render);
        const picture = watchFirstPicture(state, stage, render, engine);
        const stopRemembering = rememberReadingPosition(stage, actions, state.viewpoint, viewpoint => {
          state.viewpoint = viewpoint;
          void host.storage.set(position.key, { identity: position.identity, viewpoint }, positionStorage).catch(console.error);
        }, picture.restored);
        state.stopRemembering = () => {
          picture.stop();
          stopRemembering();
          stopMarginFrame();
        };
      },
      { immediate: true },
    );
  }, { once: true });
  reader.replaceChildren(element);
});

host.onFileSnapshot(async () => {
  const file = current;
  if (!file) throw new Error('No PDF has been opened.');
  if (file.version === file.savedVersion) {
    return { bytes: file.savedBytes, version: String(file.savedVersion) };
  }
  const version = String(file.version);
  if (file.snapshot?.version === version) return file.snapshot;

  const bytes = await file.viewer.documents.download();
  if (current !== file) throw new Error('The PDF changed while preparing it for save.');
  if (bytes.byteLength > GUEST_FILE_EDITOR_CONTENT_MAX) {
    throw new Error(text('This PDF exceeds OpenChamber’s 20 MB save limit.',
      '此 PDF 超过 OpenChamber 的 20 MB 保存上限。'));
  }
  file.snapshot = { bytes, version };
  return file.snapshot;
});

host.onFileSaved(version => {
  if (!current || current.snapshot?.version !== version) return;
  current.savedVersion = Number(version);
  current.savedBytes = current.snapshot.bytes;
  current.fingerprint = undefined;
  void persistMarginCache(current);
  host.reportFileChange({ dirty: current.version !== current.savedVersion, edited: false });
});

// Start the engine as soon as this file-editor iframe runs, while the host
// prepares the PDF and the reader looks up its last position.
showOpening(Math.max(0, OPENING_HINT_DELAY - performance.now()));
const startupWasm = loadPdfium();
void startupWasm.catch(() => {});
void loadWorkerSource().then(source => {
  warmedEngine = createPdfEngine(source, startupWasm);
  warmedEngine.warmup();
}).catch(() => {
  // The normal open path retries missing assets and reports startup errors.
});

async function quoteInChat(file, context, pageRefs, readText, isNote = false) {
  const documents = context.get(DocumentsToken);
  const pages = pageRefs.map(page => documents.getPageIndex(page) + 1).filter(page => page > 0);
  try {
    const selected = (await readText()).trim();
    if (current !== file || !selected) return;
    const excerpt = selected.length > 8000 ? `${selected.slice(0, 8000)}…` : selected;
    const quote = excerpt.split(/\r?\n/).map(line => `> ${line}`).join(isNote ? '\n' : '  \n');
    const first = pages.at(0);
    const last = pages.at(-1);
    const locator = first === last ? `p. ${first}` : `pp. ${first}–${last}`;
    const kind = isNote ? text('PDF note', 'PDF 批注') : 'PDF';
    const source = `${kind}: ${JSON.stringify(file.path.slice(-1000))}${first ? ` (${locator})` : ''}`;
    await host.compose({ mode: 'append', text: `${source}\n\n${quote}` });
  } catch {
    await host.toast({
      kind: 'error',
      message: text('Could not add the quote. Open a chat and try again.', '未能加入引用。打开一个聊天后再试。'),
    }).catch(console.error);
  }
}
