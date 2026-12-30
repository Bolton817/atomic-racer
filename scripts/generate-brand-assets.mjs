import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

const assetsDir = resolve(process.cwd(), 'assets');
const publicDir = resolve(process.cwd(), 'public');
mkdirSync(assetsDir, { recursive: true });
mkdirSync(publicDir, { recursive: true });

function buildDefs() {
  return `
    <defs>
      <radialGradient id="bgGrad" cx="50%" cy="46%" r="66%">
        <stop offset="0%" stop-color="#192338"/>
        <stop offset="55%" stop-color="#0B0F19"/>
        <stop offset="100%" stop-color="#05070D"/>
      </radialGradient>
      <radialGradient id="auraGrad" cx="50%" cy="54%" r="50%">
        <stop offset="0%" stop-color="#F59E0B" stop-opacity="0.45"/>
        <stop offset="48%" stop-color="#EA580C" stop-opacity="0.16"/>
        <stop offset="100%" stop-color="#EA580C" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="underglowGrad" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#FDE047" stop-opacity="0.62"/>
        <stop offset="45%" stop-color="#F59E0B" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="#F59E0B" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="goldCrimson" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#FDE047"/>
        <stop offset="50%" stop-color="#F59E0B"/>
        <stop offset="100%" stop-color="#EF4444"/>
      </linearGradient>
      <linearGradient id="crimsonGold" x1="100%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#EF4444"/>
        <stop offset="55%" stop-color="#F59E0B"/>
        <stop offset="100%" stop-color="#38BDF8"/>
      </linearGradient>
      <linearGradient id="lamboBody" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#FEF08A"/>
        <stop offset="28%" stop-color="#F59E0B"/>
        <stop offset="68%" stop-color="#EA580C"/>
        <stop offset="100%" stop-color="#9A3412"/>
      </linearGradient>
      <linearGradient id="lamboHood" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#FEF08A"/>
        <stop offset="42%" stop-color="#FBBF24"/>
        <stop offset="100%" stop-color="#D97706"/>
      </linearGradient>
      <linearGradient id="lamboSideL" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#FCD34D"/>
        <stop offset="55%" stop-color="#EA580C"/>
        <stop offset="100%" stop-color="#7C2D12"/>
      </linearGradient>
      <linearGradient id="lamboSideR" x1="100%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#FCD34D"/>
        <stop offset="55%" stop-color="#EA580C"/>
        <stop offset="100%" stop-color="#7C2D12"/>
      </linearGradient>
      <linearGradient id="roofGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#FDE047"/>
        <stop offset="45%" stop-color="#F59E0B"/>
        <stop offset="100%" stop-color="#B45309"/>
      </linearGradient>
      <linearGradient id="glassGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#1E293B"/>
        <stop offset="42%" stop-color="#0F172A"/>
        <stop offset="60%" stop-color="#020617"/>
        <stop offset="100%" stop-color="#0F172A"/>
      </linearGradient>
      <linearGradient id="glassGlint" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#E0F2FE" stop-opacity="0.45"/>
        <stop offset="50%" stop-color="#38BDF8" stop-opacity="0.1"/>
        <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="carbonGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#27272A"/>
        <stop offset="50%" stop-color="#111318"/>
        <stop offset="100%" stop-color="#050608"/>
      </linearGradient>
      <linearGradient id="intakeGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#030712"/>
        <stop offset="100%" stop-color="#18181B"/>
      </linearGradient>
      <linearGradient id="headlightGlow" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#E0F2FE" stop-opacity="0.5"/>
        <stop offset="100%" stop-color="#38BDF8" stop-opacity="0"/>
      </linearGradient>
      <filter id="drlBlur" x="-40%" y="-40%" width="180%" height="180%">
        <feGaussianBlur stdDeviation="5" result="blur"/>
        <feMerge>
          <feMergeNode in="blur"/>
          <feMergeNode in="SourceGraphic"/>
        </feMerge>
      </filter>
      <pattern id="carbon" width="16" height="16" patternUnits="userSpaceOnUse">
        <rect width="16" height="16" fill="transparent"/>
        <rect x="0" y="0" width="8" height="8" fill="rgba(255,255,255,0.025)"/>
        <rect x="8" y="8" width="8" height="8" fill="rgba(255,255,255,0.025)"/>
      </pattern>
      <clipPath id="faviconClip">
        <rect x="0" y="0" width="64" height="64" rx="14" ry="14"/>
      </clipPath>
    </defs>
  `;
}

