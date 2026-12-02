# PDF Reader for OpenChamber

Read papers in **OpenChamber Files**, leave handwritten-style sticky notes beside the text, and quote passages in chat with the filename and page number attached.

**[Download the latest release](https://github.com/TCXM/openchamber-pdf-reader/releases/latest)** · Requires OpenChamber 2.8.1+

![OpenChamber PDF Reader showing color-matched Markdown sticky notes on both sides of a highlighted paper](docs/screenshots/markdown-sticky-notes.webp)

## Notes that read like notes

Write a short thought or use Markdown for longer notes. Use `**bold text**` to emphasize a phrase. Headings, lists, quotes, italics, and inline code stay legible on the small cards, with handwritten-style Chinese and a restrained serif for English.

The notes can sit on blank page margins or spread outward onto the canvas. They zoom with the PDF, and the reader remembers the last view even if you stop in the notes area. With the Comments sidebar closed, clicking a note opens its editor beside the note. The editor grows with the text, and the original Markdown is saved in the PDF.

## From paper to chat

Select a passage and click **Ask AI** to add the quote, file path, and page number to your current chat draft. The draft stays open for editing before you send it.

![A passage selected in the PDF reader and added to the OpenChamber chat draft with a filename and page number](docs/screenshots/ask-ai-draft.webp)

## Install

In **Settings → Extensions** on OpenChamber **2.8.1 or later**, paste this GitHub repository URL:

```text
https://github.com/TCXM/openchamber-pdf-reader
```

The default branch includes the built extension, so no download or build step is needed. To install a specific version, use its `openchamber-pdf-reader-*.zip` asset from [GitHub Releases](https://github.com/TCXM/openchamber-pdf-reader/releases/latest).

Open a `.pdf` in **Files**. Disabling the extension restores OpenChamber's built-in preview.

## Build from source

Use Node.js 22 or later and npm.

```sh
npm ci
npm run build
```

In **Settings → Extensions**, add the absolute path to the built checkout to try a local build.

When publishing, update the default branch's `dist/` from the same clean build as the release ZIP so repository installs use the same version.

## Read and annotate

- In **View Controls → Paper color**, choose **Original** or **Sepia**. Sepia changes the unpainted paper behind the page contents, so embedded pictures and any background explicitly drawn in the PDF retain their colors. This preference does not modify the file.
- [See an example of Sepia paper and inline comments](docs/screenshots/sepia-annotations.webp).
- Use **Annotate** for highlights, comments, text and ink, or **Shapes** to mark a figure. **Comments** lists annotations with comments and takes you to the relevant page.
- With **Comments** closed, selecting a text markup with a comment opens its comment beside the annotation. To add one to a text markup, use the floating **Comment** icon. Edit in place and choose **Save** or press `Ctrl+Enter` / `Cmd+Enter`.
- In **View Controls → Margin notes**, use **Show margin notes** to toggle sticky notes or **Font…** to preview and choose separate fonts for English and Chinese. Both default to the system font. **Show installed fonts** adds every family the browser exposes to both dropdowns. This needs Local Font Access, which OpenChamber’s sandbox can block. If the button is unavailable, choose **Enter a font name…** and type the font’s family name. Missing fonts or glyphs fall back to the system font.
- **Note text size** changes the sticky notes’ type size independently of the PDF.
- Sticky notes render LaTeX in Markdown: use `$…$` or `\(...\)` for inline math, and `$$…$$` or `\[...\]` on separate lines for display math. The saved PDF comment keeps the original source.
- If the reader can’t confirm that [LXGW WenKai Lite](https://github.com/lxgw/LxgwWenKai-Lite/releases) or [Lora](https://fonts.google.com/specimen/Lora) is available, the font picker offers a link to its official download page. Install it on your reading device, then reopen the font picker. [Noto Sans CJK](https://github.com/notofonts/noto-cjk/releases) is another option for Chinese text.
- When OpenChamber's file auto-save is on, annotations are saved as you make them. With auto-save off, use OpenChamber's file toolbar or `Ctrl+S` / `Cmd+S`. Annotations are stored in the PDF itself.
- Select text in pointer mode or click an existing comment annotation on the PDF, then use the **Ask AI** icon in the floating toolbar. It puts the text, file path and PDF page number into the current chat draft without sending it.

OpenChamber 2.8.1 limits file-editor transfers to 20 MB. Files beyond the limit use OpenChamber's normal handling. Saving fails if annotations push an edited PDF over that limit.

Text quotes use the PDF's text layer. Formula layout and symbols may be lost when copied as plain text.

## PDF tools for AI

The extension also bundles an OpenCode v2 plugin. After allowing the OpenCode plugin contribution in **Settings → Extensions**, the agent can use `pdf_reader_list` to read annotations and replies, `pdf_reader_find` to locate a quote, and `pdf_reader_apply` to apply a batch of edits. No separate script or background service is required.

For example: “In `papers/survey.pdf`, highlight the sentence on page 3 that starts with ‘We evaluate’, and add a Markdown note about the benchmark.” Text markup requires a unique quote on the given page; highlights use the same thin line geometry and pale colors as the reader. The tools also support underlines, strikethroughs, squiggles, sticky comments, free text, callouts, rectangles, ellipses, lines, arrows, polygons, polylines, ink, and web links, plus editing text or color, replying, and deleting.

The tools work on saved PDFs in the current workspace. Geometry uses unrotated PDF points from the top-left of the page. Batch edits are saved to the original PDF and require its current revision and OpenCode edit permission. Save any open edits first: the tools cannot see unsaved edits in a reader window.

## Third-party notices

The viewer bundles [EmbedPDF](https://github.com/embedpdf/embed-pdf-viewer), [markdown-it](https://github.com/markdown-it/markdown-it), and Droid Sans Fallback for CJK text annotations. The font is from Debian's `fonts-droid-fallback` package and is licensed under Apache-2.0; see [`assets/DroidSansFallback.NOTICE.txt`](assets/DroidSansFallback.NOTICE.txt). The build includes dependency notices in `dist/THIRD_PARTY_LICENSES.txt`.
