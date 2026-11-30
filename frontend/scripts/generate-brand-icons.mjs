import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('No Chromium/Chrome/Edge executable found to rasterize brand icons.');
}

const MARK_PATHS = `
  <rect x="9.5" y="9.5" width="49" height="49" rx="14" fill="#111113" />
  <rect x="5" y="5" width="49" height="49" rx="14" fill="#FFE600" stroke="#111113" stroke-width="3" />
  <circle cx="23.5" cy="14.5" r="2.6" fill="#C81E2B" stroke="#111113" stroke-width="1.6" />
  <path
    d="M12.5 22.5L18 38.5L23.5 23.5L29 38.5L34.5 22.5"
    stroke="#111113"
    stroke-width="4.2"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <path
    d="M38.5 22L48 30.5L38.5 39Z"
    fill="#1D4ED8"
    stroke="#111113"
    stroke-width="2.4"
    stroke-linejoin="round"
  />
`;

function buildAnyBadgeSvg(size) {
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64" fill="none">
      ${MARK_PATHS}
    </svg>
  `;
}

function buildMaskableBadgeSvg(size) {
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512" fill="none">
      <defs>
        <pattern id="comic-dots" width="28" height="28" patternUnits="userSpaceOnUse">
          <circle cx="14" cy="14" r="2.1" fill="#FFFFFF" fill-opacity="0.065" />
        </pattern>
        <radialGradient id="ink-glow" cx="50%" cy="46%" r="58%">
          <stop offset="0%" stop-color="#22232D" />
          <stop offset="100%" stop-color="#111113" />
        </radialGradient>
      </defs>

      <!-- Full-bleed dark ink background for OS maskable crop -->
      <rect width="512" height="512" fill="url(#ink-glow)" />
      <rect width="512" height="512" fill="url(#comic-dots)" />

      <!-- WaveLink Stamp centered inside ~62% maskable safe-zone -->
      <g transform="translate(97, 97) scale(5)">
        ${MARK_PATHS}
      </g>
    </svg>
  `;
}

async function renderSvgToPng(page, svgMarkup, size, outPath, transparent) {
  await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
  await page.setContent(
    `<!DOCTYPE html><html><body style="margin:0;padding:0;background:transparent;overflow:hidden;">${svgMarkup}</body></html>`
  );
  await page.screenshot({
    path: outPath,
    type: 'png',
    omitBackground: transparent,
    clip: { x: 0, y: 0, width: size, height: size },
  });
}

async function main() {
  const executablePath = findBrowserExecutable();
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const page = await browser.newPage();

    await renderSvgToPng(
      page,
      buildAnyBadgeSvg(192),
      192,
      path.join(PUBLIC_DIR, 'icon-192.png'),
      true
    );
    await renderSvgToPng(
      page,
      buildAnyBadgeSvg(512),
      512,
      path.join(PUBLIC_DIR, 'wavelink-icon.png'),
      true
    );
    await renderSvgToPng(
      page,
      buildMaskableBadgeSvg(192),
      192,
      path.join(PUBLIC_DIR, 'maskable-icon-192.png'),
      false
    );
    await renderSvgToPng(
      page,
      buildMaskableBadgeSvg(512),
      512,
      path.join(PUBLIC_DIR, 'maskable-icon-512.png'),
      false
    );
    await renderSvgToPng(
      page,
      buildMaskableBadgeSvg(180),
      180,
      path.join(PUBLIC_DIR, 'apple-touch-icon.png'),
      false
    );

    console.log('Generated WaveLink brand PNG icons successfully.');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