// Crisp low front-view Lamborghini Aventador studio emblem framed by AtomicRacer orbital rings
function buildLamboEmblemSvg(cx, cy, scale = 1) {
  return `
    <g transform="translate(${cx}, ${cy}) scale(${scale})">
      <!-- Warm atmospheric studio backlight -->
      <circle cx="0" cy="8" r="320" fill="url(#auraGrad)"/>

      <!-- AtomicRacer electric gold/crimson orbital rings behind car -->
      <ellipse cx="0" cy="-12" rx="330" ry="108" transform="rotate(-17)" fill="none" stroke="url(#goldCrimson)" stroke-width="18" opacity="0.88"/>
      <ellipse cx="0" cy="-12" rx="322" ry="104" transform="rotate(17)" fill="none" stroke="url(#crimsonGold)" stroke-width="11" opacity="0.58"/>
      <circle cx="304" cy="-94" r="14" fill="#FDE047"/>
      <circle cx="-298" cy="70" r="11" fill="#EF4444"/>

      <!-- Floor contact shadow & warm underglow reflection -->
      <ellipse cx="0" cy="144" rx="285" ry="30" fill="#000000" opacity="0.72"/>
      <ellipse cx="0" cy="140" rx="236" ry="20" fill="url(#underglowGrad)"/>

      <!-- Headlight beam spill downward -->
      <polygon points="-226,42 -128,48 -148,148 -262,148" fill="url(#headlightGlow)" opacity="0.5"/>
      <polygon points="226,42 128,48 148,148 262,148" fill="url(#headlightGlow)" opacity="0.5"/>

      <!-- Wide low-profile front tires -->
      <rect x="-266" y="60" width="64" height="84" rx="14" fill="#090B10" stroke="#27272A" stroke-width="3"/>
      <rect x="202" y="60" width="64" height="84" rx="14" fill="#090B10" stroke="#27272A" stroke-width="3"/>
      <rect x="-256" y="70" width="12" height="62" rx="4" fill="#334155" opacity="0.55"/>
      <rect x="244" y="70" width="12" height="62" rx="4" fill="#334155" opacity="0.55"/>

      <!-- Angular Aventador side mirrors grounded cleanly to fender shoulder -->
      <polygon points="-164,-22 -214,-44 -218,-32 -176,-12" fill="#18181B"/>
      <polygon points="-206,-56 -256,-62 -268,-46 -250,-34 -204,-38" fill="url(#lamboSideL)" stroke="#7C2D12" stroke-width="2"/>
      <polygon points="164,-22 214,-44 218,-32 176,-12" fill="#18181B"/>
      <polygon points="206,-56 256,-62 268,-46 250,-34 204,-38" fill="url(#lamboSideR)" stroke="#7C2D12" stroke-width="2"/>

      <!-- Ultra-low stealth Aventador roof & shoulder greenhouse -->
      <polygon points="-112,-98 112,-98 142,-74 -142,-74" fill="url(#roofGrad)"/>
      <polygon points="-108,-96 108,-96 124,-84 -124,-84" fill="#FEF9C3" opacity="0.45"/>

      <!-- Raked dark windshield & A-pillars -->
      <polygon points="-140,-76 140,-76 180,-14 -180,-14" fill="#0B0F19"/>
      <polygon points="-126,-70 126,-70 160,-18 -160,-18" fill="url(#glassGrad)"/>
      <!-- Crisp diagonal windshield reflection -->
      <polygon points="-112,-68 -38,-68 -96,-18 -148,-18" fill="url(#glassGlint)"/>
      <polygon points="4,-68 36,-68 -12,-18 -38,-18" fill="url(#glassGlint)" opacity="0.7"/>
      <!-- Sleek A-pillar highlights -->
      <polygon points="-142,-76 -126,-70 -160,-18 -180,-14" fill="url(#lamboSideL)"/>
      <polygon points="142,-76 126,-70 160,-18 180,-14" fill="url(#lamboSideR)"/>
      <!-- Windshield wiper -->
      <line x1="-18" y1="-22" x2="-92" y2="-32" stroke="#1E293B" stroke-width="4" stroke-linecap="round"/>

      <!-- Sculpted wide Aventador front fenders & upper fascia -->
      <polygon points="-178,-14 -244,4 -268,48 -262,108 -196,120 196,120 262,108 268,48 244,4 178,-14" fill="url(#lamboBody)" stroke="#7C2D12" stroke-width="3"/>

      <!-- Side shoulder highlight planes -->
      <polygon points="-178,-14 -244,4 -226,28 -156,16" fill="url(#lamboSideL)"/>
      <polygon points="178,-14 244,4 226,28 156,16" fill="url(#lamboSideR)"/>

      <!-- Crisp wedge hood plane -->
      <polygon points="-156,-14 156,-14 118,52 0,68 -118,52" fill="url(#lamboHood)"/>
      <!-- Signature twin sharp hood creases converging toward pointed nose -->
      <polygon points="-98,-14 -72,-14 -22,60 -42,56" fill="#FEF9C3" opacity="0.52"/>
      <polygon points="98,-14 72,-14 22,60 42,56" fill="#FEF9C3" opacity="0.52"/>
      <line x1="-112" y1="-14" x2="-48" y2="56" stroke="#9A3412" stroke-width="2.5" opacity="0.72"/>
      <line x1="112" y1="-14" x2="48" y2="56" stroke="#9A3412" stroke-width="2.5" opacity="0.72"/>
      <line x1="0" y1="68" x2="0" y2="-14" stroke="#FEF9C3" stroke-width="1.5" opacity="0.28"/>

      <!-- Subtle nose crest emblem (unbranded geometric shield) -->
      <polygon points="0,42 10,48 6,60 -6,60 -10,48" fill="#0B0F19" stroke="#FDE047" stroke-width="2"/>

      <!-- Angular dark headlight housings -->
      <polygon points="-244,14 -128,32 -140,56 -246,40" fill="#070A10" stroke="#1E293B" stroke-width="2.5"/>
      <polygon points="244,14 128,32 140,56 246,40" fill="#070A10" stroke="#1E293B" stroke-width="2.5"/>

      <!-- Signature Lamborghini Y-shaped glowing white/ice-blue LED DRLs -->
      <g filter="url(#drlBlur)">
        <polyline points="-236,24 -188,36 -144,44" fill="none" stroke="#FFFFFF" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>
        <line x1="-188" y1="36" x2="-228" y2="40" stroke="#E0F2FE" stroke-width="4.5" stroke-linecap="round"/>
        <line x1="-166" y1="40" x2="-154" y2="49" stroke="#7DD3FC" stroke-width="4" stroke-linecap="round"/>

        <polyline points="236,24 188,36 144,44" fill="none" stroke="#FFFFFF" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>
        <line x1="188" y1="36" x2="228" y2="40" stroke="#E0F2FE" stroke-width="4.5" stroke-linecap="round"/>
        <line x1="166" y1="40" x2="154" y2="49" stroke="#7DD3FC" stroke-width="4" stroke-linecap="round"/>
      </g>
      <!-- Sharp bright inner LED core -->
      <polyline points="-234,24 -188,36 -144,44" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <polyline points="234,24 188,36 144,44" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>

      <!-- Aggressive twin Aventador hexagonal front air intakes -->
      <polygon points="-252,58 -134,74 -116,118 -244,112" fill="url(#intakeGrad)" stroke="#3F3F46" stroke-width="2.5"/>
      <polygon points="252,58 134,74 116,118 244,112" fill="url(#intakeGrad)" stroke="#3F3F46" stroke-width="2.5"/>

      <!-- Horizontal aero slats inside outer intakes -->
      <line x1="-242" y1="80" x2="-130" y2="90" stroke="#27272A" stroke-width="4"/>
      <line x1="-238" y1="98" x2="-122" y2="104" stroke="#27272A" stroke-width="4"/>
      <line x1="242" y1="80" x2="130" y2="90" stroke="#27272A" stroke-width="4"/>
      <line x1="238" y1="98" x2="122" y2="104" stroke="#27272A" stroke-width="4"/>

      <!-- Body-color diagonal fangs flanking intakes -->
      <polygon points="-138,68 -118,68 -96,120 -122,120" fill="url(#lamboHood)"/>
      <polygon points="138,68 118,68 96,120 122,120" fill="url(#lamboHood)"/>

      <!-- Central low grille -->
      <polygon points="-102,88 102,88 86,120 -86,120" fill="url(#intakeGrad)" stroke="#3F3F46" stroke-width="2"/>
      <line x1="-94" y1="104" x2="94" y2="104" stroke="#27272A" stroke-width="3.5"/>

      <!-- Nose bridge bevel above central grille -->
      <polygon points="-122,56 122,56 106,86 -106,86" fill="url(#lamboBody)"/>
      <polygon points="-98,60 98,60 88,68 -88,68" fill="#FEF08A" opacity="0.45"/>

      <!-- Matte-carbon front chin splitter with electric gold lip accent -->
      <polygon points="-258,112 -106,118 106,118 258,112 248,132 104,136 -104,136 -248,132" fill="url(#carbonGrad)" stroke="#3F3F46" stroke-width="2"/>
      <polyline points="-238,130 -96,134 96,134 238,130" fill="none" stroke="#F59E0B" stroke-width="3.5" stroke-linecap="round"/>

      <!-- Crisp top edge rim specular accent -->
      <polyline points="-244,4 -180,-14 -140,-76 140,-76 180,-14 244,4" fill="none" stroke="#FEF9C3" stroke-width="2" opacity="0.55"/>
    </g>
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
  // 1. Adaptive background layer (1024x1024)
  const bgSvg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
      ${buildDefs()}
      <rect width="1024" height="1024" fill="url(#bgGrad)"/>
      <rect width="1024" height="1024" fill="url(#carbon)"/>
      <line x1="0" y1="730" x2="1024" y2="730" stroke="rgba(245,158,11,0.12)" stroke-width="4"/>
      <circle cx="512" cy="512" r="446" fill="none" stroke="rgba(245,158,11,0.14)" stroke-width="4"/>
    </svg>
  `;
  await renderSvgToPng(bgSvg, resolve(assetsDir, 'icon-background.png'), 1024, 1024);

  // 2. Adaptive foreground layer (1024x1024, true transparent RGBA, centered inside safe zone)
  const fgSvg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
      ${buildDefs()}
      ${buildLamboEmblemSvg(512, 512, 0.94)}
    </svg>
  `;
  await renderSvgToPng(fgSvg, resolve(assetsDir, 'icon-foreground.png'), 1024, 1024);

  // 3. Full icon (1024x1024)
  const iconOnlySvg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
      ${buildDefs()}
      <rect width="1024" height="1024" fill="url(#bgGrad)"/>
      <rect width="1024" height="1024" fill="url(#carbon)"/>
      <circle cx="512" cy="512" r="460" fill="none" stroke="rgba(245,158,11,0.16)" stroke-width="5"/>
      ${buildLamboEmblemSvg(512, 512, 1.24)}
    </svg>
  `;
  await renderSvgToPng(iconOnlySvg, resolve(assetsDir, 'icon-only.png'), 1024, 1024);

  // 4. Web / PWA / Boot icon (512x512)
  await renderSvgToPng(iconOnlySvg, resolve(publicDir, 'icon.png'), 512, 512);

  // 5. Rounded-square browser favicon (64x64)
  const faviconSvg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
      ${buildDefs()}
      <g clip-path="url(#faviconClip)">
        <rect width="64" height="64" fill="url(#bgGrad)"/>
        ${buildLamboEmblemSvg(32, 32, 0.088)}
        <rect x="1.5" y="1.5" width="61" height="61" rx="13" ry="13" fill="none" stroke="rgba(245,158,11,0.45)" stroke-width="2"/>
      </g>
    </svg>
  `;
  await renderSvgToPng(faviconSvg, resolve(publicDir, 'favicon.png'), 64, 64);

  // 6. Splash screens (2732x2732)
  const splashSvg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="2732" height="2732" viewBox="0 0 2732 2732">
      ${buildDefs()}
      <rect width="2732" height="2732" fill="#0B0F19"/>
      <rect width="2732" height="2732" fill="url(#bgGrad)" opacity="0.92"/>
      <rect width="2732" height="2732" fill="url(#carbon)"/>
      ${buildLamboEmblemSvg(1366, 1210, 1.56)}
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
