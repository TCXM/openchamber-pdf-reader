import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { annotationColors, highlightColors } from '../src/annotation-colors.js';

const inlineCommentModule = fileURLToPath(new URL('../src/inline-comment.js', import.meta.url));
const marginNotesModule = fileURLToPath(new URL('../src/margin-notes.js', import.meta.url));
const textLineBandsModule = fileURLToPath(new URL('../src/text-line-bands.js', import.meta.url));
const selectionReadingOrderModule = fileURLToPath(new URL('../src/selection-reading-order.js', import.meta.url));
const readingPositionModule = fileURLToPath(new URL('../src/reading-position.js', import.meta.url));

function replaceOnce(source, original, replacement) {
  const index = source.indexOf(original);
  if (index < 0 || source.indexOf(original, index + original.length) >= 0) {
    throw new Error(`Review the EmbedPDF build patch: expected exactly one ${JSON.stringify(original)}`);
  }
  return source.slice(0, index) + replacement + source.slice(index + original.length);
}

// Keep this local to the pinned EmbedPDF build. Its public viewer API does not
// let callers supply geometry for the selection overlay or native highlights.
export const highlightGeometry = {
  name: 'embedpdf-highlight-geometry',
  setup(build) {
    build.onLoad({ filter: /[/\\]@embedpdf[/\\]core[/\\]dist[/\\]index\.js$/ }, async ({ path }) => {
      // Registering an engine fallback emits fonts.changed for every open PDF.
      // It can request a repaint, but only a document transaction can dirty the file.
      const source = replaceOnce(await readFile(path, 'utf8'),
        'const changesDocument = (event) => event.type !== "stream.desynced"',
        `const changesDocument = (event) =>
  (event.type !== "fonts.changed" || !!event.origin.transaction) &&
  event.type !== "stream.desynced"`);
      return { contents: source, loader: 'js' };
    });

    build.onLoad({ filter: /[/\\]@embedpdf[/\\]viewer[/\\]dist[/\\]chunks[/\\]annotation-style-[^/\\]+\.js$/ }, async ({ path }) => {
      // The bundled style editor does not expose a color palette option.
      // Keep black and white available for shapes and free text.
      let source = replaceOnce(await readFile(path, 'utf8'), `[
  "#000000",
  "#5f6368",
  "#e44234",
  "#ff8b00",
  "#ffd500",
  "#00cc66",
  "#00b8d9",
  "#4a90e2",
  "#9b51e0",
  "#f272c8",
  "#a0522d",
  "#ffffff"
]`, JSON.stringify([...annotationColors, '#000000', '#ffffff']));
      source = replaceOnce(source, 'function he({ value: e, onSelect: a, allowTransparent: n }) {',
        'function he({ value: e, onSelect: a, allowTransparent: n, colors = re }) {');
      source = replaceOnce(source, 'children: [re.map((s) =>', 'children: [colors.map((s) =>');
      source = replaceOnce(source, 'function Ne({ spec: e, values: a, mixed: n, onChange: r, onChangeEach: s }) {',
        'function Ne({ spec: e, values: a, mixed: n, onChange: r, onChangeEach: s, highlight }) {');
      source = replaceOnce(source, '          allowTransparent: e.allowsNone,\n          onSelect: (l) => r({ [e.key]: l === "transparent" ? null : l })',
        `          allowTransparent: e.allowsNone,
          colors: highlight && e.key === "color" ? ${JSON.stringify(highlightColors)} : undefined,
          onSelect: (l) => r(highlight && e.key === "color"
            ? { color: l, opacity: 1 }
            : { [e.key]: l === "transparent" ? null : l })`);
      source = replaceOnce(source, '        onChangeEach: E\n      }, u.key)',
        '        onChangeEach: E,\n        highlight: f ? l.length > 0 && l.every(annotation => annotation.subtype === "highlight") : s === "highlight"\n      }, u.key)');
      return { contents: source, loader: 'js' };
    });

    build.onLoad({ filter: /[/\\]@embedpdf[/\\]viewer[/\\]dist[/\\]chunks[/\\]comments-panel-[^/\\]+\.js$/ }, async ({ path }) => {
      // Use the same localized type label as the annotation icon.
      let source = replaceOnce(await readFile(path, 'utf8'),
        'className: "text-fg truncate text-sm font-medium",\n                children: e.root.author ?? d("comments.anonymous")',
        'className: "oc-comment-type truncate",\n                children: d(u.labelKey, { fallback: u.label })');
      source = replaceOnce(source,
        'className: "text-fg-secondary min-w-0 truncate text-xs font-medium",\n        children: e.author ?? a("comments.anonymous")',
        'className: "oc-comment-type min-w-0 truncate",\n        children: a("comments.reply")');
      return { contents: source, loader: 'js' };
    });

    build.onLoad({ filter: /[/\\]@embedpdf[/\\]engine-core[/\\]dist[/\\]calibrate-[^/\\]+\.js$/ }, async ({ path }) => {
      let source = await readFile(path, 'utf8');
      // Cache normalized vertical bands from the engine's full-page line
      // segmentation. The selected characters still determine horizontal edges.
      source = replaceOnce(source, 'function textSegmentsForRange(layout, start, count) {', `\
import { groupInlineScripts, joinReorderedLines, normalizeLineBands } from ${JSON.stringify(textLineBandsModule)};
const pageLineBands = new WeakMap();
function lineBandsOf(layout) {
	let bands = pageLineBands.get(layout);
	if (bands) return bands;
	bands = new Array(layout.glyphs.length);
	let lines = textSegmentsForRange(layout, 0, layout.glyphs.length, true);
	if (layout.reorderedLines?.length) lines = joinReorderedLines(lines, layout.reorderedLines);
	const visualLines = normalizeLineBands(groupInlineScripts(lines));
	for (const line of visualLines) {
		bands.fill(line, line.firstGlyph, line.lastGlyph + 1);
	}
	const page = { bands, visualLines };
	pageLineBands.set(layout, page);
	return page;
}
function textSegmentsForRange(layout, start, count, fullPageBands = false) {`);
      source = replaceOnce(source, 'const layout = buildPageTextLayout(snapshot);',
        `\
const layout = buildPageTextLayout(snapshot);
	layout.reorderedLines = snapshot.reorderedLines;
	if (snapshot.reorderedLines) layout.lineEdges = new Set(snapshot.reorderedLines.flatMap(({ start, end }) => [start, end]));`);
      source = replaceOnce(source, 'segments: (range) => textSegmentsForRange(layout, range.start, range.count),', `\
segments: (range) => textSegmentsForRange(layout, range.start, range.count),
		visualLines: () => lineBandsOf(layout).visualLines,
		textGaps(from, to) {
			const { bands } = lineBandsOf(layout);
			const gaps = [];
			let previous = -1;
			for (let index = Math.max(0, from); index < Math.min(to, bands.length); index++) {
				if (isEmpty(layout.glyphs[index])) continue;
				if (previous >= 0 && index > previous + 1 && bands[previous] && bands[index]) {
					const before = bands[previous];
					const after = bands[index];
					gaps.push({ start: previous + 1, end: index, nextLine: before === after ? null : after.firstGlyph });
				}
				previous = index;
			}
			return gaps;
		},`);
      source = replaceOnce(source, 'segments: (range) => layout.segments(range).map((segment) => ({',
        'visualLines: layout.visualLines,\n\t\ttextGaps: layout.textGaps,\n\t\tsegments: (range) => layout.segments(range).map((segment) => ({');
      source = replaceOnce(source, '\tconst subRuns = [];\n\tfor (const run of layout.runs) {', `\
	const bands = fullPageBands ? null : lineBandsOf(layout).bands;
	const subRuns = [];
	for (const run of layout.runs) {`);
      source = replaceOnce(source, '\t\tlet charCountAcc = 0;', `\
\t\tlet inkBottom = Infinity;
\t\tlet inkTop = -Infinity;
\t\tlet firstGlyph;
\t\tlet lastGlyph;
\t\tlet charCountAcc = 0;`);
      source = replaceOnce(source, '\t\t\t\tif (avg > 0 && Math.abs(b.left - prevRight) > CHAR_DISTANCE_FACTOR * avg) flush();', `\
				const gap = b.left - prevRight;
				const previous = layout.glyphs[lastGlyph].loose;
				// PDFium already put these glyphs in one run. Justified prose
				// can space words farther apart than their average glyph width.
				const justifiedSpace = gap > 0 && gap <= 1.55 * Math.max(previous.top - previous.bottom, b.top - b.bottom)
					&& verticalOverlap(previous, b) >= VERTICAL_OVERLAP_THRESHOLD;
				if (bands ? bands[lastGlyph] !== bands[ci]
					: avg > 0 && Math.abs(gap) > CHAR_DISTANCE_FACTOR * avg && !justifiedSpace) flush();`);
      source = replaceOnce(source, '\t\t\t\tcharCount: charCountAcc,', `\
\t\t\t\tinkBottom,
\t\t\t\tinkTop,
\t\t\t\tfirstGlyph,
\t\t\t\tlastGlyph,
\t\t\t\tcharCount: charCountAcc,`);
      source = replaceOnce(source, '\t\t\tcharCountAcc = 0;', `\
\t\t\tinkBottom = Infinity;
\t\t\tinkTop = -Infinity;
\t\t\tcharCountAcc = 0;`);
      source = replaceOnce(source, '\t\t\tcharCountAcc++;', `\
\t\t\tif (charCountAcc === 0) firstGlyph = ci;
\t\t\tlastGlyph = ci;
\t\t\tconst band = fullPageBands ? (g.space ? null : g.tight) : bands[ci];
\t\t\tif (band) {
\t\t\t\tconst bottom = fullPageBands ? band.bottom : band.inkBottom;
\t\t\t\tconst top = fullPageBands ? band.top : band.inkTop;
\t\t\t\tif (bottom < top) {
\t\t\t\t\tinkBottom = Math.min(inkBottom, bottom);
\t\t\t\t\tinkTop = Math.max(inkTop, top);
\t\t\t\t}
\t\t\t}
\t\t\tcharCountAcc++;`);
      source = replaceOnce(source, '\treturn mergeAdjacentSubRuns(subRuns).map((m) => materializeSegment(layout, m));', `\
	const lines = mergeAdjacentSubRuns(subRuns, bands, layout.lineEdges);
	return fullPageBands ? lines : lines.map((line) => materializeSegment(layout, line));`);
      source = replaceOnce(source, 'function mergeAdjacentSubRuns(runs) {', 'function mergeAdjacentSubRuns(runs, bands, lineEdges) {');
      source = replaceOnce(source, 'prev.frame === run.frame && shouldMerge(prev, run)', `\
prev.frame === run.frame && !lineEdges?.has(run.firstGlyph) && (bands && bands[prev.lastGlyph] && bands[run.firstGlyph]
			? bands[prev.lastGlyph] === bands[run.firstGlyph]
			: shouldMerge(prev, run))`);
      source = replaceOnce(source, '\t\t\tframe: cur.frame,\n\t\t\tfirstX: cur.firstX,', `\
\t\t\tinkBottom: Math.min(cur.inkBottom, run.inkBottom),
\t\t\tinkTop: Math.max(cur.inkTop, run.inkTop),
\t\t\tfirstGlyph: cur.firstGlyph,
\t\t\tlastGlyph: run.lastGlyph,
\t\t\tcharCount: cur.charCount + run.charCount,
\t\t\tframe: cur.frame,
\t\t\tfirstX: cur.firstX,`);
      source = replaceOnce(source, '\t\t\t\trect: run.rect,\n\t\t\t\tframe: run.frame,', `\
\t\t\t\trect: run.rect,
\t\t\t\tinkBottom: run.inkBottom,
\t\t\t\tinkTop: run.inkTop,
\t\t\t\tfirstGlyph: run.firstGlyph,
\t\t\t\tlastGlyph: run.lastGlyph,
\t\t\t\tcharCount: run.charCount,
\t\t\t\tframe: run.frame,`);
      source = replaceOnce(source, '\t\tquad,\n\t\trect: m.frame', `\
\t\tquad,
\t\tinkQuad: m.inkBottom < m.inkTop
\t\t\t? quadOfFrameRect(frame, m.frame, { ...m.rect, bottom: m.inkBottom, top: m.inkTop })
\t\t\t: quad,
\t\trect: m.frame`);
      source = replaceOnce(source, '\t\t\tquad: unmirroredQuad(segment.quad),', `\
\t\t\tquad: unmirroredQuad(segment.quad),
\t\t\tinkQuad: unmirroredQuad(segment.inkQuad),`);
      return { contents: source, loader: 'js' };
    });

    build.onLoad({ filter: /[/\\]@embedpdf[/\\]plugin-selection[/\\]dist[/\\]index\.js$/ }, async ({ path }) => {
      let source = replaceOnce(await readFile(path, 'utf8'),
        'sameQuad(segment.quad, right[index].quad));',
        'sameQuad(segment.quad, right[index].quad)\n\t&& sameQuad(segment.inkQuad ?? segment.quad, right[index].inkQuad ?? right[index].quad));');
      source = `import { createTextLayout } from '@embedpdf/engine-core';
import { prepareSelectionReadingOrder, readVisualText } from ${JSON.stringify(selectionReadingOrderModule)};
${source}`;
      source = replaceOnce(source, 'function createTextSelectHandler(selection, interaction, feedback, options = {}) {',
        'export function createTextSelectHandler(selection, interaction, feedback, options = {}) {');
      source = replaceOnce(source, 'const geometryFor = snapshotOf;', `\
const geometryFor = snapshotOf;
	const readingOrder = (layout) => layout && readingOrders.get(layout);
	const visualIndex = (position) => readingOrder(geometryFor(position.page))?.index(position.glyph) ?? position.glyph;`);
      source = replaceOnce(source, 'const geometry = ctx.pageMirror({\n\t\tname: "geometry",\n\t\tload: (doc, page) => doc.page(page).text.layout(),', `\
const readingOrders = new WeakMap();
	const geometry = ctx.pageMirror({
		name: "geometry",
		async load(doc, page) {
			const layout = await doc.page(page).text.layout();
			if (!canCopy()) return layout;
			const resolveOrder = prepareSelectionReadingOrder(layout, createTextLayout);
			if (!resolveOrder) return layout;
			let snapshot;
			try {
				snapshot = await pageText(page);
			} catch {
				// Geometry remains usable if reading text is unavailable.
				return layout;
			}
			const order = resolveOrder((start, end) => sliceText(snapshot, { start, count: end - start }));
			if (order) readingOrders.set(layout, order);
			return layout;
		},`);
      source = replaceOnce(source, 'selection.anchor.glyph <= selection.focus.glyph', 'visualIndex(selection.anchor) <= visualIndex(selection.focus)');
      // The public snapshot still exposes a forward range in source offsets.
      // Visual selection itself can be discontinuous in that source space.
      source = replaceOnce(source, 'index: start.glyph\n\t\t\t\t},\n\t\t\t\tend: {\n\t\t\t\t\tpage: end.page,\n\t\t\t\t\tindex: end.glyph + 1', `\
index: start.page.objectNumber === end.page.objectNumber ? Math.min(start.glyph, end.glyph) : start.glyph
				},
				end: {
					page: end.page,
					index: (start.page.objectNumber === end.page.objectNumber ? Math.max(start.glyph, end.glyph) : end.glyph) + 1`);
      source = replaceOnce(source, 'const from = i === startPageIndex ? start.glyph : 0;\n\t\t\tconst to = i === endPageIndex ? end.glyph : textLayout.charCount - 1;\n\t\t\tsegments[page.objectNumber] = textLayout.segments({\n\t\t\t\tstart: from,\n\t\t\t\tcount: to - from + 1\n\t\t\t});', `\
const order = readingOrder(textLayout);
			const from = i === startPageIndex ? visualIndex(start) : 0;
			const to = i === endPageIndex ? visualIndex(end) + 1 : textLayout.charCount;
			segments[page.objectNumber] = order ? order.segments(from, to) : textLayout.segments({
				start: from,
				count: to - from
			});`);
      source = replaceOnce(source, 'const range = readModel().snapshot.range;\n\t\treturn range ? readRange(range, options) : "";', `\
const selection = state().selection;
		if (!selection) return "";
		const { start, end } = orderedEnds(selection);
		return readRange({
			start: { page: start.page, index: visualIndex(start) },
			end: { page: end.page, index: visualIndex(end) + 1 }
		}, options, true);`);
      source = replaceOnce(source, 'async function readRange(range, options) {', 'async function readRange(range, options, visual = false) {');
      source = replaceOnce(source, 'const { from, to } = batch[index];\n\t\t\t\tparts[base + index] = sliceText(snapshot, {\n\t\t\t\t\tstart: from,\n\t\t\t\t\tcount: to - from\n\t\t\t\t});', `\
const { page, from, to } = batch[index];
				const slice = (start, end) => sliceText(snapshot, { start, count: end - start });
				const order = visual ? readingOrder(geometryFor(page)) : null;
				parts[base + index] = order
					? order.read(slice, from, to)
					: readVisualText(geometryFor(page), slice, from, to, visual);`);
      return { contents: source, loader: 'js' };
    });

    build.onLoad({ filter: /[/\\]@embedpdf[/\\]viewer[/\\]dist[/\\]chunks[/\\]init-[^/\\]+\.js$/ }, async ({ path }) => {
      // The pinned portable viewer ships its selection layer inside this chunk.
      // Paint the blue selection with the same geometry as a yellow highlight.
      // Hit testing, selection handles and the text range still use the original cells.
      let source = replaceOnce(await readFile(path, 'utf8'),
        'points: sp(lp(l.quad, e.transform)),',
        'points: sp(lp(l.inkQuad ?? l.quad, e.transform)),');
      // EmbedPDF infers one role for the whole group. Our toggle and font
      // dialog are separate actions, not mutually exclusive choices.
      source = replaceOnce(source, `commandId: f,
        choice: c,
        onRun: t`, `commandId: f,
        choice: f === "openchamber:margin-notes" ? "checkbox" : f === "openchamber:note-font" ? "none" : c,
        onRun: t`);
      source = replaceOnce(source,
        'background: We("page-background", d.background),',
        'background: "var(--oc-pdf-paper, #fff)",');
      source = replaceOnce(source, 'function dg({', `\
import { createMarginNotes } from ${JSON.stringify(marginNotesModule)};
const OcMarginNotes = createMarginNotes(
  i,
  { useState: T, useRef: k, useLayoutEffect: I, useEffect: E, useMemo: F },
  select => ae(ye, select, [], qe),
  () => {
    const annotations = ee(ye), shell = ee(j), documents = H(Te);
    return {
      pageWidth: ref => documents.getPage(ref)?.size.width,
      openComment: (ref, bounds) => {
        annotations?.selection.select([ref]);
        if (!shell?.isOpen("comments")) shell?.open(inlineCommentSurface, {
          props: { ref: commentKey(ref), noteAnchor: { page: ref.page, bounds } }
        });
      }
    };
  },
  () => Cb(settings => settings.appState),
  Q,
  () => ee(on)
);
function dg({`);
      // Keep page content and sticky-note z-indices below the stage's later
      // overlay siblings (comment editors, toolbars and menus).
      source = replaceOnce(source, 'i("div", { style: { position: "absolute", ...c.outer },',
        'i("div", { style: { position: "absolute", ...c.outer, isolation: o.getLensId() === "stage" ? "isolate" : undefined },');
      source = replaceOnce(source, '    a?.(u)\n  ] }) });',
        '    a?.(u),\n    o.getLensId() === "stage" ? i(OcMarginNotes, { page: t, frame: n, zoom: o.getCamera().zoom, viewRotation: o.getSettings().viewRotation, viewport: o.getViewportSize() }) : null\n  ] }) });');
      source = replaceOnce(source, '            frame: _,\n            stage: c,',
        `            frame: c.getLensId() === "stage"
              ? { ..._, left: _.left * c.getCamera().zoom, right: _.right * c.getCamera().zoom }
              : _,
            stage: c,`);
      // Files already handles device safe areas outside the guest iframe.
      // EmbedPDF's edge detection sees the iframe viewport, not the device screen.
      source = replaceOnce(source, '    style: Qc(v),',
        '    style: window.parent === window ? Qc(v) : undefined,');
      // Mark the main stage separately from thumbnails and dialogs.
      source = replaceOnce(source,
        'className: "h-full w-full",\n                    style: {\n                      background: "var(--epdf-canvas)",',
        'className: "h-full w-full oc-pdf-stage",\n                    style: {\n                      background: "var(--epdf-canvas)",');
      // The file editor supplies one progress cue across startup and rendering.
      source = replaceOnce(source, 'fallback: /* @__PURE__ */ i(s_, {}),', 'fallback: null,');
      // A sharp tile replaces the base raster underneath it. Give it the same
      // backing so transparent text edges don't show the lower-resolution ink.
      source = replaceOnce(source,
        'height: t.height,\n        zIndex: e.z',
        'height: t.height,\n        background: "var(--oc-pdf-paper, #fff)",\n        zIndex: e.z');
      source = replaceOnce(source, 'function vy() {', `\
import { createInlineComment, inlineCommentTarget, inlineCommentSurface, commentKey } from ${JSON.stringify(inlineCommentModule)};
const InlineComment = createInlineComment(i, T, k, E, I);
function vy() {`);
      source = replaceOnce(source, 'r = Ng((a) => a.selected);\n  return E(() => {', `\
r = Ng((a) => a.selected);
  const inline = Qe(inlineCommentSurface);
  const sidebar = Qe("comments");
  const comments = ee(ye)?.comments;
  const thread = ae(ye, (annotation) => {
    const selected = inlineCommentTarget(annotation);
    return selected ? annotation.comments.getThread(selected.ref) : null;
  }, null);
  const writable = ae(ze, (commands) => !commands.isCategoryDisabled("comments.writing"), false);
  const key = thread && commentKey(thread.root.ref);
  const explicit = inline.isOpen && inline.props.ref === key;
  const noteAnchor = explicit ? inline.props.noteAnchor : null;
  const viewport = fc().projector.view();
  E(() => {
    if (inline.isOpen && (!explicit || sidebar.isOpen)) inline.close();
  }, [inline.isOpen, explicit, sidebar.isOpen]);
  const card = !sidebar.isOpen && thread && comments
    ? i(InlineComment, {
        thread, comments, writable, focusRequest: explicit ? inline.props : null, close: inline.close,
        label: (english, chinese) => /^zh(?:-|$)/i.test(document.documentElement.lang) ? chinese : english
      }, key)
    : null;
  return E(() => {`);
      source = replaceOnce(source, '!t || !n ? null : /* @__PURE__ */ i(Ig, {',
        'noteAnchor && card && !o.isOpen ? i(Vo, { anchor: noteAnchor, placement: viewport?.width < 600 ? "bottom" : "right-start", gap: 10, children: card }) : !t || !n ? null : i(Ig, {');
      source = replaceOnce(source, 'children: o.isOpen ? /* @__PURE__ */ i(by, { onClose: o.close }) : /* @__PURE__ */ i(ei, {\n      bar: t,\n      view: n,\n      label: e("commands.annotate.strip")\n    })', `\
children: o.isOpen ? i(by, { onClose: o.close }) : i("div", {
      className: "oc-annotation-overlay",
      children: [card, i(ei, { bar: t, view: n, label: e("commands.annotate.strip") })]
    })`);
      return { contents: source, loader: 'js' };
    });

    build.onLoad({ filter: /[/\\]@embedpdf[/\\]plugin-stage[/\\]dist[/\\]index\.js$/ }, async ({ path }) => {
      let source = await readFile(path, 'utf8');
      // Main-reader side bands belong to the document world, like the paper
      // itself. Thumbnail frames and vertical chrome keep their screen units.
      source = replaceOnce(source,
        'right: frame.right / zoom,\n\t\t\tbottom: frame.bottom / zoom,\n\t\t\tleft: frame.left / zoom',
        'right: ctx.id === "stage" ? frame.right : frame.right / zoom,\n\t\t\tbottom: frame.bottom / zoom,\n\t\t\tleft: ctx.id === "stage" ? frame.left : frame.left / zoom');
      source = replaceOnce(source,
        'if (isFitAll()) return buildScene().size;\n\t\treturn paged() ? {',
        `if (isFitAll()) return buildScene().size;
		const frame = worldPageFrame();
		const sideWidth = frame.left + frame.right;
		if (ctx.id === "stage" && sideWidth) {
			const scene = buildScene();
			const contentWidth = (entry) => entry.width - entry.pageIndexes.length * sideWidth;
			return paged() ? { width: contentWidth(item), height: item.height } : {
				width: scene.items.reduce((max, entry) => Math.max(max, contentWidth(entry)), 0),
				height: scene.maxItemSize.height
			};
		}
		return paged() ? {`);
      source = replaceOnce(source,
        'function connectStage(ctx, stage) {',
        `import { canRestore } from ${JSON.stringify(readingPositionModule)};
function connectStage(ctx, stage, hasSavedView) {`);
      source = replaceOnce(source,
        'registerNavigationExecutors(ctx, stage, actions);',
        'registerNavigationExecutors(ctx, stage, actions, hasSavedView);');
      source = replaceOnce(source,
        'function registerNavigationExecutors(ctx, stage, actions) {\n\tctx.cleanup(actions.registerExecutor("goto", (node) => {',
        `function registerNavigationExecutors(ctx, stage, actions, hasSavedView) {
	const isDefaultJump = ({ origin, event }) =>
		origin === "lifecycle" && event.type === "document" && event.event === "open" && hasSavedView();
	const restored = { status: "inert", reason: "restoring the saved reading position" };
	ctx.cleanup(actions.registerExecutor("goto", (node, context) => {
		if (isDefaultJump(context)) return restored;`);
      source = replaceOnce(source,
        'ctx.cleanup(actions.registerExecutor("named", (node) => {',
        'ctx.cleanup(actions.registerExecutor("named", (node, context) => {\n\t\tif (isDefaultJump(context)) return restored;');
      source = replaceOnce(source,
        'function createStageController(ctx, config = {}) {',
        'function createStageController(ctx, config, openingViewpoint) {');
      source = replaceOnce(source,
        'const view = createViewLifecycle(ctx, services, animation, arrive, settings);',
        `const view = createViewLifecycle(ctx, services, animation, arrive, settings);
	const hasSavedView = () => canRestore(openingViewpoint, ctx.document()?.pageCount ?? 0);
	if (openingViewpoint) view.api.provideInitialView(100, () => hasSavedView() ? {
		...view.api.getViewState(),
		...openingViewpoint,
		pageIndex: openingViewpoint.anchor.pageIndex
	} : null);`);
      source = replaceOnce(source,
        'connect: () => connectStage(ctx, api)',
        'connect: () => connectStage(ctx, api, hasSavedView)');
      source = replaceOnce(source,
        'const { id = DEFAULT_LENS_ID, token = StageToken, ...config } = options;',
        'const { id = DEFAULT_LENS_ID, token = StageToken, openingViewpoint, ...config } = options;');
      source = replaceOnce(source,
        'create: (ctx) => createStageController(ctx, config)',
        'create: (ctx) => createStageController(ctx, config, openingViewpoint)');
      return { contents: source, loader: 'js' };
    });

    build.onLoad({ filter: /[/\\]@embedpdf[/\\]plugin-render[/\\]dist[/\\]index\.js$/ }, async ({ path }) => {
      let source = await readFile(path, 'utf8');
      // Reuse the tile scheduler's painted-coverage check for font updates.
      // Other changes (for example redaction) keep their immediate invalidation.
      source = replaceOnce(source,
        'plan(view, pageObjectNumber, demand, layers) {',
        'plan(view, pageObjectNumber, demand, layers, retainFontTiles = false) {');
      source = replaceOnce(source,
        'this.abortAll(state);\n\t\t\tstate.entries.clear();\n\t\t\tstate.failedKeys.clear();\n\t\t\tstate.epoch = epoch;',
        `this.abortAll(state);
			for (const [key, entry] of state.entries) {
				if (retainFontTiles && entry.painted) entry.retained = true;
				else state.entries.delete(key);
			}
			state.failedKeys.clear();
			state.epoch = epoch;`);
      source = replaceOnce(source,
        'if (wanted.has(key)) continue;\n\t\t\tif (!entry.resolved)',
        `if (wanted.has(key)) continue;
			if (entry.retained) {
				const region = intersectRects$1(entry.rect, visible);
				const sameLayers = layersKeyOf(layersOfKey(key)) === layersKeyOf(layers);
				if (sameLayers && region.width > 0 && region.height > 0) continue;
				state.entries.delete(key);
			} else if (!entry.resolved)`);
      source = replaceOnce(source,
        'if (entry.scale === wantScale || !entry.resolved) continue;',
        'if (!entry.resolved || (entry.scale === wantScale && !entry.retained)) continue;');
      source = replaceOnce(source,
        'for (const source of paint) source.z = rank.get(source.scale);',
        `for (const source of paint) {
			const retained = state.entries.get(source.key)?.retained;
			source.z = retained ? 0 : rank.get(source.scale) + 1;
		}`);
      source = replaceOnce(source,
        'function publishInvalidation(pageObjectNumbers, scope, origin) {',
        'function publishInvalidation(pageObjectNumbers, scope, origin, retainFontTiles = false) {');
      source = replaceOnce(source,
        'for (const pageObjectNumber of pageObjectNumbers) replanPage(pageObjectNumber);',
        'for (const pageObjectNumber of pageObjectNumbers) replanPage(pageObjectNumber, retainFontTiles);');
      source = replaceOnce(source,
        'function replanPage(pageObjectNumber) {',
        'function replanPage(pageObjectNumber, retainFontTiles = false) {');
      source = replaceOnce(source,
        'tiles.plan(viewId, pageObjectNumber, entry.demand, entry.layers);',
        'tiles.plan(viewId, pageObjectNumber, entry.demand, entry.layers, retainFontTiles);');
      source = replaceOnce(source,
        'publishInvalidation(change.pages, change.scope, "origin" in event ? event.origin : null);',
        'publishInvalidation(change.pages, change.scope, "origin" in event ? event.origin : null, event.type === "fonts.changed");');
      // Keep the unpainted paper transparent for the page and its high-zoom
      // tiles. PDFium still paints all PDF objects with their original colors.
      // Leave thumbnails and snapshot/export render calls on the original path.
      source = replaceOnce(source,
        'viewport: request.viewport,\n\t\t\t\t\t...request.layers,',
        'viewport: request.viewport,\n\t\t\t\t\tbackground: request.viewport.kind === "thumbnail" ? "white" : "transparent",\n\t\t\t\t\t...request.layers,');
      source = replaceOnce(source,
        '...layers,\n\t\t\t\t...strategy.format !== void 0 ? { format: strategy.format } : {},',
        '...layers,\n\t\t\t\tbackground: "transparent",\n\t\t\t\t...strategy.format !== void 0 ? { format: strategy.format } : {},');
      return { contents: source, loader: 'js' };
    });

    build.onLoad({ filter: /[/\\]@embedpdf[/\\]plugin-annotation[/\\]dist[/\\]index\.js$/ }, async ({ path }) => {
      let source = await readFile(path, 'utf8');
      // Give a press over marked text to the normal text-selection handler.
      // A short click still selects the annotation and opens its comment.
      source = replaceOnce(source,
        'function createEditHandler(anno, interaction) {\n\tlet origin = null;',
        `import { createTextSelectHandler } from "@embedpdf/plugin-selection";
const selectableMarkup = new Set(["highlight", "underline", "strikeout", "squiggly"]);
function createEditHandler(anno, interaction, selection) {
	let origin = null;
	let markupPress = null;
	const dragThreshold = () => selection.getSettings().dragThresholdPx;
	const textGesture = selection && createTextSelectHandler(selection, interaction, undefined, {
		dragThresholdPx: dragThreshold
	});
	const movedPastThreshold = (sample) => Math.hypot(
		sample.viewport.x - markupPress.viewport.x,
		sample.viewport.y - markupPress.viewport.y
	) >= dragThreshold();`);
      source = replaceOnce(source,
        'if (anno.getHitKind(sample.page.ref, sample.page.point, sample.page.scale, sample.page.rotation, sample.page.zoom, touch) === "empty") {',
        `const { ref, point, scale, rotation, zoom } = sample.page;
			const hit = anno.getHitKind(ref, point, scale, rotation, zoom, touch);
			if (textGesture && sample.pointerType === "mouse" && !sample.modifiers.shift &&
				hit === "annot" && interaction.getActiveTool().id === "pointer" &&
				selection.canSelect() && selection.isOverText(ref, point)) {
				const annotation = anno.getAt(ref, point, { scale, rotation, zoom });
				if (selectableMarkup.has(annotation?.subtype) && textGesture.onPointerDown(sample)) {
					anno.selection.clear();
					markupPress = { ref: annotation.ref, viewport: sample.viewport, moved: false, clicks: sample.clickCount ?? 1 };
					return true;
				}
			}
			if (hit === "empty") {`);
      source = replaceOnce(source,
        'onPointerMove: (sample) => {\n\t\t\tif (!origin) return;',
        `onPointerMove: (sample) => {
			if (markupPress) {
				markupPress.moved ||= movedPastThreshold(sample);
				textGesture.onPointerMove(sample);
				return;
			}
			if (!origin) return;`);
      source = replaceOnce(source,
        'onPointerUp: (sample) => {\n\t\t\tif (!origin) return;',
        `onPointerUp: (sample) => {
			if (markupPress) {
				const clicked = markupPress.clicks === 1 && !markupPress.moved && !movedPastThreshold(sample);
				if (!clicked && markupPress.clicks === 1) textGesture.onPointerMove(sample);
				textGesture.onPointerUp();
				if (clicked) anno.selection.select([markupPress.ref]);
				markupPress = null;
				return;
			}
			if (!origin) return;`);
      source = replaceOnce(source,
        'onPointerCancel: () => {\n\t\t\tif (!origin) return;',
        `onPointerCancel: () => {
			if (markupPress) {
				markupPress = null;
				textGesture.onPointerCancel();
				return;
			}
			if (!origin) return;`);
      source = replaceOnce(source,
        'createEditHandler(annotation, interaction),',
        'createEditHandler(annotation, interaction, selection),');
      source = replaceOnce(source,
        'const annotationAt = (page, point) => {',
        'const annotationAt = (page, point, view) => {');
      source = replaceOnce(source,
        'const target = hitAt(info.ref, point);',
        'const target = hitAt(info.ref, point, view);');
      source = replaceOnce(source, 'entry.segments.map((segment) => segment.quad);\n\t\t\tannotation.previewMarkup',
        'entry.segments.map((segment) => previewSubtype === "highlight" ? segment.inkQuad ?? segment.quad : segment.quad);\n\t\t\tannotation.previewMarkup');
      source = replaceOnce(source, 'const quads = entry.segments.map((segment) => segment.quad);',
        'const quads = entry.segments.map((segment) => markup.subtype === "highlight" ? segment.inkQuad ?? segment.quad : segment.quad);');
      return { contents: source, loader: 'js' };
    });
  },
};
