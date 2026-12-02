export const MARGIN_CACHE_VERSION = 7;

export async function pdfLayoutIdentity(bytes) {
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  // A remote OpenChamber instance can be served over plain HTTP.
  let forward = 2166136261;
  let backward = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    forward = Math.imul(forward ^ bytes[i], 16777619);
    backward = Math.imul(backward ^ bytes[bytes.length - 1 - i], 16777619);
  }
  return `${bytes.length}:${forward >>> 0}:${backward >>> 0}`;
}

export function marginCacheBounds(entries, fontSize, fontFamily, rotation = 0) {
  const bounds = { left: 0, right: 0 };
  for (const entry of Object.values(entries)) {
    if (entry.fontSize !== fontSize || entry.fontFamily !== fontFamily || entry.viewRotation !== rotation) continue;
    bounds.left = Math.max(bounds.left, entry.bounds.left);
    bounds.right = Math.max(bounds.right, entry.bounds.right);
  }
  return bounds;
}

export function readMarginCache(saved, identity, fingerprint) {
  if (!fingerprint || saved?.identity !== identity || saved.fingerprint !== fingerprint ||
      saved.version !== MARGIN_CACHE_VERSION || !saved.entries) return {};
  return Object.fromEntries(Object.entries(saved.entries).filter(([, entry]) =>
    Number.isFinite(entry?.bounds?.left) && Number.isFinite(entry?.bounds?.right) &&
    typeof entry.signature === 'string' && Array.isArray(entry.cards) &&
    entry.cards.every(card => (card?.side === 'left' || card?.side === 'right') &&
      Number.isInteger(card.index) && card.index >= 0 && card.index < entry.cards.length &&
      Number.isFinite(card.width) && card.width > 0 &&
      [card.x, card.top, card.height].every(Number.isFinite))));
}
