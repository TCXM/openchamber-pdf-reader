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

// The PDF stays light in both Original and Sepia, regardless of the UI theme.
export const highlightDefaults = {
  color: annotationColors[0],
  opacity: 0.4,
  blendMode: 'multiply',
};
