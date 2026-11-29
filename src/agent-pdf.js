import { createHash, randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { realpath, readFile, stat, writeFile, rename, unlink } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { createLocalEngine, annotationKey, buildCommentThreads } from '@embedpdf/engine';
import { GUEST_FILE_EDITOR_CONTENT_MAX } from '@openchamber/sdk';
import { annotationColors, highlightColors } from './annotation-colors.js';

const markup = new Set(['highlight', 'underline', 'strikeout', 'squiggly']);
const palette = ['yellow', 'red', 'green', 'blue', 'purple', 'magenta', 'orange', 'gray'];
const fingerprint = bytes => createHash('sha256').update(bytes).digest('hex');
let wasm;

export async function projectPdf(directory, name) {
  if (!name || extname(name).toLowerCase() !== '.pdf') throw new Error('Specify a .pdf path in the current workspace.');
  const root = await realpath(directory);
  const path = await realpath(resolve(root, name));
  const within = relative(root, path);
  if (!within || within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) {
    throw new Error('The PDF must be inside the current workspace.');
  }
  return path;
}

export async function withPdf(path, signal, use) {
  signal?.throwIfAborted();
  const info = await stat(path);
  if (!info.isFile() || info.size > GUEST_FILE_EDITOR_CONTENT_MAX) throw new Error('Use a regular PDF within OpenChamber’s 20 MB limit.');
  const bytes = await readFile(path, { signal });
  wasm ??= readFile(new URL('../pdfium-wasm.json', import.meta.url))
    .then(data => gunzipSync(Buffer.from(JSON.parse(data), 'base64')))
    .catch(error => { wasm = undefined; throw error; });
  const engine = createLocalEngine({
    runtime: { prefer: 'wasm', wasmBinary: await wasm },
    signedDocumentPolicy: 'protect',
  });
  const call = async operation => {
    const abort = () => operation.abort?.();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    try { return await operation; } finally { signal?.removeEventListener('abort', abort); }
  };
  try {
    const doc = await call(engine.open({ kind: 'bytes', bytes }));
    const { pages } = await call(doc.pages.list());
    let cjk;
    const enableCjk = () => cjk ??= (async () => {
      const encoded = JSON.parse(await readFile(new URL('../cjk-font-gzip.json', import.meta.url)));
      const font = await call(engine.fonts.register({
        key: 'droid-sans-fallback', familyName: 'Droid Sans Fallback',
        data: gunzipSync(Buffer.from(encoded, 'base64')),
      }));
      await call(engine.fonts.addFallback(font));
    })();
    return await use({ doc, pages, call, enableCjk, revision: fingerprint(bytes), mode: info.mode & 0o777 });
  } finally {
    await engine.destroy();
  }
}

export function pageAt(pages, page) {
  const found = Number.isInteger(page) && pages[page - 1];
  if (!found) throw new Error(`Page must be between 1 and ${pages.length}.`);
  return found;
}

export async function searchPdf({ doc, pages, call }, quote, page, limit = 20) {
  if (typeof quote !== 'string' || !quote.trim() || quote.length > 3000) throw new Error('Supply a quote of 1–3000 characters.');
  const requested = page === undefined ? null : pageAt(pages, page);
  const byNumber = new Map(pages.map(info => [info.ref.objectNumber, info.index + 1]));
  const matches = [];
  let cursor;
  do {
    const result = await call(doc.search.query({
      text: quote.trim(), matchCase: true, snippets: true,
      ...(requested && { from: requested.ref }),
      cursor, limit: { pages: requested ? 1 : 64, matches: limit - matches.length },
    }));
    for (const match of result.matches) {
      if (!requested || match.page.objectNumber === requested.ref.objectNumber) {
        matches.push({ ...match, pageNumber: byNumber.get(match.page.objectNumber) });
      }
    }
    // Once the page is exhausted, this cursor advances to other pages.
    cursor = requested && (result.pagesSearched > 0 || result.matches.some(hit =>
      hit.page.objectNumber !== requested.ref.objectNumber)) ? null : result.nextCursor;
  } while (cursor && matches.length < limit);
  return matches.slice(0, limit);
}

function summary(annotation) {
  const { ref, subtype, contents, rect, color, author, reply } = annotation;
  return { id: annotationKey(ref), type: subtype, comment: contents, rect, color, author,
    ...(subtype === 'link' && annotation.target?.kind === 'uri' && { url: annotation.target.uri }),
    ...(reply && { replyTo: annotationKey(reply.to) }) };
}

export async function listPdf({ doc, pages, call }, firstPage, pageCount) {
  pageAt(pages, firstPage);
  const selected = pages.slice(firstPage - 1, firstPage - 1 + pageCount);
  const { annotations } = await call(doc.annotations.list({ pages: selected.map(page => page.ref) }));
  const threads = buildCommentThreads(annotations);
  const replies = new Map(threads.map(thread => [annotationKey(thread.root.ref), thread.replies.map(summary)]));
  return {
    pageCount: pages.length,
    nextPage: firstPage + selected.length <= pages.length ? firstPage + selected.length : null,
    pages: selected.map(page => ({ page: page.index + 1, width: page.size.width, height: page.size.height,
      rotation: page.rotation, annotations: annotations
        .filter(item => item.ref.page.objectNumber === page.ref.objectNumber && item.subtype !== 'popup')
        .map(item => ({ ...summary(item), ...(replies.get(annotationKey(item.ref))?.length &&
          { replies: replies.get(annotationKey(item.ref)) }) })) })),
  };
}

function colorOf(color, type) {
  if (color === undefined) return type === 'highlight' ? highlightColors[0] : annotationColors[1];
  const index = palette.indexOf(color);
  if (index >= 0) return (type === 'highlight' ? highlightColors : annotationColors)[index];
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('Use a named palette color or a #RRGGBB value.');
  return color;
}

function geometryOf(edit, { size }) {
  const point = p => {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
        p.x < 0 || p.y < 0 || p.x > size.width || p.y > size.height) {
      throw new Error('Geometry must use coordinates inside the unrotated page, in points from the top-left.');
    }
    return { x: p.x, y: p.y };
  };
  const points = (list, min) => {
    if (!Array.isArray(list) || list.length < min || list.length > 1000) throw new Error(`Provide ${min}–1000 points.`);
    return list.map(point);
  };
  switch (edit.type) {
    case 'line':
    case 'arrow': {
      const [start, end] = points(edit.points, 2);
      if (edit.points.length !== 2 || (start.x === end.x && start.y === end.y)) throw new Error('A line or arrow needs two distinct endpoints.');
      return { linePoints: { start, end }, ...(edit.type === 'arrow' && { lineEndings: { start: 'none', end: 'closed-arrow' } }) };
    }
    case 'polygon':
    case 'polyline': return { vertices: points(edit.points, edit.type === 'polygon' ? 3 : 2) };
    case 'ink':
      if (!Array.isArray(edit.strokes) || !edit.strokes.length || edit.strokes.length > 32) throw new Error('Provide 1–32 ink strokes.');
      return { inkList: edit.strokes.map(stroke => points(stroke, 2)) };
    default: {
      const { x, y } = point(edit.rect);
      const { width, height } = edit.rect;
      if (!(width > 0 && height > 0)) throw new Error('The rectangle must have positive width and height.');
      point({ x: x + width, y: y + height });
      const rect = { x, y, width, height };
      if (edit.type !== 'callout') return { rect };
      if (![2, 3].includes(edit.points?.length)) throw new Error('A callout needs two or three leader points.');
      return { rect, calloutLine: points(edit.points, 2), intent: 'free-text-callout' };
    }
  }
}

