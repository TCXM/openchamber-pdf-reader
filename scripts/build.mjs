import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseManifest } from '@openchamber/sdk/schemas';
import { build } from 'esbuild';
import { highlightGeometry } from './embedpdf-highlight.mjs';

const manifest = parseManifest(JSON.parse(await readFile('package.json', 'utf8')));
if (!manifest.ok) throw new Error(manifest.message);

const output = 'dist';
await mkdir(output, { recursive: true });
const { metafile } = await build({
  entryPoints: ['src/reader.js'],
  outfile: join(output, 'reader.js'),
  bundle: true,
  loader: { '.css': 'text' },
  plugins: [highlightGeometry],
  format: 'iife',
  target: 'es2022',
  minify: true,
  metafile: true,
  logOverride: { 'empty-import-meta': 'silent' },
  legalComments: 'linked',
});

for (const file of ['index.html', 'style.css', 'pdf.svg']) {
  await copyFile(join('src', file), join(output, file));
}
await copyFile(join('node_modules', '@embedpdf', 'viewer', 'dist', 'embedpdf-worker.js'), join(output, 'embedpdf-worker.js'));
const cjkFont = await readFile(join('assets', 'DroidSansFallbackFull.ttf'));
// The extension host serves JSON but does not serve raw font files.
await writeFile(join(output, 'cjk-font.json'), JSON.stringify(cjkFont.toString('base64')));
await copyFile(join('assets', 'DroidSansFallback.NOTICE.txt'), join(output, 'DroidSansFallback.NOTICE.txt'));

const packages = new Set(
  Object.keys(metafile.inputs)
    .map(path => /node_modules\/(@[^/]+\/[^/]+|[^/]+)\//.exec(path)?.[1])
    .filter(Boolean),
);
const notices = await Promise.all([...packages].sort().map(async name => {
  const directory = join('node_modules', name);
  const { version, license } = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
  const files = (await readdir(directory)).filter(file => /^(license|notice|copying)([.-]|$)/i.test(file)).sort();
  const texts = await Promise.all(files.map(file => readFile(join(directory, file), 'utf8')));
  return `## ${name} ${version} (${license ?? 'see license'})\n\n${texts.map(text => text.trim()).join('\n\n')}`;
}));
await writeFile(join(output, 'THIRD_PARTY_LICENSES.txt'), `Licenses for bundled dependencies\n\n${notices.join('\n\n')}\n`);
