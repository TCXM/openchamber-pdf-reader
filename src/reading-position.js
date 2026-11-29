const SAVE_INTERVAL = 400;

export function readingPositionKey(directory, path) {
  const identity = JSON.stringify([directory, path]);
  let hash = 2166136261;
  for (let index = 0; index < identity.length; index++) {
    hash = Math.imul(hash ^ identity.charCodeAt(index), 16777619);
  }
  return { key: `reading-position:${hash >>> 0}`, identity };
}

export function canRestore(viewpoint, pageCount = Infinity) {
  const { anchor, zoom } = viewpoint ?? {};
  return Number.isInteger(anchor?.pageIndex) && anchor.pageIndex >= 0 && anchor.pageIndex < pageCount &&
    Number.isFinite(anchor.fractionX) && Number.isFinite(anchor.fractionY) &&
    (['fit-page', 'fit-width', 'fit-all', 'automatic'].includes(zoom?.mode) ||
      [zoom?.level, zoom?.pageWidth, zoom?.pageHeight].some(value => Number.isFinite(value) && value > 0));
}

export function savedCanvas(viewpoint) {
  const canvas = viewpoint?.canvas;
  if (![0, 90, 180, 270].includes(canvas?.rotation) ||
      ![canvas.left, canvas.right].every(width => Number.isFinite(width) && width >= 0)) return null;
  return canvas;
}

export function isPaperOffscreen(page, viewport) {
  return page && page.screenY < viewport.height && page.screenY + page.transform.viewHeight > 0 &&
    (page.screenX >= viewport.width || page.screenX + page.transform.viewWidth <= 0);
}

export function rememberReadingPosition(stage, actions, saved, write, onRestored) {
  let initialized = false;
  // The stage applies a valid saved view at first placement and ignores the
  // catalog's opening navigation. Nothing here needs to wait for that action.
  let documentOpened = canRestore(saved, stage.getPageCount()) || !actions;
  let lastSaved;
  let lastWrite = -Infinity;
  let timer;

  function readViewpoint() {
    const { pageFrame, viewRotation } = stage.getSettings();
    return {
      ...stage.getViewpoint(),
      canvas: { left: pageFrame.left, right: pageFrame.right, rotation: viewRotation },
    };
  }

  function save() {
    clearTimeout(timer);
    timer = undefined;
    if (!initialized || !stage.getCurrentPage()) return;
    const viewpoint = readViewpoint();
    const serialized = JSON.stringify(viewpoint);
    if (serialized === lastSaved) return;
    lastSaved = serialized;
    lastWrite = performance.now();
    write(viewpoint);
  }

  function scheduleSave() {
    if (!initialized) return;
    const remaining = SAVE_INTERVAL - (performance.now() - lastWrite);
    if (remaining <= 0) save();
    else timer ??= setTimeout(save, remaining);
  }

  function initialize() {
    const { width, height } = stage.getViewportSize();
    if (initialized || !documentOpened || !width || !height || !stage.getPageCount()) return;
    lastSaved = JSON.stringify(readViewpoint());
    initialized = true;
    onRestored();
  }

  const unsubscribe = [
    actions?.onOpenSequenceCompleted(() => {
      documentOpened = true;
      initialize();
    }),
    stage.onViewportChanged(initialize),
    stage.onCameraChanged(scheduleSave),
    stage.onMotionEnded(save),
    stage.onSettingsChanged(scheduleSave),
  ];
  window.addEventListener('pagehide', save);
  initialize();
  return () => {
    save();
    window.removeEventListener('pagehide', save);
    for (const stop of unsubscribe) stop?.();
  };
}