export async function applyPdf(pdf, edits) {
  const { doc, pages, call } = pdf;
  const results = [];
  for (const [index, edit] of edits.entries()) {
    try {
      if (!['add', 'update', 'reply', 'delete'].includes(edit.action)) throw new Error('Unknown annotation action.');
      if (edit.comment !== undefined && (typeof edit.comment !== 'string' || edit.comment.length > 12000)) {
        throw new Error('Comments must be text of at most 12,000 characters.');
      }
      if ((edit.action === 'reply' || ['note', 'free-text', 'callout'].includes(edit.type)) && !edit.comment?.trim()) {
        throw new Error('Supply comment text.');
      }
      const info = pageAt(pages, edit.page);
      const page = doc.page(info.ref);
      if (['free-text', 'callout'].includes(edit.type) && /[^\u0000-\u024f]/u.test(edit.comment)) {
        await pdf.enableCjk();
      }
      if (edit.action !== 'add') {
        const { annotations } = await call(page.annotations.list());
        const target = annotations.find(item => annotationKey(item.ref) === edit.id);
        if (!target) throw new Error('Annotation ID not found on this page; list annotations again.');
        if (edit.action === 'delete') {
          const { meta } = await call(page.annotations.delete(target.ref));
          results.push({ page: edit.page, deleted: meta.changedRefs.map(annotationKey) });
          continue;
        }
        if (edit.action === 'update' && edit.comment === undefined && edit.color === undefined) {
          throw new Error('Provide a new comment or color.');
        }
        if (target.subtype === 'free-text' && /[^\u0000-\u024f]/u.test(edit.comment ?? '')) await pdf.enableCjk();
        const { annotation } = edit.action === 'reply'
          ? await call(page.annotations.create({ subtype: 'text', rect: target.rect, icon: 'comment',
            contents: edit.comment, reply: { to: target.ref }, noZoom: true, noRotate: true }))
          : await call(page.annotations.update(target.ref, { subtype: target.subtype,
            ...(edit.comment !== undefined && { contents: edit.comment }),
            ...(edit.color !== undefined && { color: colorOf(edit.color, target.subtype),
              ...(target.subtype === 'highlight' && { opacity: 1, blendMode: 'multiply' }) }) }));
        results.push({ page: edit.page, ...summary(annotation) });
        continue;
      }

      const subtype = ({ note: 'text', rectangle: 'square', ellipse: 'circle', arrow: 'line', callout: 'free-text' })[edit.type] ?? edit.type;
      if (!markup.has(subtype) && !['text', 'free-text', 'square', 'circle', 'line', 'polygon', 'polyline', 'ink', 'link'].includes(subtype)) {
        throw new Error('Unknown annotation type.');
      }
      let geometry;
      if (markup.has(subtype)) {
        const matches = await searchPdf(pdf, edit.quote, edit.page, 2);
        if (matches.length !== 1) throw new Error(matches.length
          ? `Quote is ambiguous. Supply a longer unique quote. Matches: ${JSON.stringify(matches.map(hit => hit.snippet))}`
          : 'Quote not found on this page. Search for a shorter passage and check the page number.');
        const layout = await call(page.text.layout());
        const quadPoints = layout.segments(matches[0]).map(segment =>
          subtype === 'highlight' ? segment.inkQuad ?? segment.quad : segment.quad);
        if (!quadPoints.length) throw new Error('The matching text has no usable line geometry.');
        geometry = { quadPoints };
      } else {
        geometry = geometryOf(edit, info);
      }
      if (subtype === 'link') {
        const url = URL.canParse(edit.url) && new URL(edit.url);
        if (!url || !['http:', 'https:'].includes(url.protocol)) throw new Error('A link needs an HTTP or HTTPS URL.');
        geometry.target = { kind: 'uri', uri: url.href };
      }
      const { annotation } = await call(page.annotations.create({
        subtype, ...geometry, contents: edit.comment,
        ...(subtype !== 'link' && { color: colorOf(edit.color, subtype) }),
        ...(subtype === 'highlight' && { opacity: 1, blendMode: 'multiply' }),
        ...(['square', 'circle', 'line', 'polygon', 'polyline', 'ink'].includes(subtype) && { strokeWidth: 1.5 }),
        ...(subtype === 'free-text' && { fontSize: 12 }),
      }));
      results.push({ page: edit.page, ...summary(annotation) });
    } catch (error) {
      throw new Error(`Edit ${index + 1}: ${error.message}`, { cause: error });
    }
  }
  return results;
}

export async function savePdf(pdf, path, signal) {
  const bytes = await pdf.call(pdf.doc.download());
  if (bytes.length > GUEST_FILE_EDITOR_CONTENT_MAX) throw new Error('The result exceeds OpenChamber’s 20 MB limit.');
  const temp = resolve(dirname(path), `.pdf-reader-${randomUUID()}.tmp`);
  await writeFile(temp, bytes, { mode: pdf.mode, flag: 'wx', signal }).catch(async error => {
    if (error.code !== 'EEXIST') await unlink(temp).catch(() => {});
    throw error;
  });
  try {
    if (fingerprint(await readFile(path, { signal })) !== pdf.revision) {
      throw new Error('The source PDF changed during this operation. Re-read it and try again.');
    }
    signal?.throwIfAborted();
    await rename(temp, path);
    return fingerprint(bytes);
  } finally {
    await unlink(temp).catch(() => {});
  }
}
