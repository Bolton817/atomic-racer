import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

function parseArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) {
    return resolve(process.argv[idx + 1]);
  }
  return resolve(process.cwd(), fallback);
}

const manifestPath = parseArg('--manifest', 'android/app/src/main/AndroidManifest.xml');
const gradlePath = parseArg('--gradle', 'android/app/build.gradle');
const pkgPath = resolve(process.cwd(), 'package.json');

// 1. Patch AndroidManifest.xml -> enforce sensorLandscape on MainActivity
if (!existsSync(manifestPath)) {
  console.error(`AndroidManifest.xml not found at: ${manifestPath}`);
  console.error('Run "npx cap add android" before running this script.');
  process.exit(1);
}

const manifest = readFileSync(manifestPath, 'utf8');
const activityRegex = /<activity\b[^>]*MainActivity[^>]*>/s;
const match = manifest.match(activityRegex);

if (!match) {
  console.error('Could not locate MainActivity <activity> tag in AndroidManifest.xml');
  process.exit(1);
}

const originalTag = match[0];
let updatedTag = originalTag;

if (/android:screenOrientation\s*=/.test(originalTag)) {
  updatedTag = originalTag.replace(
    /android:screenOrientation\s*=\s*"[^"]*"/,
    'android:screenOrientation="sensorLandscape"'
  );
} else {
  updatedTag = originalTag.replace(
    /^<activity\b/,
    '<activity\n            android:screenOrientation="sensorLandscape"'
  );
}

if (updatedTag !== originalTag) {
  writeFileSync(manifestPath, manifest.replace(originalTag, updatedTag), 'utf8');
  console.log(`Updated MainActivity screenOrientation to "sensorLandscape" in ${manifestPath}`);
} else {
  console.log(`AndroidManifest.xml already configured with sensorLandscape: ${manifestPath}`);
}

// 2. Patch android/app/build.gradle -> versionCode, versionName, release signingConfigs
if (!existsSync(gradlePath)) {
  console.log(`build.gradle not found at ${gradlePath}; skipping Gradle signing patch.`);
  process.exit(0);
}

const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const versionName = String(pkg.version || '1.0.0');
const parsedRunNum = parseInt(process.env.GITHUB_RUN_NUMBER || '1', 10);
const versionCode = Number.isFinite(parsedRunNum) && parsedRunNum > 0 ? parsedRunNum : 1;

let gradle = readFileSync(gradlePath, 'utf8');
let gradleChanged = false;

// Update versionCode
if (/versionCode\s+\d+/.test(gradle)) {
  const next = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
  if (next !== gradle) {
    gradle = next;
    gradleChanged = true;
  }
}

// Update versionName
if (/versionName\s+"[^"]*"/.test(gradle)) {
  const next = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);
  if (next !== gradle) {
    gradle = next;
    gradleChanged = true;
  }
}

// Inject guarded release signingConfigs block reading env vars
const SIGNING_MARKER = '/* ATOMICRACER_RELEASE_SIGNING */';
if (!gradle.includes(SIGNING_MARKER)) {
  const signingBlock = `
    ${SIGNING_MARKER}
    signingConfigs {
        release {
            def keystorePath = System.getenv("KEYSTORE_PATH")
            if (keystorePath != null && !keystorePath.isEmpty()) {
                storeFile file(keystorePath)
                storePassword System.getenv("KEYSTORE_PASSWORD")
                keyAlias System.getenv("KEY_ALIAS")
                keyPassword System.getenv("KEY_PASSWORD")
            }
        }
    }
`;
  if (/buildTypes\s*\{/.test(gradle)) {
    gradle = gradle.replace(/(\s*buildTypes\s*\{)/, `${signingBlock}$1`);
    gradleChanged = true;
  }
}

// Attach signingConfig signingConfigs.release inside buildTypes { release { ... } }
if (!/signingConfig\s+signingConfigs\.release/.test(gradle)) {
  const releaseBlockRegex = /(buildTypes\s*\{[\s\S]*?release\s*\{)/;
  if (releaseBlockRegex.test(gradle)) {
    gradle = gradle.replace(
      releaseBlockRegex,
      `$1\n            if (System.getenv("KEYSTORE_PATH")) {\n                signingConfig signingConfigs.release\n            }`
    );
    gradleChanged = true;
  }
}

if (gradleChanged) {
  writeFileSync(gradlePath, gradle, 'utf8');
  console.log(`Updated Gradle versioning (v${versionName}, code ${versionCode}) and release signing in ${gradlePath}`);
} else {
  console.log(`build.gradle already configured: ${gradlePath}`);
}
