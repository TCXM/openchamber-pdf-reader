import { AnnotationToken, CommandsToken, DocumentsToken, SelectionToken, ShellToken } from '@embedpdf/viewer/portable';
import { connectHost, GUEST_FILE_EDITOR_CONTENT_MAX } from '@openchamber/sdk';
import { highlightDefaults } from './annotation-colors.js';
import { commentKey, inlineCommentSurface, inlineCommentTarget } from './inline-comment.js';
import viewerControlsCss from './viewer-controls.css';

const host = connectHost();
const reader = document.querySelector('#reader');
const status = document.querySelector('#status');
let current;
let theme;
let locale = navigator.language;
let readerAssets;
let paperColor = 'original';
let paperPreference;
let paperStorage;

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
  element.appState = { paperColor };
}

function text(english, chinese) {
  return /^zh(?:-|$)/i.test(locale) ? chinese : english;
}

function applyAppearance(element) {
  if (!theme) return;
  const { mode, tokens } = theme;
  element.theme = {
    preference: mode,
    tokens: {
      accent: tokens.primary,
      background: tokens.background,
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
  if (!paperPreference) {
    paperStorage = context.features?.deviceStorage ? { scope: 'device' } : undefined;
    paperPreference = host.storage.get('paper-color', paperStorage).then(saved => {
      if (saved === 'sepia') paperColor = saved;
    }).catch(console.error);
  }
  document.documentElement.lang = locale;
  document.documentElement.style.colorScheme = theme.mode;
  for (const name of ['background', 'foreground', 'muted']) {
    document.documentElement.style.setProperty(`--oc-${name}`, theme.tokens[name]);
  }
  if (current) {
    current.element.locale = locale;
    applyAppearance(current.element);
  } else {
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
  'zh-CN': { 'openchamber.ask': '问 AI', 'openchamber.paper.original': '原色', 'openchamber.paper.sepia': '米色' },
  'zh-TW': { 'openchamber.ask': '問 AI', 'openchamber.paper.original': '原色', 'openchamber.paper.sepia': '米色' },
};

const annotationTools = [
  { id: 'highlight', defaults: highlightDefaults },
  ...['square', 'circle', 'line', 'arrow', 'polygon', 'polyline', 'free-text-callout']
    .map(id => ({ id, defaults: { strokeWidth: 1.5 } })),
  { id: 'ink', defaults: { strokeWidth: 2 } },
  { id: 'free-text', defaults: { strokeWidth: 1 } },
];

async function fetchAsset(name) {
  const response = await fetch(new URL(name, document.baseURI));
  if (!response.ok) throw new Error(`Could not load ${name}: ${response.status}`);
  return response;
}

function loadReaderAssets() {
  readerAssets ??= Promise.all([
    fetchAsset('embedpdf-worker.js').then(response => response.text()),
    fetchAsset('cjk-font.json').then(response => response.json())
      .then(base64 => Uint8Array.from(atob(base64), character => character.charCodeAt(0))),
  ]).catch(error => {
    readerAssets = undefined;
    throw error;
  });
  return readerAssets;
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

host.onFileOpen(async file => {
  if (file.encoding !== 'binary' || !file.bytes.byteLength) {
    host.reportFileUnsupported();
    return;
  }
  if (current?.path === file.path &&
      (sameBytes(current.savedBytes, file.bytes) || sameBytes(current.snapshot?.bytes, file.bytes))) {
    current.readOnly = file.readOnly;
    current.element.readOnly = file.readOnly;
    return;
  }

  const element = document.createElement('embedpdf-viewer');
  const state = {
    element,
    path: file.path,
    readOnly: file.readOnly,
    savedBytes: file.bytes,
    version: 0,
    savedVersion: 0,
  };
  current = state;
  reader.replaceChildren();
  status.textContent = text('Opening PDF…', '正在打开 PDF…');
  status.hidden = false;

  let workerSource;
  let cjkFont;
  try {
    const [assets] = await Promise.all([loadReaderAssets(), paperPreference]);
    [workerSource, cjkFont] = assets;
  } catch (error) {
    if (current !== state) return;
    console.error(error);
    status.textContent = text('Could not load the PDF reader. Reopen the file to retry.', '无法加载 PDF 阅读器。请关闭文件后重试。');
    return;
  }
  if (current !== state) return;
  element.config = {
    src: { kind: 'bytes', bytes: file.bytes.slice() },
    engine: {
      worker: () => startWorker(workerSource),
      encoderWorker: false,
      fallbackFonts: [{ key: 'droid-sans-fallback', familyName: 'Droid Sans Fallback', data: cjkFont }],
    },
    locale,
    strings,
    appState: { paperColor },
    plugins: { annotation: { tools: annotationTools } },
    readOnly: state.readOnly,
    icons: { 'ask-ai': askIcon },
    layout: layout => layout
      .replace('selection:copy', 'openchamber:ask-selection')
      .add('openchamber:ask-note', { to: 'annotation', after: 'annotation:comment' })
      .remove('menu:document', { from: 'main' })
      .addMenu('view', [
        ...layout.toJSON().menus.view,
        { title: text('Paper color', '纸张颜色'), items: paperCommands.map(command => command.id) },
      ]),
    commands: [
      ...paperCommands,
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
  applyAppearance(element);
  element.addEventListener('epdf:ready', () => {
    if (current !== state) return;
    // EmbedPDF renders its toolbars and icons inside a shadow root.
    const style = document.createElement('style');
    style.textContent = viewerControlsCss;
    element.shadowRoot.append(style);
    watchFile(state, element.viewer);
  }, { once: true });
  reader.replaceChildren(element);
  status.hidden = true;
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
  host.reportFileChange({ dirty: current.version !== current.savedVersion, edited: false });
});

async function quoteInChat(file, context, pageRefs, readText, isNote = false) {
  const documents = context.get(DocumentsToken);
  const pages = pageRefs.map(page => documents.getPageIndex(page) + 1).filter(page => page > 0);
  try {
    const selected = (await readText()).trim();
    if (current !== file || !selected) return;
    const excerpt = selected.length > 8000 ? `${selected.slice(0, 8000)}…` : selected;
    const quote = excerpt.split(/\r?\n/).map(line => `> ${line}`).join('\n');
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
