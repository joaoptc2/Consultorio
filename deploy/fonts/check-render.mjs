// Build-time check of the production image (deploy/Dockerfile, runtime stage).
//
// The image ships its own fonts (this folder) instead of installing them with apt.
// sharp/librsvg must draw REAL glyphs with them: without a usable font, the
// generated initials icon of a clinic without an uploaded icon shows empty boxes
// ("tofu"). This renders the same kind of SVG as apps/api/src/core/branding/icons.ts
// (white text on black) and counts the inked pixels: real glyphs ink thousands of
// pixels, empty boxes only a few dozen. The build fails if the count is too low.
//
// Run from the api package folder (WORKDIR /app/apps/api), where sharp is installed:
//   node check-render.mjs [output.png]
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(join(process.cwd(), 'package.json'));
const sharp = require('sharp');

const SIZE = 192;
// Same font stack as the generated icon, plus families the image does not have
// (they must fall back to the bundled DejaVu Sans, not to nothing).
const CASES = [
  { text: 'FC', family: 'DejaVu Sans, Inter, Arial, Helvetica, sans-serif' },
  { text: 'ÁÇ', family: 'DejaVu Sans, Inter, Arial, Helvetica, sans-serif' },
  { text: 'JM', family: 'Some Missing Font, serif' },
];
// Two bold glyphs at 40% of 192px ink ~2500 pixels; two empty boxes ink ~70.
const MIN_INKED_PIXELS = 1000;

function svg(text, family) {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">` +
    `<rect width="${SIZE}" height="${SIZE}" fill="#000000"/>` +
    `<text x="${SIZE / 2}" y="${SIZE / 2}" dominant-baseline="central" text-anchor="middle" font-family="${family}" font-weight="700" font-size="${SIZE * 0.4}" fill="#ffffff">${text}</text>` +
    '</svg>'
  );
}

let failed = false;
for (const { text, family } of CASES) {
  const image = sharp(Buffer.from(svg(text, family)));
  const { data, info } = await image.clone().raw().toBuffer({ resolveWithObject: true });
  let inked = 0;
  for (let i = 0; i < data.length; i += info.channels) if (data[i] > 128) inked += 1;
  const ok = inked >= MIN_INKED_PIXELS;
  failed ||= !ok;
  console.log(`[fonts] ${ok ? 'ok' : 'ERRO'}: "${text}" (${family}) -> ${inked} pixels desenhados (mínimo ${MIN_INKED_PIXELS})`);
  if (process.argv[2] && text === CASES[0].text) await image.png().toFile(process.argv[2]);
}

if (failed) {
  console.error(
    '[fonts] ERRO: o sharp/librsvg não encontrou uma fonte utilizável. Confira FONTCONFIG_FILE e a pasta ' +
      '/usr/local/share/fonts/jornada (deploy/fonts no repositório).',
  );
  process.exit(1);
}
