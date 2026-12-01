import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOBILE_DIR = path.resolve(__dirname, '..');
const RES_DIR = path.resolve(MOBILE_DIR, 'android/app/src/main/res');
const ASSETS_DIR = path.resolve(MOBILE_DIR, 'src/assets');

const puppeteerEntry = pathToFileURL(
  path.resolve(MOBILE_DIR, '../frontend/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js')
).href;
const { default: puppeteer } = await import(puppeteerEntry);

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
  throw new Error('No Chromium/Chrome/Edge executable found to rasterize Android brand icons.');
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

function buildAdaptiveForegroundSvg(size) {
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512" fill="none">
      <g transform="translate(97, 97) scale(5)">
        ${MARK_PATHS}
      </g>
    </svg>
  `;
}

function buildLegacyLauncherSvg(size, shape) {
  const clipShape =
    shape === 'round'
      ? '<circle cx="256" cy="256" r="244" />'
      : '<rect x="12" y="12" width="488" height="488" rx="112" />';

  const outlineShape =
    shape === 'round'
      ? '<circle cx="256" cy="256" r="244" stroke="#2D2E39" stroke-width="4" />'
      : '<rect x="12" y="12" width="488" height="488" rx="112" stroke="#2D2E39" stroke-width="4" />';

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512" fill="none">
      <defs>
        <clipPath id="launcher-clip">
          ${clipShape}
        </clipPath>
        <pattern id="comic-dots" width="28" height="28" patternUnits="userSpaceOnUse">
          <circle cx="14" cy="14" r="2.1" fill="#FFFFFF" fill-opacity="0.065" />
        </pattern>
        <radialGradient id="ink-glow" cx="50%" cy="46%" r="58%">
          <stop offset="0%" stop-color="#22232D" />
          <stop offset="100%" stop-color="#111113" />
        </radialGradient>
      </defs>

      <g clip-path="url(#launcher-clip)">
        <rect width="512" height="512" fill="url(#ink-glow)" />
        <rect width="512" height="512" fill="url(#comic-dots)" />
        <g transform="translate(97, 97) scale(5)">
          ${MARK_PATHS}
        </g>
      </g>
      ${outlineShape}
    </svg>
  `;
}

async function renderSvgToPng(page, svgMarkup, size, outPath, transparent = true) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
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

const LAUNCHER_DENSITIES = [
  { folder: 'mipmap-mdpi', launcher: 48, foreground: 108 },
  { folder: 'mipmap-hdpi', launcher: 72, foreground: 162 },
  { folder: 'mipmap-xhdpi', launcher: 96, foreground: 216 },
  { folder: 'mipmap-xxhdpi', launcher: 144, foreground: 324 },
  { folder: 'mipmap-xxxhdpi', launcher: 192, foreground: 432 },
];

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
      buildAnyBadgeSvg(512),
      512,
      path.join(ASSETS_DIR, 'wavelink-icon.png'),
      true
    );

    await renderSvgToPng(
      page,
      buildAnyBadgeSvg(256),
      256,
      path.join(RES_DIR, 'drawable-nodpi/launch_logo.png'),
      true
    );

    for (const density of LAUNCHER_DENSITIES) {
      const dir = path.join(RES_DIR, density.folder);
      await renderSvgToPng(
        page,
        buildLegacyLauncherSvg(density.launcher, 'square'),
        density.launcher,
        path.join(dir, 'ic_launcher.png'),
        true
      );
      await renderSvgToPng(
        page,
        buildLegacyLauncherSvg(density.launcher, 'round'),
        density.launcher,
        path.join(dir, 'ic_launcher_round.png'),
        true
      );
      await renderSvgToPng(
        page,
        buildAdaptiveForegroundSvg(density.foreground),
        density.foreground,
        path.join(dir, 'ic_launcher_foreground.png'),
        true
      );
    }

    console.log('Generated all WaveLink Android brand icons successfully.');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
