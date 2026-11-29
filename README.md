# PDF Reader for OpenChamber

An OpenChamber 2.8.1+ extension that opens PDFs in **Files** using [EmbedPDF](https://www.embedpdf.com/). It bundles its renderer and runs it locally in the extension frame.

## Screenshots

**Read and annotate in Files.** Highlight text and add inline comments that save into the PDF. The screenshot shows Sepia paper mode.

![OpenChamber Files displaying a PDF on Sepia paper, with yellow highlights and an inline comment](docs/screenshots/sepia-annotations.webp)

**Quote a passage in chat.** Select text and click **Ask AI** to add the quote, filename, and page number to the chat draft without sending it.

![A passage selected in the PDF reader and added to the OpenChamber chat draft with a filename and page number](docs/screenshots/ask-ai-draft.webp)

## Install

Download the `openchamber-pdf-reader-*.zip` asset from [GitHub Releases](https://github.com/TCXM/openchamber-pdf-reader/releases/latest), then install it from **Settings → Extensions** in OpenChamber. Open a `.pdf` in **Files**. Disabling the extension restores OpenChamber's built-in preview.

## Build from source

Use Node.js 22 or later and npm.

```sh
npm ci
npm run build
```

In **Settings → Extensions**, add the absolute path to the built checkout to try a local build.

## Read and annotate

- In **View Controls → Paper color**, choose **Original** or **Sepia**. Sepia changes the unpainted paper behind the page contents, so embedded pictures and any background explicitly drawn in the PDF retain their colors. This preference does not modify the file.
- Use **Annotate** for highlights, comments, text and ink, or **Shapes** to mark a figure. **Comments** lists annotations with comments and takes you to the relevant page.
- With **Comments** closed, selecting a text markup with a comment opens its comment beside the annotation. To add one to a text markup, use the floating **Comment** icon. Edit in place and choose **Save** or press `Ctrl+Enter` / `Cmd+Enter`.
- **View Controls → Margin notes** shows comments on sticky notes beside the page. They can extend into blank page margins or spread out on the pannable canvas, and they zoom with the PDF. Click a sticky note to open its comment. **Note text size** changes the type size independently of the PDF. The reader remembers your position, including stops in the sticky-note area.
- For sticky notes, the reader prefers [LXGW WenKai Lite](https://github.com/lxgw/LxgwWenKai-Lite) (or LXGW WenKai) and [Patrick Hand](https://fonts.google.com/specimen/Patrick+Hand) installed on the device displaying OpenChamber. If a font is unavailable there, the reader loads the bundled font as needed.
- When OpenChamber's file auto-save is on, annotations are saved as you make them. With auto-save off, use OpenChamber's file toolbar or `Ctrl+S` / `Cmd+S`. Annotations are stored in the PDF itself.
- Select text in pointer mode or click an existing note, then use the **Ask AI** icon in the floating toolbar. It puts the text, file path and PDF page number into the current chat draft without sending it.

OpenChamber 2.8.1 limits file-editor transfers to 20 MB. Files beyond the limit use OpenChamber's normal handling. Saving fails if annotations push an edited PDF over that limit.

Text quotes use the PDF's text layer. Formula layout and symbols may be lost when copied as plain text.

## Third-party notices

The viewer bundles [EmbedPDF](https://github.com/embedpdf/embed-pdf-viewer) and Droid Sans Fallback for CJK text annotations. The font is from Debian's `fonts-droid-fallback` package and is licensed under Apache-2.0; see [`assets/DroidSansFallback.NOTICE.txt`](assets/DroidSansFallback.NOTICE.txt). The build includes dependency notices in `dist/THIRD_PARTY_LICENSES.txt`.

Sticky-note fonts are distributed under the SIL Open Font License 1.1: [LXGW WenKai Lite](assets/LXGWWenKaiLite.OFL.txt) v1.530 (subsetted for web delivery) and [Patrick Hand](assets/PatrickHand.OFL.txt).
