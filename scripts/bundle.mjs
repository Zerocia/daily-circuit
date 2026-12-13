import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT_DIR = resolve(__dirname, '..');

const INPUT_HTML = resolve(ROOT_DIR, 'index.html');
const OUTPUT_HTML = resolve(ROOT_DIR, 'day1_workout_checklist.html');

const ASSETS = [
  {
    type: 'style',
    relPath: 'src/styles.css',
    pattern: /<link\b[^>]*\bhref=["'](?:\.\/)?src\/styles\.css["'][^>]*\/?>/i,
  },
  {
    type: 'script',
    relPath: 'src/timer-audio.js',
    pattern: /<script\b[^>]*\bsrc=["'](?:\.\/)?src\/timer-audio\.js["'][^>]*>\s*<\/script>/i,
  },
  {
    type: 'script',
    relPath: 'src/bloom-canvas.js',
    pattern: /<script\b[^>]*\bsrc=["'](?:\.\/)?src\/bloom-canvas\.js["'][^>]*>\s*<\/script>/i,
  },
  {
    type: 'script',
    relPath: 'src/app.js',
    pattern: /<script\b[^>]*\bsrc=["'](?:\.\/)?src\/app\.js["'][^>]*>\s*<\/script>/i,
  },
];

function escapeInlineScript(jsSource) {
  return jsSource.replace(/<\/script/gi, '<\\/script');
}

function escapeInlineStyle(cssSource) {
  return cssSource.replace(/<\/style/gi, '<\\/style');
}

async function bundle() {
  let html = await readFile(INPUT_HTML, 'utf8');

  for (const asset of ASSETS) {
    const absPath = resolve(ROOT_DIR, asset.relPath);
    const content = await readFile(absPath, 'utf8');

    if (!asset.pattern.test(html)) {
      throw new Error(`Expected reference to "${asset.relPath}" was not found in index.html`);
    }

    if (asset.type === 'style') {
      const safeCss = escapeInlineStyle(content.trimEnd());
      html = html.replace(
        asset.pattern,
        () => `<style data-inlined="${asset.relPath}">\n${safeCss}\n  </style>`
      );
    } else {
      const safeJs = escapeInlineScript(content.trimEnd());
      html = html.replace(
        asset.pattern,
        () => `<script data-inlined="${asset.relPath}">\n${safeJs}\n  </script>`
      );
    }
  }

  // Verify no stray local src/ script or link tags remain
  const leftover = html.match(/<(?:script|link)\b[^>]*(?:src|href)=["'](?:\.\/)?src\/[^"']+["'][^>]*>/gi);
  if (leftover) {
    throw new Error(`Uninlined src/ references remain: ${leftover.join(', ')}`);
  }

  await writeFile(OUTPUT_HTML, html, 'utf8');
  console.log(`Bundled standalone HTML -> ${OUTPUT_HTML} (${Buffer.byteLength(html, 'utf8')} bytes)`);
}

bundle().catch((err) => {
  console.error('Bundle failed:', err);
  process.exit(1);
});
