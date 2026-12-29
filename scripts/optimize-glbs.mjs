import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';

const MODELS_DIR = path.resolve('public/models');
const CAR_MAX_DIM = 512;
const ENV_MAX_DIM = 256;

function walkGlbs(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkGlbs(fullPath));
    } else if (entry.name.toLowerCase().endsWith('.glb')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

function getMaxDimForFile(filePath) {
  const rel = path.relative(MODELS_DIR, filePath).split(path.sep).join('/');
  const folder = rel.includes('/') ? rel.split('/')[0].toLowerCase() : '';
  return folder === 'cars' ? CAR_MAX_DIM : ENV_MAX_DIM;
}

function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function optimizeFile(io, filePath) {
  const rel = path.relative(MODELS_DIR, filePath).split(path.sep).join('/');
  const maxDim = getMaxDimForFile(filePath);
  const beforeBytes = fs.statSync(filePath).size;

  const doc = await io.read(filePath);
  const textures = doc.getRoot().listTextures();

  let resizedCount = 0;
  const changes = [];

  for (let i = 0; i < textures.length; i++) {
    const tex = textures[i];
    const image = tex.getImage();
    if (!image || image.byteLength === 0) continue;

    const mime = tex.getMimeType() || 'image/png';
    const meta = await sharp(image).metadata();
    const w = meta.width || 0;
    const h = meta.height || 0;

    if (!w || !h || (w <= maxDim && h <= maxDim)) {
      continue;
    }

    let pipeline = sharp(image).resize({
      width: maxDim,
      height: maxDim,
      fit: 'inside',
      withoutEnlargement: true,
    });

    let outBuffer;
    if (mime === 'image/jpeg') {
      outBuffer = await pipeline.jpeg({ quality: 85, mozjpeg: true }).toBuffer();
    } else {
      outBuffer = await pipeline
        .png({ compressionLevel: 9, adaptiveFiltering: true })
        .toBuffer();
    }

    const outMeta = await sharp(outBuffer).metadata();
    tex.setImage(new Uint8Array(outBuffer));
    resizedCount++;
    changes.push(
      `tex[${i}] ${w}x${h} -> ${outMeta.width}x${outMeta.height} (${mime})`
    );
  }

  let afterBytes = beforeBytes;
  if (resizedCount > 0) {
    await io.write(filePath, doc);
    afterBytes = fs.statSync(filePath).size;
    console.log(
      `[RESIZED] ${rel} (cap ${maxDim}px): ${formatMB(beforeBytes)} -> ${formatMB(afterBytes)} | ${changes.join(', ')}`
    );
  } else {
    console.log(`[SKIP]    ${rel} (cap ${maxDim}px): ${formatMB(beforeBytes)}`);
  }

  return { beforeBytes, afterBytes, resizedCount };
}

async function main() {
  const files = walkGlbs(MODELS_DIR);
  if (files.length === 0) {
    console.log('No GLB files found under public/models/.');
    return;
  }

  console.log(`Scanning ${files.length} GLB files in ${MODELS_DIR}...`);
  const io = new NodeIO();

  let totalBefore = 0;
  let totalAfter = 0;
  let filesModified = 0;
  let texturesResized = 0;

  for (const filePath of files) {
    const res = await optimizeFile(io, filePath);
    totalBefore += res.beforeBytes;
    totalAfter += res.afterBytes;
    if (res.resizedCount > 0) filesModified++;
    texturesResized += res.resizedCount;
  }

  const saved = totalBefore - totalAfter;
  console.log('---');
  console.log(
    `Done: ${files.length} files scanned, ${filesModified} modified, ${texturesResized} textures resized.`
  );
  console.log(
    `Total disk size: ${formatMB(totalBefore)} -> ${formatMB(totalAfter)} (saved ${formatMB(saved)}).`
  );
}

main().catch((err) => {
  console.error('optimize-glbs failed:', err);
  process.exit(1);
});
