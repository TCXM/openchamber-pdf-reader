import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { parseManifest } from '@openchamber/sdk/schemas';
import { build } from 'esbuild';
import packedPdfium from '@embedpdf/engine-runtime-wasm32/wasm-inline';
import { highlightGeometry } from './embedpdf-highlight.mjs';

const packageInfo = JSON.parse(await readFile('package.json', 'utf8'));
const manifest = parseManifest(packageInfo);
if (!manifest.ok) throw new Error(manifest.message);

const output = 'dist';
await mkdir(output, { recursive: true });
// Remove the optional note fonts left by builds before they became device-only.
const oldNoteFont = /^(?:Lora-Variable\.json|Lora\.OFL\.txt|LXGWWenKaiLite\.OFL\.txt|wenkai-(?:index|\d+)\.json)$/;
await Promise.all((await readdir(output)).filter(file => oldNoteFont.test(file))
  .map(file => rm(join(output, file), { force: true })));
// This extension always supplies a classic Worker and its WASM explicitly.
// Do not embed the portable viewer's other boot paths in the UI script.
const workerOnly = {
  name: 'pdfium-worker-only',
  setup(build) {
    build.onResolve({
      filter: /^(?:#inline-transport|@embedpdf\/engine-runtime-wasm32\/wasm-inline|\.\/embedpdf-worker\.source-[^/]+\.js)$/,
    }, ({ path }) => ({ path, namespace: 'unused-pdfium-fallback' }));
    build.onLoad({ filter: /.*/, namespace: 'unused-pdfium-fallback' }, () => ({
      contents: 'throw new Error("The PDF Reader requires its bundled PDFium worker and WASM asset.");',
    }));
  },
};
const { metafile } = await build({
  entryPoints: ['src/reader.js'],
  outdir: output,
  bundle: true,
  loader: { '.css': 'text' },
  plugins: [highlightGeometry, workerOnly],
  // Relay rewrites the script URL but cannot follow imports inside the script.
  format: 'iife',
  target: 'es2022',
  minify: true,
  metafile: true,
  logOverride: { 'empty-import-meta': 'silent' },
  legalComments: 'linked',
});

const agent = await build({
  entryPoints: ['src/agent-tools.js'],
  outfile: join(output, 'opencode', 'index.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  plugins: [highlightGeometry],
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  minify: true,
  metafile: true,
  legalComments: 'linked',
});
await writeFile(join(output, 'opencode', 'package.json'), JSON.stringify({
  name: 'openchamber-pdf-reader-tools',
  version: packageInfo.version,
  private: true,
  type: 'module',
  exports: { '.': './index.js' },
}));

for (const file of ['index.html', 'style.css', 'pdf.svg']) {
  await copyFile(join('src', file), join(output, file));
}
await copyFile(join('node_modules', '@embedpdf', 'viewer', 'dist', 'embedpdf-worker.js'), join(output, 'embedpdf-worker.js'));
// OpenChamber 2.8.1 serves JSON but not .wasm extension assets.
await writeFile(join(output, 'pdfium-wasm.json'), JSON.stringify(packedPdfium));
const cjkFont = await readFile(join('assets', 'DroidSansFallbackFull.ttf'));
// The extension host serves JSON but does not serve raw font files.
await writeFile(join(output, 'cjk-font-gzip.json'), JSON.stringify(gzipSync(cjkFont).toString('base64')));
await copyFile(join('assets', 'DroidSansFallback.NOTICE.txt'), join(output, 'DroidSansFallback.NOTICE.txt'));

const packages = new Set(
  [...Object.keys(metafile.inputs), ...Object.keys(agent.metafile.inputs)]
    .map(path => /node_modules\/(@[^/]+\/[^/]+|[^/]+)\//.exec(path)?.[1])
    .filter(Boolean),
);
packages.add('@embedpdf/engine-runtime-wasm32');
const notices = await Promise.all([...packages].sort().map(async name => {
  const directory = join('node_modules', name);
  const { version, license } = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
  const files = (await readdir(directory)).filter(file => /^(license|notice|copying)([.-]|$)/i.test(file)).sort();
  const texts = await Promise.all(files.map(file => readFile(join(directory, file), 'utf8')));
  return `## ${name} ${version} (${license ?? 'see license'})\n\n${texts.map(text => text.trim()).join('\n\n')}`;
}));
await writeFile(join(output, 'THIRD_PARTY_LICENSES.txt'), `Licenses for bundled dependencies\n\n${notices.join('\n\n')}\n`);
