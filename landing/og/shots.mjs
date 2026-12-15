#!/usr/bin/env node
// Turns app screenshots into the page's images (HAN-196). Input: <name>-<light|dark>.png at 780×1688 (a 390×844
// phone at 2×), as og/app-shots/capture.cjs writes them. Output: public/assets/shots/<name>-<scheme>-<300|600>.<avif|webp>.
//
//   SHARP=/path/to/node_modules/sharp node og/shots.mjs <png-dir>
//
// sharp isn't a dependency of the site (it builds with no install); point SHARP at any copy of it.

import { mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as content from '../src/content.mjs';

const sharp = createRequire(import.meta.url)(process.env.SHARP ?? 'sharp');
const src = process.argv[2];
if (!src) throw new Error('usage: node og/shots.mjs <png-dir>');
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'assets', 'shots');
mkdirSync(out, { recursive: true });

// Only the screenshots the page shows (the capture script also makes a few spares).
const used = new Set([content.hero.shot, ...content.features.map((f) => f.shot)]);
const files = readdirSync(src).filter((f) => used.has(f.replace(/-(light|dark)\.png$/, '')) && /-(light|dark)\.png$/.test(f));
if (files.length !== used.size * 2) throw new Error(`expected ${used.size * 2} PNGs (${[...used].join(', ')} × light/dark) in ${src}`);
for (const file of files) {
  for (const width of [300, 600]) {
    const base = join(out, `${file.replace(/\.png$/, '')}-${width}`);
    const img = sharp(join(src, file)).resize({ width });
    await img.clone().avif({ quality: 55, effort: 6 }).toFile(`${base}.avif`);
    await img.clone().webp({ quality: 78, effort: 6 }).toFile(`${base}.webp`);
  }
  console.log(`✓ ${file}`);
}
