export async function readViewerAsset(name) {
  const link = document.querySelector(`link[data-pdf-asset="${name}"]`);
  const url = link?.href ?? new URL(name, document.baseURI).href;
  // Relay provides a data URL, but its sandbox forbids fetch (even for data:).
  if (url.startsWith('data:')) {
    const comma = url.indexOf(',');
    if (comma === -1 || !url.slice(0, comma).endsWith(';base64')) {
      throw new Error(`Invalid embedded asset: ${name}`);
    }
    const bytes = Uint8Array.fromBase64
      ? Uint8Array.fromBase64(url.slice(comma + 1))
      : Uint8Array.from(atob(url.slice(comma + 1)), character => character.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${name}: ${response.status}`);
  return response.text();
}
