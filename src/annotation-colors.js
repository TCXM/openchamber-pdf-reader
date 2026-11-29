// Zotero Reader's annotation colors, in its picker order.
export const annotationColors = [
  '#ffd400', // Yellow
  '#ff6666', // Red
  '#5fb236', // Green
  '#2ea8e5', // Blue
  '#a28ae5', // Purple
  '#e56eee', // Magenta
  '#f19837', // Orange
  '#aaaaaa', // Gray
];

// Store the light color itself so PDF readers that rebuild the appearance
// from /C don't show the original saturated swatch at full strength.
export const highlightColors = annotationColors.map(color => `#${color.slice(1).match(/../g)
  .map(channel => Math.round(255 * 0.6 + Number.parseInt(channel, 16) * 0.4).toString(16).padStart(2, '0'))
  .join('')}`);

export const highlightDefaults = {
  color: highlightColors[0],
  opacity: 1,
  blendMode: 'multiply',
};
