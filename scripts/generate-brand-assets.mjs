import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

const assetsDir = resolve(process.cwd(), 'assets');
mkdirSync(assetsDir, { recursive: true });

// Emblem SVG: geometric racing chevron + stylized "AR" monogram + electric gold/crimson atomic ring
function buildEmblemSvg(cx, cy, scale = 1) {
  return `
    <g transform="translate(${cx}, ${cy}) scale(${scale})">
      <!-- Outer electric gold/crimson atomic orbital ring -->
      <ellipse cx="0" cy="0" rx="310" ry="118" transform="rotate(-24)" fill="none" stroke="url(#goldCrimson)" stroke-width="26" opacity="0.96"/>
      <ellipse cx="0" cy="0" rx="310" ry="118" transform="rotate(24)" fill="none" stroke="url(#crimsonGold)" stroke-width="18" opacity="0.72"/>

      <!-- Core dark octagonal shield -->
      <circle cx="0" cy="0" r="210" fill="#0B0F19" stroke="#F59E0B" stroke-width="10"/>

      <!-- Bold geometric racing chevron / stylized AR -->
      <polygon points="0,-148 128,96 76,96 0,-56 -76,96 -128,96" fill="url(#chevronGrad)"/>
      <polygon points="0,-24 54,96 -54,96" fill="#0B0F19"/>
      <!-- Racing cross-bar spark -->
      <rect x="-52" y="24" width="104" height="24" rx="4" fill="#F59E0B"/>
      <polygon points="-24,116 24,116 0,152" fill="#EF4444"/>

      <!-- Orbit electrons -->
      <circle cx="282" cy="-120" r="22" fill="#FDE047"/>
      <circle cx="-275" cy="116" r="18" fill="#EF4444"/>
    </g>
  `;
}

function buildDefs() {
  return `
    <defs>
      <radialGradient id="bgGrad" cx="50%" cy="42%" r="68%">
        <stop offset="0%" stop-color="#141B2D"/>
        <stop offset="65%" stop-color="#0B0F19"/>
        <stop offset="100%" stop-color="#070A12"/>
      </radialGradient>
      <linearGradient id="goldCrimson" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#FDE047"/>
        <stop offset="50%" stop-color="#F59E0B"/>
        <stop offset="100%" stop-color="#EF4444"/>
      </linearGradient>
      <linearGradient id="crimsonGold" x1="100%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#EF4444"/>
        <stop offset="60%" stop-color="#F59E0B"/>
        <stop offset="100%" stop-color="#38BDF8"/>
      </linearGradient>
      <linearGradient id="chevronGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#FFFFFF"/>
        <stop offset="65%" stop-color="#E2E8F0"/>
        <stop offset="100%" stop-color="#94A3B8"/>
      </linearGradient>
      <pattern id="carbon" width="16" height="16" patternUnits="userSpaceOnUse">
        <rect width="16" height="16" fill="transparent"/>
        <rect x="0" y="0" width="8" height="8" fill="rgba(255,255,255,0.025)"/>
        <rect x="8" y="8" width="8" height="8" fill="rgba(255,255,255,0.025)"/>
      </pattern>
    </defs>
  `;
}

async function renderSvgToPng(svgString, outPath, width, height) {
  await sharp(Buffer.from(svgString))
    .resize(width, height)
    .png({ compressionLevel: 9 })
    .toFile(outPath);
  console.log(`Generated ${outPath} (${width}x${height})`);
}

async function main() {
  // 1. Background layer (1024x1024)
  const bgSvg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
      ${buildDefs()}
      <rect width="1024" height="1024" fill="url(#bgGrad)"/>
      <rect width="1024" height="1024" fill="url(#carbon)"/>
      <circle cx="512" cy="512" r="440" fill="none" stroke="rgba(245,158,11,0.12)" stroke-width="4"/>
    </svg>
  `;
  await renderSvgToPng(bgSvg, resolve(assetsDir, 'icon-background.png'), 1024, 1024);

  // 2. Foreground layer (1024x1024, transparent, centered within adaptive safe zone ~62%)
  const fgSvg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
      ${buildDefs()}
      ${buildEmblemSvg(512, 512, 0.96)}
    </svg>
  `;
  await renderSvgToPng(fgSvg, resolve(assetsDir, 'icon-foreground.png'), 1024, 1024);

  // 3. Full icon (1024x1024)
  const iconOnlySvg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
      ${buildDefs()}
      <rect width="1024" height="1024" fill="url(#bgGrad)"/>
      <rect width="1024" height="1024" fill="url(#carbon)"/>
      ${buildEmblemSvg(512, 512, 1.18)}
    </svg>
  `;
  await renderSvgToPng(iconOnlySvg, resolve(assetsDir, 'icon-only.png'), 1024, 1024);

  // 4. Splash screens (2732x2732)
  const splashSvg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="2732" height="2732" viewBox="0 0 2732 2732">
      ${buildDefs()}
      <rect width="2732" height="2732" fill="#0B0F19"/>
      <rect width="2732" height="2732" fill="url(#bgGrad)" opacity="0.9"/>
      <rect width="2732" height="2732" fill="url(#carbon)"/>
      ${buildEmblemSvg(1366, 1230, 1.45)}
      <text
        x="1366"
        y="1740"
        text-anchor="middle"
        font-family="Arial, Helvetica, sans-serif"
        font-weight="900"
        font-style="italic"
        font-size="144"
        letter-spacing="18"
        fill="#F8FAFC"
      >ATOMICRACER</text>
      <rect x="976" y="1792" width="780" height="8" rx="4" fill="url(#goldCrimson)"/>
      <text
        x="1366"
        y="1862"
        text-anchor="middle"
        font-family="Arial, Helvetica, sans-serif"
        font-weight="700"
        font-size="38"
        letter-spacing="16"
        fill="#94A3B8"
      >STREET RACING SERIES</text>
    </svg>
  `;
  await renderSvgToPng(splashSvg, resolve(assetsDir, 'splash.png'), 2732, 2732);
  await renderSvgToPng(splashSvg, resolve(assetsDir, 'splash-dark.png'), 2732, 2732);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
