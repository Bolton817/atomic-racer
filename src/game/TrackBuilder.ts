import * as THREE from 'three';
import { getTrackById } from '../data/trackCatalog';
import type {
  ClosestTrackPoint,
  MinimapData,
  StartPose,
  TrackConfig,
  TrackSample,
} from '../types/game';
import {
  BUILDING_MODELS,
  createInstancedPropGroup,
  getPropFootprintRadius,
  type InstancedPropOptions,
  PROP_MODELS,
  type PropPlacement,
  TREE_MODELS,
} from './PropLoader';

const WORLD_UP = new THREE.Vector3(0, 1, 0);

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class TrackBuilder {
  public readonly config: TrackConfig;
  public readonly group = new THREE.Group();
  public readonly roadWidth: number;
  public readonly drivableHalfWidth: number;
  public readonly sunDirection: THREE.Vector3;

  private readonly curve: THREE.CatmullRomCurve3;
  private readonly samples: TrackSample[] = [];
  private readonly sampleCount = 720;
  private readonly totalLength: number;
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly anisotropy: number;
  private disposed = false;
  private readonly sampleScratch: TrackSample = {
    t: 0,
    position: new THREE.Vector3(),
    tangent: new THREE.Vector3(),
    right: new THREE.Vector3(),
    up: new THREE.Vector3(),
    curvature: 0,
  };
  private readonly closestScratch: ClosestTrackPoint = {
    point: new THREE.Vector3(),
    tangent: new THREE.Vector3(),
    right: new THREE.Vector3(),
    up: new THREE.Vector3(),
    lateralOffset: 0,
    t: 0,
    sampleIndex: 0,
    curvature: 0,
  };

  constructor(config: TrackConfig = getTrackById('nairobi'), maxAnisotropy = 4) {
    this.config = config;
    this.roadWidth = config.roadWidth;
    this.drivableHalfWidth = config.drivableHalfWidth;
    this.sunDirection = new THREE.Vector3(...config.theme.sunDirection).normalize();

    const anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
    this.anisotropy = anisotropy;
    const controlPoints = config.controlPoints.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    this.curve = new THREE.CatmullRomCurve3(controlPoints, true, 'centripetal', 0.5);
    this.totalLength = this.curve.getLength();

    this.buildSamples();
    this.buildSkyDome();
    this.buildGroundAndWater(anisotropy);
    this.buildRoadDeckAndBarriers(anisotropy);
    this.buildCornerCurbs(anisotropy);
    this.buildStartFinishGantry(anisotropy);
    this.buildViaductPillars();
    this.buildStreetlightFallback();
    if (this.config.id === 'monaco') {
      this.buildMonacoTunnel();
    }
    this.buildCityLandmark(anisotropy);

    // Async non-blocking GLB instanced trackside props, trees & skyline buildings
    void this.populateGlbProps();
    void this.populateGlbTrees();
    void this.populateGlbSkyline();
  }

  public getTrackLength(): number {
    return this.totalLength;
  }

  public getStartPose(): StartPose {
    return this.getGridPose(3);
  }

  public getSampleAtProgress(t: number, out: TrackSample = this.sampleScratch): TrackSample {
    const normT = ((t % 1) + 1) % 1;
    const fIdx = normT * this.sampleCount;
    const i0 = Math.floor(fIdx) % this.sampleCount;
    const i1 = (i0 + 1) % this.sampleCount;
    const frac = fIdx - Math.floor(fIdx);

    const s0 = this.samples[i0];
    const s1 = this.samples[i1];
    out.t = normT;
    out.position.copy(s0.position).lerp(s1.position, frac);
    out.tangent.copy(s0.tangent).lerp(s1.tangent, frac).normalize();
    out.right.crossVectors(out.tangent, WORLD_UP).normalize();
    out.up.crossVectors(out.right, out.tangent).normalize();
    out.curvature = s0.curvature * (1 - frac) + s1.curvature * frac;
    return out;
  }

  public getCurvatureAtProgress(t: number): number {
    const normT = ((t % 1) + 1) % 1;
    const fIdx = normT * this.sampleCount;
    const i0 = Math.floor(fIdx) % this.sampleCount;
    const i1 = (i0 + 1) % this.sampleCount;
    const frac = fIdx - Math.floor(fIdx);
    return this.samples[i0].curvature * (1 - frac) + this.samples[i1].curvature * frac;
  }

  public getGridPose(slotIndex: number): StartPose {
    const clampedSlot = Math.max(0, Math.floor(slotIndex));
    const distanceBehind = 8 + clampedSlot * 5.2;
    const laneMag = Math.min(2.8, Math.max(2.0, this.drivableHalfWidth - 2.4));
    const lateralOffset = clampedSlot % 2 === 0 ? -laneMag : laneMag;

    const t = (((1 - distanceBehind / this.totalLength) % 1) + 1) % 1;
    const sample = this.getSampleAtProgress(t);
    const position = sample.position.clone().addScaledVector(sample.right, lateralOffset);
    const heading = Math.atan2(-sample.tangent.x, -sample.tangent.z);

    return {
      position,
      heading,
      tangent: sample.tangent.clone(),
      right: sample.right.clone(),
    };
  }

  public getMinimapData(): MinimapData {
    const step = 6;
    const points: Array<{ x: number; z: number }> = [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < this.sampleCount; i += step) {
      const p = this.samples[i].position;
      points.push({ x: p.x, z: p.z });
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }

    const start = this.samples[0];
    return {
      points,
      bounds: { minX, maxX, minZ, maxZ },
      startPoint: {
        x: start.position.x,
        z: start.position.z,
        dx: start.tangent.x,
        dz: start.tangent.z,
      },
    };
  }

  public getClosestTrackPoint(
    pos: THREE.Vector3,
    hintIndex?: number,
    windowRadius = 12,
    out: ClosestTrackPoint = this.closestScratch
  ): ClosestTrackPoint {
    const count = this.sampleCount;
    let bestIdx = 0;
    let bestDistSq = Infinity;

    if (hintIndex !== undefined && hintIndex >= 0 && hintIndex < count) {
      for (let offset = -windowRadius; offset <= windowRadius; offset++) {
        const idx = (hintIndex + offset + count) % count;
        const p = this.samples[idx].position;
        const dx = pos.x - p.x;
        const dz = pos.z - p.z;
        const distSq = dx * dx + dz * dz;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestIdx = idx;
        }
      }

      if (bestDistSq > 900) {
        bestDistSq = Infinity;
        for (let i = 0; i < count; i++) {
          const p = this.samples[i].position;
          const dx = pos.x - p.x;
          const dz = pos.z - p.z;
          const distSq = dx * dx + dz * dz;
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            bestIdx = i;
          }
        }
      }
    } else {
      for (let i = 0; i < count; i++) {
        const p = this.samples[i].position;
        const dx = pos.x - p.x;
        const dz = pos.z - p.z;
        const distSq = dx * dx + dz * dz;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestIdx = i;
        }
      }
    }

    const s0 = this.samples[bestIdx];
    const sPrev = this.samples[(bestIdx - 1 + count) % count];
    const sNext = this.samples[(bestIdx + 1) % count];

    const segLen = this.totalLength / count;
    const relX = pos.x - s0.position.x;
    const relZ = pos.z - s0.position.z;
    const projAlong = relX * s0.tangent.x + relZ * s0.tangent.z;
    const frac = Math.max(-0.5, Math.min(0.5, projAlong / Math.max(segLen, 0.001)));

    const interpTarget = frac >= 0 ? sNext : sPrev;
    const w = Math.abs(frac);

    out.point.copy(s0.position).lerp(interpTarget.position, w);
    out.tangent.copy(s0.tangent).lerp(interpTarget.tangent, w).normalize();
    out.right.crossVectors(out.tangent, WORLD_UP).normalize();
    out.up.crossVectors(out.right, out.tangent).normalize();

    const offsetVecX = pos.x - out.point.x;
    const offsetVecY = pos.y - out.point.y;
    const offsetVecZ = pos.z - out.point.z;
    out.lateralOffset = offsetVecX * out.right.x + offsetVecY * out.right.y + offsetVecZ * out.right.z;

    const rawT = s0.t + (frac >= 0 ? w / count : -w / count);
    out.t = ((rawT % 1) + 1) % 1;
    out.sampleIndex = bestIdx;
    out.curvature = s0.curvature * (1 - w) + interpTarget.curvature * w;
    return out;
  }

  public getMinTrackClearanceXZ(x: number, z: number, step = 4): number {
    let minSq = Infinity;
    for (let i = 0; i < this.sampleCount; i += step) {
      const p = this.samples[i].position;
      const dx = x - p.x;
      const dz = z - p.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < minSq) minSq = dSq;
    }
    return Math.sqrt(minSq);
  }

  public setShadowQuality(shadowsEnabled: boolean): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.receiveShadow = shadowsEnabled;
      }
    });
  }

  public dispose(): void {
    this.disposed = true;
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }

  private trackDisposable<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  private buildSamples(): void {
    const count = this.sampleCount;
    const positions: THREE.Vector3[] = [];
    const tangents: THREE.Vector3[] = [];

    for (let i = 0; i < count; i++) {
      const t = i / count;
      positions.push(this.curve.getPointAt(t));
      tangents.push(this.curve.getTangentAt(t).normalize());
    }

    for (let i = 0; i < count; i++) {
      const prevTan = tangents[(i - 2 + count) % count];
      const nextTan = tangents[(i + 2) % count];
      const tangent = tangents[i];
      const right = new THREE.Vector3().crossVectors(tangent, WORLD_UP).normalize();
      const up = new THREE.Vector3().crossVectors(right, tangent).normalize();
      const dTanX = nextTan.x - prevTan.x;
      const dTanZ = nextTan.z - prevTan.z;
      const curvature = dTanX * right.x + dTanZ * right.z;

      this.samples.push({
        t: i / count,
        position: positions[i],
        tangent,
        right,
        up,
        curvature,
      });
    }
  }

  private createAsphaltTexture(anisotropy: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const rng = createRng(hashSeed(this.config.id + '_road'));
    const theme = this.config.theme;

    ctx.fillStyle = theme.asphaltBase;
    ctx.fillRect(0, 0, 512, 512);

    const isCityStreet = theme.roadStyle === 'city_street';
    const isF1Street = theme.roadStyle === 'f1_street';
    const wearCenters = [110, 175, 228, 284, 338, 402];
    for (const cx of wearCenters) {
      const grad = ctx.createLinearGradient(cx - 22, 0, cx + 22, 0);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.5, 'rgba(8,10,14,0.24)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(cx - 22, 0, 44, 512);
    }

    // Fast pre-baked 128x128 ImageData asphalt grain tile repeated via createPattern
    const tile = document.createElement('canvas');
    tile.width = 128;
    tile.height = 128;
    const tCtx = tile.getContext('2d')!;
    const imgData = tCtx.createImageData(128, 128);
    const data = imgData.data;
    for (let i = 0; i < 875; i++) {
      const x = Math.floor(rng() * 127);
      const y = Math.floor(rng() * 127);
      const shade = 20 + Math.floor(rng() * 34);
      const r = shade;
      const g = shade + 2;
      const b = shade + 6;
      const a = 115;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const idx = ((y + dy) * 128 + (x + dx)) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = a;
        }
      }
    }
    tCtx.putImageData(imgData, 0, 0);
    const pattern = ctx.createPattern(tile, 'repeat');
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, 512, 512);
    }

    if (isCityStreet) {
      // Subtle transverse asphalt seam lines
      ctx.fillStyle = 'rgba(10, 12, 16, 0.24)';
      ctx.fillRect(0, 252, 512, 4);

      // Outer crisp white gutter / edge lines
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(28, 0, 6, 512);
      ctx.fillRect(478, 0, 6, 512);

      // Double solid amber-yellow center lines dividing opposing city lanes
      ctx.fillStyle = '#eab308';
      ctx.fillRect(246, 0, 6, 512);
      ctx.fillRect(260, 0, 6, 512);

      // Dashed white inner lane dividers
      ctx.fillStyle = 'rgba(241, 245, 249, 0.86)';
      for (let y = 0; y < 512; y += 128) {
        ctx.fillRect(138, y + 20, 6, 68);
        ctx.fillRect(368, y + 20, 6, 68);
      }
    } else if (isF1Street) {
      // Subtle dark rubbered-in F1 racing line down center
      const raceLine = ctx.createLinearGradient(170, 0, 342, 0);
      raceLine.addColorStop(0, 'rgba(0,0,0,0)');
      raceLine.addColorStop(0.5, 'rgba(5,7,12,0.34)');
      raceLine.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = raceLine;
      ctx.fillRect(170, 0, 172, 512);

      // Crisp FIA Grand Prix white track-limit edge lines (no highway yellow shoulders/dashes)
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(34, 0, 8, 512);
      ctx.fillRect(470, 0, 8, 512);
    } else if (theme.roadStyle === 'dubai_boulevard') {
      // Luxury 4-lane Sheikh Zayed Boulevard: warm gold outer shoulder lines
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(34, 0, 8, 512);
      ctx.fillRect(470, 0, 8, 512);

      // Three crisp white dashed lane dividers (4 lanes)
      ctx.fillStyle = 'rgba(255, 251, 235, 0.92)';
      for (let y = 0; y < 512; y += 128) {
        ctx.fillRect(148, y + 18, 6, 74);
        ctx.fillRect(253, y + 18, 6, 74);
        ctx.fillRect(358, y + 18, 6, 74);
      }
    } else {
      // Shoulder lines
      ctx.fillStyle = theme.shoulderColor;
      ctx.fillRect(40, 0, 9, 512);
      ctx.fillRect(463, 0, 9, 512);

      // Dashed lane dividers
      ctx.fillStyle = theme.laneColor;
      for (let y = 0; y < 512; y += 128) {
        ctx.fillRect(182, y + 18, 7, 74);
        ctx.fillRect(323, y + 18, 7, 74);
      }
    }

    const texture = this.trackDisposable(new THREE.CanvasTexture(canvas));
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = anisotropy;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private createCurbTexture(anisotropy: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const isCityStreet = this.config.theme.roadStyle === 'city_street';

    for (let i = 0; i < 8; i++) {
      if (isCityStreet) {
        ctx.fillStyle = i % 2 === 0 ? '#f8fafc' : '#334155';
      } else {
        ctx.fillStyle = i % 2 === 0 ? '#d92626' : '#f1f5f9';
      }
      ctx.fillRect(0, i * 32, 64, 32);
    }

    const texture = this.trackDisposable(new THREE.CanvasTexture(canvas));
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = anisotropy;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private createGroundTexture(anisotropy: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const rng = createRng(hashSeed(this.config.id + '_ground'));
    const theme = this.config.theme;

    ctx.fillStyle = theme.groundColor;
    ctx.fillRect(0, 0, 512, 512);

    for (let i = 0; i < 140; i++) {
      const x = rng() * 512;
      const y = rng() * 512;
      const r = 18 + rng() * 55;
      ctx.fillStyle = rng() > 0.45 ? theme.groundPatchA : theme.groundPatchB;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle =
      this.config.theme.roadStyle === 'city_street'
        ? 'rgba(72, 76, 86, 0.24)'
        : 'rgba(58, 54, 48, 0.18)';
    ctx.lineWidth = 4;
    for (let g = 0; g < 512; g += 128) {
      ctx.beginPath();
      ctx.moveTo(g, 0);
      ctx.lineTo(g, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, g);
      ctx.lineTo(512, g);
      ctx.stroke();
    }

    const texture = this.trackDisposable(new THREE.CanvasTexture(canvas));
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(34, 34);
    texture.anisotropy = anisotropy;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private createBuildingTexture(anisotropy: number, warmTint = false): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const rng = createRng(warmTint ? 303 : hashSeed(this.config.id + '_bldg'));
    const isTokyo = this.config.id === 'tokyo';

    ctx.fillStyle = isTokyo ? '#1e293b' : warmTint ? '#c9b8a3' : '#9aa5b5';
    ctx.fillRect(0, 0, 256, 512);

    const cols = 8;
    const rows = 26;
    const padX = 5;
    const padY = 4;
    const cellW = 256 / cols;
    const cellH = 512 / rows;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const lit = rng();
        if (isTokyo) {
          ctx.fillStyle = lit > 0.78 ? '#22d3ee' : lit > 0.62 ? '#e879f9' : lit > 0.48 ? '#fde68a' : '#0f172a';
        } else if (lit > 0.76) {
          ctx.fillStyle = '#ffcf7a';
        } else if (lit > 0.45) {
          ctx.fillStyle = '#4e5f74';
        } else {
          ctx.fillStyle = '#26303d';
        }
        ctx.fillRect(c * cellW + padX, r * cellH + padY, cellW - padX * 2, cellH - padY * 2);
      }
    }

    const texture = this.trackDisposable(new THREE.CanvasTexture(canvas));
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = anisotropy;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private createBannerTexture(anisotropy: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 192;
    const ctx = canvas.getContext('2d')!;
    const theme = this.config.theme;

    const grad = ctx.createLinearGradient(0, 0, 1024, 192);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.5, '#1e293b');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1024, 192);

    const sq = 24;
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 3; col++) {
        const light = (row + col) % 2 === 0;
        ctx.fillStyle = light ? '#f8fafc' : '#0f172a';
        ctx.fillRect(col * sq, row * sq, sq, sq);
        ctx.fillRect(1024 - (col + 1) * sq, row * sq, sq, sq);
      }
    }

    ctx.fillStyle = theme.bannerAccentA;
    ctx.fillRect(72, 10, 880, 10);
    ctx.fillStyle = theme.bannerAccentB;
    ctx.fillRect(72, 172, 880, 10);

    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 64px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(`ATOMICRACER // ${this.config.name.toUpperCase()}`, 512, 96);

    const texture = this.trackDisposable(new THREE.CanvasTexture(canvas));
    texture.anisotropy = anisotropy;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private buildSkyDome(): void {
    const theme = this.config.theme;
    const skyGeo = this.trackDisposable(new THREE.SphereGeometry(1900, 32, 20));
    const skyMat = this.trackDisposable(
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uTopColor: { value: new THREE.Color(theme.skyTop) },
          uMidColor: { value: new THREE.Color(theme.skyMid) },
          uHorizonColor: { value: new THREE.Color(theme.skyHorizon) },
          uBottomColor: { value: new THREE.Color(theme.skyBottom) },
          uSunDir: { value: this.sunDirection.clone() },
          uSunColor: { value: new THREE.Color(...theme.sunColor) },
          uSunIntensity: { value: theme.sunIntensity },
        },
        vertexShader: `
          varying vec3 vWorldDir;
          void main() {
            vec4 worldPos = modelMatrix * vec4(position, 1.0);
            vWorldDir = normalize(position);
            gl_Position = projectionMatrix * viewMatrix * worldPos;
          }
        `,
        fragmentShader: `
          uniform vec3 uTopColor;
          uniform vec3 uMidColor;
          uniform vec3 uHorizonColor;
          uniform vec3 uBottomColor;
          uniform vec3 uSunDir;
          uniform vec3 uSunColor;
          uniform float uSunIntensity;
          varying vec3 vWorldDir;

          void main() {
            vec3 dir = normalize(vWorldDir);
            float h = dir.y;
            vec3 color;
            if (h >= 0.0) {
              float tMid = smoothstep(0.0, 0.24, h);
              float tTop = smoothstep(0.18, 0.78, h);
              color = mix(uHorizonColor, uMidColor, tMid);
              color = mix(color, uTopColor, tTop);
            } else {
              float tBot = smoothstep(0.0, -0.35, h);
              color = mix(uHorizonColor, uBottomColor, tBot);
            }

            float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
            float halo = pow(sunDot, 12.0) * 0.42 * uSunIntensity;
            float disc = smoothstep(0.9968, 0.9986, sunDot) * uSunIntensity;
            color += uSunColor * (halo + disc);

            gl_FragColor = vec4(color, 1.0);
          }
        `,
      })
    );
    this.group.add(new THREE.Mesh(skyGeo, skyMat));

    if (theme.showStars) {
      const rng = createRng(777);
      const count = 420;
      const positions = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const theta = rng() * Math.PI * 2;
        const phi = Math.acos(0.15 + rng() * 0.85);
        const r = 1600;
        positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        positions[i * 3 + 1] = r * Math.cos(phi);
        positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      }
      const starGeo = this.trackDisposable(new THREE.BufferGeometry());
      starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const starMat = this.trackDisposable(
        new THREE.PointsMaterial({ color: '#e0f2fe', size: 3.4, fog: false })
      );
      this.group.add(new THREE.Points(starGeo, starMat));
    }
  }

  private buildGroundAndWater(anisotropy: number): void {
    const groundGeo = this.trackDisposable(new THREE.PlaneGeometry(3600, 3600));
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        map: this.createGroundTexture(anisotropy),
        roughness: 0.94,
        metalness: 0.0,
      })
    );
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.set(160, 0, -180);
    ground.receiveShadow = true;
    this.group.add(ground);

    // Port Hercule & Mediterranean Sea wrapping South and East of the Circuit de Monaco
    if (this.config.theme.groundIsHarbor) {
      const waterMat = this.trackDisposable(
        new THREE.MeshStandardMaterial({
          color: '#0891b2',
          roughness: 0.14,
          metalness: 0.58,
        })
      );

      // South Port Hercule basin (z = 294..1700)
      const southWaterGeo = this.trackDisposable(new THREE.PlaneGeometry(2400, 1406));
      southWaterGeo.rotateX(-Math.PI / 2);
      const southWater = new THREE.Mesh(southWaterGeo, waterMat);
      southWater.position.set(700, 0.35, 997);
      this.group.add(southWater);

      // East Mediterranean offshore expanse (x = 404..1800)
      const eastWaterGeo = this.trackDisposable(new THREE.PlaneGeometry(1396, 2600));
      eastWaterGeo.rotateX(-Math.PI / 2);
      const eastWater = new THREE.Mesh(eastWaterGeo, waterMat);
      eastWater.position.set(1102, 0.35, -300);
      this.group.add(eastWater);

      // Pale Mediterranean limestone quay promenades
      const quayMat = this.trackDisposable(
        new THREE.MeshStandardMaterial({ color: '#e5dfd5', roughness: 0.86 })
      );
      const southQuayGeo = this.trackDisposable(new THREE.BoxGeometry(920, 1.4, 16));
      const southQuay = new THREE.Mesh(southQuayGeo, quayMat);
      southQuay.position.set(40, 0.7, 290);
      this.group.add(southQuay);

      const eastQuayGeo = this.trackDisposable(new THREE.BoxGeometry(16, 1.4, 960));
      const eastQuay = new THREE.Mesh(eastQuayGeo, quayMat);
      eastQuay.position.set(400, 0.7, -180);
      this.group.add(eastQuay);
    }

    // Arabian Gulf coastline & Jumeirah Beach Promenade flanking the west side of Dubai
    if (this.config.id === 'dubai') {
      const gulfMat = this.trackDisposable(
        new THREE.MeshStandardMaterial({
          color: '#06b6d4',
          roughness: 0.14,
          metalness: 0.56,
        })
      );
      const gulfGeo = this.trackDisposable(new THREE.PlaneGeometry(1800, 3200));
      gulfGeo.rotateX(-Math.PI / 2);
      const gulfWater = new THREE.Mesh(gulfGeo, gulfMat);
      gulfWater.position.set(-1354, 0.35, -240);
      this.group.add(gulfWater);

      const beachMat = this.trackDisposable(
        new THREE.MeshStandardMaterial({ color: '#e6cfa8', roughness: 0.92, metalness: 0.0 })
      );
      const beachGeo = this.trackDisposable(new THREE.BoxGeometry(22, 0.9, 1700));
      const beach = new THREE.Mesh(beachGeo, beachMat);
      beach.position.set(-444, 0.45, -240);
      this.group.add(beach);

      const seawallMat = this.trackDisposable(
        new THREE.MeshStandardMaterial({ color: '#f1ece2', roughness: 0.78, metalness: 0.05 })
      );
      const seawallGeo = this.trackDisposable(new THREE.BoxGeometry(2.5, 1.3, 1700));
      const seawall = new THREE.Mesh(seawallGeo, seawallMat);
      seawall.position.set(-454, 0.65, -240);
      this.group.add(seawall);
    }
  }

  private buildRoadDeckAndBarriers(anisotropy: number): void {
    const count = this.sampleCount;
    const halfW = this.roadWidth * 0.5;
    const barrierInner = this.drivableHalfWidth + 0.55;
    const barrierOuter = barrierInner + 0.65;
    const barrierHeight = 1.12;
    const deckDepth = 1.35;
    const theme = this.config.theme;

    const roadPositions: number[] = [];
    const roadNormals: number[] = [];
    const roadUvs: number[] = [];
    const roadIndices: number[] = [];
    const structPositions: number[] = [];
    const structIndices: number[] = [];

    const pushQuad = (
      arrPos: number[],
      arrIdx: number[],
      a: THREE.Vector3,
      b: THREE.Vector3,
      c: THREE.Vector3,
      d: THREE.Vector3
    ) => {
      const base = arrPos.length / 3;
      arrPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
      arrIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const vScale = this.totalLength / 18;
    for (let i = 0; i <= count; i++) {
      const s = this.samples[i % count];
      const left = s.position.clone().addScaledVector(s.right, -halfW);
      const right = s.position.clone().addScaledVector(s.right, halfW);
      const v = (i / count) * vScale;

      roadPositions.push(left.x, left.y, left.z, right.x, right.y, right.z);
      roadNormals.push(s.up.x, s.up.y, s.up.z, s.up.x, s.up.y, s.up.z);
      roadUvs.push(0, v, 1, v);

      if (i < count) {
        const b = i * 2;
        roadIndices.push(b, b + 1, b + 3, b, b + 3, b + 2);
      }
    }

    const roadGeo = this.trackDisposable(new THREE.BufferGeometry());
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPositions, 3));
    roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roadNormals, 3));
    roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUvs, 2));
    roadGeo.setIndex(roadIndices);

    const roadMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        map: this.createAsphaltTexture(anisotropy),
        roughness: theme.asphaltRoughness,
        metalness: theme.asphaltMetalness,
      })
    );
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    this.group.add(roadMesh);

    const leftNeonPos: number[] = [];
    const leftNeonIdx: number[] = [];
    const rightNeonPos: number[] = [];
    const rightNeonIdx: number[] = [];
    const isCityStreet = theme.roadStyle === 'city_street';

    if (isCityStreet) {
      // Ground-level city street: raised paved concrete sidewalks + low steel pedestrian guardrails
      const sidewalkInner = this.drivableHalfWidth + 0.35;
      const sidewalkOuter = sidewalkInner + 4.6;
      const sidewalkH = 0.24;
      const railOffset = sidewalkInner + 0.22;
      const railBot = sidewalkH + 0.42;
      const railTop = sidewalkH + 0.72;

      const sidewalkPositions: number[] = [];
      const sidewalkIndices: number[] = [];
      const railPositions: number[] = [];
      const railIndices: number[] = [];

      for (let i = 0; i < count; i++) {
        const s0 = this.samples[i];
        const s1 = this.samples[(i + 1) % count];
        const pt = (s: TrackSample, xOff: number, yOff: number) =>
          s.position.clone().addScaledVector(s.right, xOff).addScaledVector(s.up, yOff);

        // Left sidewalk curb face + top deck + outer edge
        pushQuad(
          sidewalkPositions,
          sidewalkIndices,
          pt(s0, -sidewalkInner, 0),
          pt(s0, -sidewalkInner, sidewalkH),
          pt(s1, -sidewalkInner, sidewalkH),
          pt(s1, -sidewalkInner, 0)
        );
        pushQuad(
          sidewalkPositions,
          sidewalkIndices,
          pt(s0, -sidewalkInner, sidewalkH),
          pt(s0, -sidewalkOuter, sidewalkH),
          pt(s1, -sidewalkOuter, sidewalkH),
          pt(s1, -sidewalkInner, sidewalkH)
        );
        pushQuad(
          sidewalkPositions,
          sidewalkIndices,
          pt(s0, -sidewalkOuter, sidewalkH),
          pt(s0, -sidewalkOuter, -0.2),
          pt(s1, -sidewalkOuter, -0.2),
          pt(s1, -sidewalkOuter, sidewalkH)
        );

        // Right sidewalk curb face + top deck + outer edge
        pushQuad(
          sidewalkPositions,
          sidewalkIndices,
          pt(s1, sidewalkInner, 0),
          pt(s1, sidewalkInner, sidewalkH),
          pt(s0, sidewalkInner, sidewalkH),
          pt(s0, sidewalkInner, 0)
        );
        pushQuad(
          sidewalkPositions,
          sidewalkIndices,
          pt(s1, sidewalkInner, sidewalkH),
          pt(s1, sidewalkOuter, sidewalkH),
          pt(s0, sidewalkOuter, sidewalkH),
          pt(s0, sidewalkInner, sidewalkH)
        );
        pushQuad(
          sidewalkPositions,
          sidewalkIndices,
          pt(s1, sidewalkOuter, sidewalkH),
          pt(s1, sidewalkOuter, -0.2),
          pt(s0, sidewalkOuter, -0.2),
          pt(s0, sidewalkOuter, sidewalkH)
        );

        // Low urban steel pedestrian rails on both sidewalks
        pushQuad(
          railPositions,
          railIndices,
          pt(s0, -railOffset, railBot),
          pt(s0, -railOffset, railTop),
          pt(s1, -railOffset, railTop),
          pt(s1, -railOffset, railBot)
        );
        pushQuad(
          railPositions,
          railIndices,
          pt(s1, railOffset, railBot),
          pt(s1, railOffset, railTop),
          pt(s0, railOffset, railTop),
          pt(s0, railOffset, railBot)
        );
      }

      const swGeo = this.trackDisposable(new THREE.BufferGeometry());
      swGeo.setAttribute('position', new THREE.Float32BufferAttribute(sidewalkPositions, 3));
      swGeo.setIndex(sidewalkIndices);
      swGeo.computeVertexNormals();
      const swMat = this.trackDisposable(
        new THREE.MeshStandardMaterial({ color: '#6b7280', roughness: 0.9, metalness: 0.04 })
      );
      const swMesh = new THREE.Mesh(swGeo, swMat);
      swMesh.receiveShadow = true;
      this.group.add(swMesh);

      const railGeo = this.trackDisposable(new THREE.BufferGeometry());
      railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPositions, 3));
      railGeo.setIndex(railIndices);
      railGeo.computeVertexNormals();
      const railMat = this.trackDisposable(
        new THREE.MeshStandardMaterial({
          color: '#94a3b8',
          roughness: 0.45,
          metalness: 0.65,
          side: THREE.DoubleSide,
        })
      );
      this.group.add(new THREE.Mesh(railGeo, railMat));

      // Zebra pedestrian crosswalks at key city intersections
      const cwCanvas = document.createElement('canvas');
      cwCanvas.width = 512;
      cwCanvas.height = 128;
      const cwCtx = cwCanvas.getContext('2d')!;
      cwCtx.clearRect(0, 0, 512, 128);
      cwCtx.fillStyle = 'rgba(241, 245, 249, 0.86)';
      for (let sx = 24; sx < 488; sx += 44) {
        cwCtx.fillRect(sx, 12, 24, 104);
      }
      const cwTex = this.trackDisposable(new THREE.CanvasTexture(cwCanvas));
      cwTex.colorSpace = THREE.SRGBColorSpace;
      const cwGeo = this.trackDisposable(new THREE.PlaneGeometry(this.drivableHalfWidth * 1.94, 4.2));
      cwGeo.rotateX(-Math.PI / 2);
      const cwMat = this.trackDisposable(
        new THREE.MeshStandardMaterial({
          map: cwTex,
          transparent: true,
          roughness: 0.78,
          polygonOffset: true,
          polygonOffsetFactor: -1,
        })
      );
      const crosswalkIndices = [24, 95, 175, 255, 335, 415, 495, 575];
      for (const idx of crosswalkIndices) {
        const s = this.samples[idx % count];
        const cw = new THREE.Mesh(cwGeo, cwMat);
        cw.position.copy(s.position).addScaledVector(s.up, 0.025);
        cw.rotation.y = Math.atan2(-s.tangent.x, -s.tangent.z);
        cw.receiveShadow = true;
        this.group.add(cw);
      }
    } else {
      for (let i = 0; i < count; i++) {
        const s0 = this.samples[i];
        const s1 = this.samples[(i + 1) % count];
        const pt = (s: TrackSample, xOff: number, yOff: number) =>
          s.position.clone().addScaledVector(s.right, xOff).addScaledVector(s.up, yOff);

        const li0 = pt(s0, -barrierInner, 0);
        const li1 = pt(s1, -barrierInner, 0);
        const lit0 = pt(s0, -barrierInner - 0.14, barrierHeight);
        const lit1 = pt(s1, -barrierInner - 0.14, barrierHeight);
        const lot0 = pt(s0, -barrierOuter, barrierHeight);
        const lot1 = pt(s1, -barrierOuter, barrierHeight);
        const lob0 = pt(s0, -barrierOuter, -deckDepth);
        const lob1 = pt(s1, -barrierOuter, -deckDepth);

        pushQuad(structPositions, structIndices, li0, lit0, lit1, li1);
        pushQuad(structPositions, structIndices, lit0, lot0, lot1, lit1);
        pushQuad(structPositions, structIndices, lot0, lob0, lob1, lot1);

        const ri0 = pt(s0, barrierInner, 0);
        const ri1 = pt(s1, barrierInner, 0);
        const rit0 = pt(s0, barrierInner + 0.14, barrierHeight);
        const rit1 = pt(s1, barrierInner + 0.14, barrierHeight);
        const rot0 = pt(s0, barrierOuter, barrierHeight);
        const rot1 = pt(s1, barrierOuter, barrierHeight);
        const rob0 = pt(s0, barrierOuter, -deckDepth);
        const rob1 = pt(s1, barrierOuter, -deckDepth);

        pushQuad(structPositions, structIndices, ri1, rit1, rit0, ri0);
        pushQuad(structPositions, structIndices, rit1, rot1, rot0, rit0);
        pushQuad(structPositions, structIndices, rot1, rob1, rob0, rot0);
        pushQuad(structPositions, structIndices, lob1, lob0, rob0, rob1);

        if (theme.neonBarrierColors) {
          pushQuad(
            leftNeonPos,
            leftNeonIdx,
            pt(s0, -barrierInner + 0.04, 0.86),
            pt(s0, -barrierInner + 0.04, 1.06),
            pt(s1, -barrierInner + 0.04, 1.06),
            pt(s1, -barrierInner + 0.04, 0.86)
          );
          pushQuad(
            rightNeonPos,
            rightNeonIdx,
            pt(s1, barrierInner - 0.04, 0.86),
            pt(s1, barrierInner - 0.04, 1.06),
            pt(s0, barrierInner - 0.04, 1.06),
            pt(s0, barrierInner - 0.04, 0.86)
          );
        }
      }

      const structGeo = this.trackDisposable(new THREE.BufferGeometry());
      structGeo.setAttribute('position', new THREE.Float32BufferAttribute(structPositions, 3));
      structGeo.setIndex(structIndices);
      structGeo.computeVertexNormals();

      const structMat = this.trackDisposable(
        new THREE.MeshStandardMaterial({
          color: theme.barrierColor,
          roughness:
            theme.roadStyle === 'f1_street'
              ? 0.35
              : theme.roadStyle === 'dubai_boulevard'
                ? 0.48
                : 0.86,
          metalness:
            theme.roadStyle === 'f1_street'
              ? 0.65
              : theme.roadStyle === 'dubai_boulevard'
                ? 0.22
                : 0.1,
        })
      );
      const structMesh = new THREE.Mesh(structGeo, structMat);
      structMesh.receiveShadow = true;
      this.group.add(structMesh);

      // Monaco GP red-and-white safety trim stripe along top of silver Armco barriers
      if (theme.roadStyle === 'f1_street') {
        const trimPos: number[] = [];
        const trimUvs: number[] = [];
        const trimIdx: number[] = [];
        for (let i = 0; i < count; i++) {
          const s0 = this.samples[i];
          const s1 = this.samples[(i + 1) % count];
          const pt = (s: TrackSample, xOff: number, yOff: number) =>
            s.position.clone().addScaledVector(s.right, xOff).addScaledVector(s.up, yOff);
          const u0 = i * 0.5;
          const u1 = u0 + 0.5;

          const baseL = trimPos.length / 3;
          const l0 = pt(s0, -barrierInner - 0.09, barrierHeight - 0.24);
          const l1 = pt(s0, -barrierInner - 0.12, barrierHeight - 0.01);
          const l2 = pt(s1, -barrierInner - 0.12, barrierHeight - 0.01);
          const l3 = pt(s1, -barrierInner - 0.09, barrierHeight - 0.24);
          trimPos.push(l0.x, l0.y, l0.z, l1.x, l1.y, l1.z, l2.x, l2.y, l2.z, l3.x, l3.y, l3.z);
          trimUvs.push(0, u0, 1, u0, 1, u1, 0, u1);
          trimIdx.push(baseL, baseL + 1, baseL + 2, baseL, baseL + 2, baseL + 3);

          const baseR = trimPos.length / 3;
          const r0 = pt(s1, barrierInner + 0.09, barrierHeight - 0.24);
          const r1 = pt(s1, barrierInner + 0.12, barrierHeight - 0.01);
          const r2 = pt(s0, barrierInner + 0.12, barrierHeight - 0.01);
          const r3 = pt(s0, barrierInner + 0.09, barrierHeight - 0.24);
          trimPos.push(r0.x, r0.y, r0.z, r1.x, r1.y, r1.z, r2.x, r2.y, r2.z, r3.x, r3.y, r3.z);
          trimUvs.push(0, u0, 1, u0, 1, u1, 0, u1);
          trimIdx.push(baseR, baseR + 1, baseR + 2, baseR, baseR + 2, baseR + 3);
        }
        const trimGeo = this.trackDisposable(new THREE.BufferGeometry());
        trimGeo.setAttribute('position', new THREE.Float32BufferAttribute(trimPos, 3));
        trimGeo.setAttribute('uv', new THREE.Float32BufferAttribute(trimUvs, 2));
        trimGeo.setIndex(trimIdx);
        trimGeo.computeVertexNormals();
        const trimMat = this.trackDisposable(
          new THREE.MeshStandardMaterial({
            map: this.createCurbTexture(anisotropy),
            roughness: 0.55,
            polygonOffset: true,
            polygonOffsetFactor: -1,
          })
        );
        this.group.add(new THREE.Mesh(trimGeo, trimMat));
      }

      if (theme.neonBarrierColors) {
        const [leftHex, rightHex] = theme.neonBarrierColors;
        const lnGeo = this.trackDisposable(new THREE.BufferGeometry());
        lnGeo.setAttribute('position', new THREE.Float32BufferAttribute(leftNeonPos, 3));
        lnGeo.setIndex(leftNeonIdx);
        const lnMat = this.trackDisposable(new THREE.MeshBasicMaterial({ color: leftHex }));
        this.group.add(new THREE.Mesh(lnGeo, lnMat));

        const rnGeo = this.trackDisposable(new THREE.BufferGeometry());
        rnGeo.setAttribute('position', new THREE.Float32BufferAttribute(rightNeonPos, 3));
        rnGeo.setIndex(rightNeonIdx);
        const rnMat = this.trackDisposable(new THREE.MeshBasicMaterial({ color: rightHex }));
        this.group.add(new THREE.Mesh(rnGeo, rnMat));
      }
    }

    // Checkered start/finish stripe
    const stripCanvas = document.createElement('canvas');
    stripCanvas.width = 512;
    stripCanvas.height = 64;
    const sCtx = stripCanvas.getContext('2d')!;
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 16; c++) {
        sCtx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#111827';
        sCtx.fillRect(c * 32, r * 32, 32, 32);
      }
    }
    const stripTex = this.trackDisposable(new THREE.CanvasTexture(stripCanvas));
    stripTex.colorSpace = THREE.SRGBColorSpace;
    const stripGeo = this.trackDisposable(new THREE.PlaneGeometry(this.drivableHalfWidth * 2.02, 2.6));
    stripGeo.rotateX(-Math.PI / 2);
    const stripMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        map: stripTex,
        roughness: 0.72,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      })
    );
    const startSample = this.samples[0];
    const stripMesh = new THREE.Mesh(stripGeo, stripMat);
    stripMesh.position.copy(startSample.position).addScaledVector(startSample.up, 0.03);
    stripMesh.rotation.y = Math.atan2(-startSample.tangent.x, -startSample.tangent.z);
    stripMesh.receiveShadow = true;
    this.group.add(stripMesh);

    // 9 staggered white F1 starting grid boxes behind the start/finish line on Monaco
    if (theme.roadStyle === 'f1_street') {
      const boxCanvas = document.createElement('canvas');
      boxCanvas.width = 128;
      boxCanvas.height = 192;
      const bCtx = boxCanvas.getContext('2d')!;
      bCtx.clearRect(0, 0, 128, 192);
      bCtx.strokeStyle = 'rgba(248, 250, 252, 0.92)';
      bCtx.lineWidth = 10;
      bCtx.beginPath();
      bCtx.moveTo(10, 62);
      bCtx.lineTo(10, 10);
      bCtx.lineTo(118, 10);
      bCtx.lineTo(118, 62);
      bCtx.stroke();
      const boxTex = this.trackDisposable(new THREE.CanvasTexture(boxCanvas));
      boxTex.colorSpace = THREE.SRGBColorSpace;
      const boxGeo = this.trackDisposable(new THREE.PlaneGeometry(2.8, 4.6));
      boxGeo.rotateX(-Math.PI / 2);
      const boxMat = this.trackDisposable(
        new THREE.MeshBasicMaterial({
          map: boxTex,
          transparent: true,
          polygonOffset: true,
          polygonOffsetFactor: -1,
        })
      );

      for (let slot = 0; slot < 9; slot++) {
        const pose = this.getGridPose(slot);
        const gridBox = new THREE.Mesh(boxGeo, boxMat);
        gridBox.position.copy(pose.position).setY(pose.position.y + 0.03);
        gridBox.rotation.y = pose.heading;
        this.group.add(gridBox);
      }
    }
  }

  private buildCornerCurbs(anisotropy: number): void {
    const curbMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        map: this.createCurbTexture(anisotropy),
        roughness: 0.72,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      })
    );

    const threshold = this.config.id === 'monaco' ? 0.022 : 0.04;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const curbInner = this.drivableHalfWidth - 0.55;
    const curbOuter = this.drivableHalfWidth + 0.55;
    const yLift = 0.06;

    const addCurbSegment = (i0: number, i1: number, side: -1 | 1, uvAcc: number) => {
      const s0 = this.samples[i0];
      const s1 = this.samples[i1];
      const p0a = s0.position.clone().addScaledVector(s0.right, side * curbInner).addScaledVector(s0.up, yLift);
      const p0b = s0.position.clone().addScaledVector(s0.right, side * curbOuter).addScaledVector(s0.up, yLift + 0.08);
      const p1a = s1.position.clone().addScaledVector(s1.right, side * curbInner).addScaledVector(s1.up, yLift);
      const p1b = s1.position.clone().addScaledVector(s1.right, side * curbOuter).addScaledVector(s1.up, yLift + 0.08);

      const base = positions.length / 3;
      if (side === 1) {
        positions.push(p0a.x, p0a.y, p0a.z, p0b.x, p0b.y, p0b.z, p1a.x, p1a.y, p1a.z, p1b.x, p1b.y, p1b.z);
      } else {
        positions.push(p0b.x, p0b.y, p0b.z, p0a.x, p0a.y, p0a.z, p1b.x, p1b.y, p1b.z, p1a.x, p1a.y, p1a.z);
      }
      uvs.push(0, uvAcc, 1, uvAcc, 0, uvAcc + 0.5, 1, uvAcc + 0.5);
      indices.push(base, base + 1, base + 3, base, base + 3, base + 2);
    };

    for (let i = 0; i < this.sampleCount; i++) {
      const next = (i + 1) % this.sampleCount;
      const c = this.samples[i].curvature;
      if (Math.abs(c) > threshold) {
        addCurbSegment(i, next, 1, i * 0.5);
        addCurbSegment(i, next, -1, i * 0.5);
      }
    }

    if (indices.length === 0) return;

    const curbGeo = this.trackDisposable(new THREE.BufferGeometry());
    curbGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    curbGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    curbGeo.setIndex(indices);
    curbGeo.computeVertexNormals();

    const curbMesh = new THREE.Mesh(curbGeo, curbMat);
    curbMesh.receiveShadow = true;
    this.group.add(curbMesh);
  }

  private buildStartFinishGantry(anisotropy: number): void {
    const start = this.samples[0];
    const theme = this.config.theme;
    const gantry = new THREE.Group();
    gantry.position.copy(start.position);
    gantry.rotation.y = Math.atan2(-start.tangent.x, -start.tangent.z);

    const metalMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.45, metalness: 0.72 })
    );
    const accentMat = this.trackDisposable(
      new THREE.MeshBasicMaterial({ color: theme.bannerAccentA })
    );

    const span = this.roadWidth + 1.4;
    const height = 8.4;

    const legGeo = this.trackDisposable(new THREE.BoxGeometry(1.1, height, 1.3));
    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, metalMat);
      leg.position.set(side * (span * 0.5), height * 0.5, 0);
      leg.castShadow = true;
      gantry.add(leg);

      const stripe = new THREE.Mesh(
        this.trackDisposable(new THREE.BoxGeometry(1.2, 0.55, 1.4)),
        accentMat
      );
      stripe.position.set(side * (span * 0.5), 2.2, 0);
      gantry.add(stripe);
    }

    const beam = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(span + 1.2, 2.5, 1.45)),
      metalMat
    );
    beam.position.set(0, height - 0.8, 0);
    beam.castShadow = true;
    gantry.add(beam);

    const bannerTex = this.createBannerTexture(anisotropy);
    const bannerGeo = this.trackDisposable(new THREE.PlaneGeometry(span - 1.2, 2.6));
    const bannerMat = this.trackDisposable(new THREE.MeshBasicMaterial({ map: bannerTex }));
    const frontBanner = new THREE.Mesh(bannerGeo, bannerMat);
    frontBanner.position.set(0, height - 0.8, 0.76);
    gantry.add(frontBanner);

    const backBanner = new THREE.Mesh(bannerGeo, bannerMat);
    backBanner.position.set(0, height - 0.8, -0.76);
    backBanner.rotation.y = Math.PI;
    gantry.add(backBanner);

    const podMat = this.trackDisposable(new THREE.MeshBasicMaterial({ color: '#22c55e' }));
    const podGeo = this.trackDisposable(new THREE.CylinderGeometry(0.24, 0.24, 0.22, 12));
    podGeo.rotateX(Math.PI / 2);
    for (const x of [-4.4, -2.2, 0, 2.2, 4.4]) {
      const pod = new THREE.Mesh(podGeo, podMat);
      pod.position.set(x, height - 2.35, 0.72);
      gantry.add(pod);
    }

    this.group.add(gantry);
  }

  private buildViaductPillars(): void {
    const matrices: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    for (let i = 0; i < this.sampleCount; i += 14) {
      const s = this.samples[i];
      if (s.position.y <= 3.0) continue;
      const pillarHeight = s.position.y - 0.8;
      dummy.position.set(s.position.x, pillarHeight * 0.5, s.position.z);
      dummy.rotation.set(0, Math.atan2(-s.tangent.x, -s.tangent.z), 0);
      dummy.scale.set(1, pillarHeight, 1);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());
    }

    if (matrices.length === 0) return;

    const geo = this.trackDisposable(new THREE.CylinderGeometry(1.15, 1.45, 1, 10));
    const mat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#8f969e', roughness: 0.92, metalness: 0.05 })
    );
    const instanced = this.trackDisposable(new THREE.InstancedMesh(geo, mat, matrices.length));
    for (let i = 0; i < matrices.length; i++) instanced.setMatrixAt(i, matrices[i]);
    instanced.instanceMatrix.needsUpdate = true;
    instanced.receiveShadow = true;
    this.group.add(instanced);
  }

  private buildStreetlightFallback(): void {
    // Emissive lamp glow heads provide bright crisp night/twilight readability alongside GLB lamp posts
    const headTransforms: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    const edgeOffset = this.roadWidth * 0.5 + 0.1;
    const poleHeight = 7.6;
    let sideFlip = 1;

    for (let i = 10; i < this.sampleCount - 6; i += 24) {
      const s = this.samples[i];
      const yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
      const basePos = s.position.clone().addScaledVector(s.right, sideFlip * edgeOffset);
      dummy.position.set(basePos.x, basePos.y + poleHeight, basePos.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.updateMatrix();
      headTransforms.push(dummy.matrix.clone());
      sideFlip *= -1;
    }

    if (headTransforms.length === 0) return;
    const headGeo = this.trackDisposable(new THREE.BoxGeometry(0.9, 0.22, 0.45));
    const headMat = this.trackDisposable(
      new THREE.MeshBasicMaterial({ color: this.config.theme.lampEmissiveColor })
    );
    const heads = this.trackDisposable(new THREE.InstancedMesh(headGeo, headMat, headTransforms.length));
    for (let i = 0; i < headTransforms.length; i++) heads.setMatrixAt(i, headTransforms[i]);
    heads.instanceMatrix.needsUpdate = true;
    this.group.add(heads);
  }

  private buildMonacoTunnel(): void {
    // Tunnel Louis II (samples 316..372): solid hillside wall, concrete roof, open sea-view colonnade & warm ceiling LEDs
    const startIdx = 316;
    const endIdx = 372;
    const tunnelHeight = 7.8;
    const wallX = this.drivableHalfWidth + 1.15;

    const concretePos: number[] = [];
    const concreteIdx: number[] = [];
    const pushQuad = (
      a: THREE.Vector3,
      b: THREE.Vector3,
      c: THREE.Vector3,
      d: THREE.Vector3
    ) => {
      const base = concretePos.length / 3;
      concretePos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
      concreteIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const pillarTransforms: THREE.Matrix4[] = [];
    const lightTransforms: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    for (let i = startIdx; i < endIdx; i++) {
      const s0 = this.samples[i % this.sampleCount];
      const s1 = this.samples[(i + 1) % this.sampleCount];
      const pt = (s: TrackSample, xOff: number, yOff: number) =>
        s.position.clone().addScaledVector(s.right, xOff).addScaledVector(s.up, yOff);

      // Solid inner hillside wall (right side of clockwise tunnel)
      pushQuad(
        pt(s0, wallX, 0),
        pt(s0, wallX, tunnelHeight),
        pt(s1, wallX, tunnelHeight),
        pt(s1, wallX, 0)
      );
      // Flat tunnel ceiling + exterior roof slab
      pushQuad(
        pt(s0, -wallX, tunnelHeight),
        pt(s0, wallX, tunnelHeight),
        pt(s1, wallX, tunnelHeight),
        pt(s1, -wallX, tunnelHeight)
      );
      pushQuad(
        pt(s0, -wallX, tunnelHeight + 1.1),
        pt(s1, -wallX, tunnelHeight + 1.1),
        pt(s1, wallX + 0.6, tunnelHeight + 1.1),
        pt(s0, wallX + 0.6, tunnelHeight + 1.1)
      );
      // Outer harbor fascia beam (top edge above colonnade openings)
      pushQuad(
        pt(s0, -wallX, tunnelHeight - 0.5),
        pt(s0, -wallX, tunnelHeight + 1.1),
        pt(s1, -wallX, tunnelHeight + 1.1),
        pt(s1, -wallX, tunnelHeight - 0.5)
      );

      if ((i - startIdx) % 3 === 0) {
        const yaw = Math.atan2(-s0.tangent.x, -s0.tangent.z);
        const pillarPos = pt(s0, -wallX + 0.25, tunnelHeight * 0.5);
        dummy.position.copy(pillarPos);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pillarTransforms.push(dummy.matrix.clone());

        const lightPos = pt(s0, 0, tunnelHeight - 0.12);
        dummy.position.copy(lightPos);
        dummy.rotation.set(0, yaw, 0);
        dummy.updateMatrix();
        lightTransforms.push(dummy.matrix.clone());
      }
    }

    const tunnelGeo = this.trackDisposable(new THREE.BufferGeometry());
    tunnelGeo.setAttribute('position', new THREE.Float32BufferAttribute(concretePos, 3));
    tunnelGeo.setIndex(concreteIdx);
    tunnelGeo.computeVertexNormals();
    const tunnelMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#6b7280',
        roughness: 0.88,
        metalness: 0.08,
        side: THREE.DoubleSide,
      })
    );
    this.group.add(new THREE.Mesh(tunnelGeo, tunnelMat));

    if (pillarTransforms.length > 0) {
      const pGeo = this.trackDisposable(new THREE.BoxGeometry(1.15, tunnelHeight, 1.35));
      const pMat = this.trackDisposable(
        new THREE.MeshStandardMaterial({ color: '#9ca3af', roughness: 0.82 })
      );
      const pillars = this.trackDisposable(new THREE.InstancedMesh(pGeo, pMat, pillarTransforms.length));
      for (let i = 0; i < pillarTransforms.length; i++) pillars.setMatrixAt(i, pillarTransforms[i]);
      pillars.instanceMatrix.needsUpdate = true;
      this.group.add(pillars);
    }

    if (lightTransforms.length > 0) {
      const lGeo = this.trackDisposable(new THREE.BoxGeometry(4.2, 0.18, 0.45));
      const lMat = this.trackDisposable(new THREE.MeshBasicMaterial({ color: '#fff7db' }));
      const lights = this.trackDisposable(new THREE.InstancedMesh(lGeo, lMat, lightTransforms.length));
      for (let i = 0; i < lightTransforms.length; i++) lights.setMatrixAt(i, lightTransforms[i]);
      lights.instanceMatrix.needsUpdate = true;
      this.group.add(lights);
    }
  }

  private buildMonacoLandmarks(): void {
    // 1. Monte Carlo Casino outside Casino Square hilltop
    const casino = new THREE.Group();
    casino.position.set(240, 14, -375);

    const creamMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#f3e7d3', roughness: 0.72, metalness: 0.05 })
    );
    const roofMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#115e59', roughness: 0.42, metalness: 0.45 })
    );
    const domeMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#2dd4bf', roughness: 0.38, metalness: 0.55 })
    );
    const darkArchMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.65 })
    );

    const mainHall = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(68, 22, 34)), creamMat);
    mainHall.position.y = 11;
    casino.add(mainHall);

    const pediment = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(30, 8, 36)), creamMat);
    pediment.position.set(0, 24, 2);
    casino.add(pediment);

    const mansard = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(70, 5, 36)), roofMat);
    mansard.position.y = 23;
    casino.add(mansard);

    // Twin iconic oxidized-copper green domes
    const domeGeo = this.trackDisposable(new THREE.SphereGeometry(8.5, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55));
    for (const dx of [-24, 24]) {
      const towerBase = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(16, 10, 16)), creamMat);
      towerBase.position.set(dx, 28, 6);
      casino.add(towerBase);

      const dome = new THREE.Mesh(domeGeo, domeMat);
      dome.position.set(dx, 32, 6);
      casino.add(dome);
    }

    // Classical front arches & columns
    for (let cx = -22; cx <= 22; cx += 11) {
      const arch = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(6.5, 10, 1.5)), darkArchMat);
      arch.position.set(cx, 5, 17.2);
      casino.add(arch);
    }
    this.group.add(casino);

    // 2. Port Hercule luxury superyachts moored along the South quay & offshore East of the tunnel
    const whiteMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.28, metalness: 0.15 })
    );
    const navyMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.35, metalness: 0.3 })
    );
    const glassMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.12, metalness: 0.8 })
    );

    const buildYacht = (x: number, z: number, yaw: number, scale: number) => {
      const y = new THREE.Group();
      y.position.set(x, 0.4, z);
      y.rotation.y = yaw;
      y.scale.setScalar(scale);

      const hull = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(4.6, 2.2, 18)), whiteMat);
      hull.position.y = 1.1;
      y.add(hull);

      const stripe = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(4.75, 0.55, 18.2)), navyMat);
      stripe.position.y = 0.5;
      y.add(stripe);

      const bow = new THREE.Mesh(this.trackDisposable(new THREE.ConeGeometry(2.3, 4.6, 4)), whiteMat);
      bow.rotation.x = -Math.PI / 2;
      bow.rotation.y = Math.PI / 4;
      bow.scale.set(1.0, 0.48, 1.0);
      bow.position.set(0, 1.1, -10.8);
      y.add(bow);

      const deck1 = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(3.8, 1.8, 11.2)), whiteMat);
      deck1.position.set(0, 3.0, 1.2);
      y.add(deck1);

      const win1 = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(3.92, 0.72, 9.6)), glassMat);
      win1.position.set(0, 3.1, 0.9);
      y.add(win1);

      const deck2 = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(3.0, 1.4, 6.4)), whiteMat);
      deck2.position.set(0, 4.5, 1.8);
      y.add(deck2);

      const mast = new THREE.Mesh(this.trackDisposable(new THREE.CylinderGeometry(0.12, 0.25, 3.8, 6)), whiteMat);
      mast.position.set(0, 6.8, 1.2);
      y.add(mast);

      this.group.add(y);
    };

    // South Port Hercule quay yachts
    const southCoords: Array<[number, number, number, number]> = [
      [-140, 326, 0.08, 1.15],
      [-92, 336, -0.05, 1.35],
      [-40, 330, 0.04, 1.05],
      [18, 342, 0.1, 1.45],
      [78, 332, -0.06, 1.2],
      [135, 344, 0.03, 1.3],
      [196, 334, -0.08, 1.1],
      [255, 348, 0.12, 1.5],
      [318, 338, 0.02, 1.25],
      [62, 392, Math.PI * 0.42, 1.4],
    ];
    for (const [x, z, yaw, sc] of southCoords) buildYacht(x, z, yaw, sc);

    // Offshore superyachts East of Tunnel Louis II
    const eastCoords: Array<[number, number, number, number]> = [
      [455, -20, Math.PI * 0.18, 1.3],
      [485, 65, -Math.PI * 0.12, 1.5],
      [460, 145, Math.PI * 0.06, 1.2],
      [530, 195, -Math.PI * 0.25, 1.45],
    ];
    for (const [x, z, yaw, sc] of eastCoords) buildYacht(x, z, yaw, sc);
  }

  private buildCityLandmark(anisotropy: number): void {
    const landmark = this.config.theme.landmarkType;
    if (landmark === 'kicc') {
      this.buildKICCLandmark(anisotropy);
    } else if (landmark === 'tokyo_tower') {
      this.buildTokyoTowerLandmark();
    } else if (landmark === 'monaco_harbor') {
      this.buildMonacoLandmarks();
    } else if (landmark === 'dubai_spire') {
      this.buildDubaiLandmarks();
    }
  }

  private buildKICCLandmark(anisotropy: number): void {
    const kicc = new THREE.Group();
    kicc.position.set(-125, 0, 110);

    const stoneMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#c8b298', roughness: 0.78, metalness: 0.08 })
    );
    const facadeMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        map: this.createBuildingTexture(anisotropy, true),
        roughness: 0.62,
        metalness: 0.25,
      })
    );
    const darkMetalMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#3b4252', roughness: 0.45, metalness: 0.65 })
    );

    const podium = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(58, 16, 52)), stoneMat);
    podium.position.y = 8;
    kicc.add(podium);

    const dome = new THREE.Mesh(this.trackDisposable(new THREE.ConeGeometry(18, 14, 18)), stoneMat);
    dome.position.set(22, 22, 16);
    kicc.add(dome);

    const shaft = new THREE.Mesh(
      this.trackDisposable(new THREE.CylinderGeometry(14.5, 16.0, 126, 20)),
      facadeMat
    );
    shaft.position.y = 75;
    kicc.add(shaft);

    const ribGeo = this.trackDisposable(new THREE.BoxGeometry(1.1, 124, 1.4));
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const rib = new THREE.Mesh(ribGeo, stoneMat);
      rib.position.set(Math.cos(a) * 15.1, 74, Math.sin(a) * 15.1);
      rib.rotation.y = -a;
      kicc.add(rib);
    }

    const crownLower = new THREE.Mesh(
      this.trackDisposable(new THREE.CylinderGeometry(28.5, 14.5, 11, 24)),
      stoneMat
    );
    crownLower.position.y = 142;
    kicc.add(crownLower);

    const crownBand = new THREE.Mesh(
      this.trackDisposable(new THREE.CylinderGeometry(29.0, 28.5, 5.2, 24)),
      darkMetalMat
    );
    crownBand.position.y = 149.8;
    kicc.add(crownBand);

    const helipad = new THREE.Mesh(
      this.trackDisposable(new THREE.CylinderGeometry(20, 21.5, 2.2, 24)),
      stoneMat
    );
    helipad.position.y = 153.2;
    kicc.add(helipad);

    const spire = new THREE.Mesh(
      this.trackDisposable(new THREE.CylinderGeometry(0.45, 0.9, 18, 8)),
      darkMetalMat
    );
    spire.position.y = 163;
    kicc.add(spire);

    const beacon = new THREE.Mesh(
      this.trackDisposable(new THREE.SphereGeometry(1.2, 10, 10)),
      this.trackDisposable(new THREE.MeshBasicMaterial({ color: '#ff3b30' }))
    );
    beacon.position.y = 172.5;
    kicc.add(beacon);

    this.group.add(kicc);
  }

  private buildTokyoTowerLandmark(): void {
    const tower = new THREE.Group();
    tower.position.set(-90, 0, -445);
    const frameMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#ef4444',
        emissive: '#e11d48',
        emissiveIntensity: 0.4,
        roughness: 0.45,
      })
    );
    const whiteMat = this.trackDisposable(
      new THREE.MeshBasicMaterial({ color: '#f8fafc' })
    );
    const body = new THREE.Mesh(this.trackDisposable(new THREE.ConeGeometry(28, 210, 4)), frameMat);
    body.position.y = 105;
    body.rotation.y = Math.PI / 4;
    tower.add(body);

    const deck = new THREE.Mesh(this.trackDisposable(new THREE.BoxGeometry(24, 8, 24)), whiteMat);
    deck.position.y = 95;
    tower.add(deck);

    const spire = new THREE.Mesh(this.trackDisposable(new THREE.CylinderGeometry(0.6, 1.4, 52, 8)), whiteMat);
    spire.position.y = 228;
    tower.add(spire);

    this.group.add(tower);
  }

  private buildDubaiLandmarks(): void {
    // 1. Burj Khalifa (155, 0, -450): iconic Y-shaped 3-wing spiraling setbacks rising to 448 m
    const burj = new THREE.Group();
    burj.position.set(155, 0, -450);

    const glassMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#dbeafe',
        metalness: 0.85,
        roughness: 0.16,
      })
    );
    const ledMat = this.trackDisposable(
      new THREE.MeshBasicMaterial({ color: '#fef3c7' })
    );
    const podiumMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#e5dac7', roughness: 0.62, metalness: 0.18 })
    );

    const podiumBase = new THREE.Mesh(
      this.trackDisposable(new THREE.CylinderGeometry(44, 50, 12, 12)),
      podiumMat
    );
    podiumBase.position.y = 6;
    burj.add(podiumBase);

    // Three staggered spiraling Y-wings at 0, 120, 240 degrees
    const wingHeights = [
      [88, 156, 224, 286, 315],
      [74, 136, 198, 256, 296],
      [60, 118, 174, 232, 274],
    ];
    const tierWidths = [15.5, 13.0, 10.5, 8.2, 6.2];
    const tierLengths = [36, 31, 25, 20, 15];

    for (let w = 0; w < 3; w++) {
      const angle = (w * Math.PI * 2) / 3;
      const wingGroup = new THREE.Group();
      wingGroup.rotation.y = angle;
      const heights = wingHeights[w];

      for (let t = 0; t < heights.length; t++) {
        const h = heights[t];
        const prevH = t === 0 ? 0 : heights[t - 1];
        const segH = h - prevH;
        const len = tierLengths[t];
        const wid = tierWidths[t];

        const seg = new THREE.Mesh(
          this.trackDisposable(new THREE.BoxGeometry(wid, segH, len)),
          glassMat
        );
        seg.position.set(0, prevH + segH * 0.5, len * 0.42);
        wingGroup.add(seg);

        // Rounded outer wing nose
        const nose = new THREE.Mesh(
          this.trackDisposable(new THREE.CylinderGeometry(wid * 0.48, wid * 0.5, segH, 10)),
          glassMat
        );
        nose.position.set(0, prevH + segH * 0.5, len * 0.92);
        wingGroup.add(nose);

        // Vertical warm-white LED accent rib running up outer wing edge
        const rib = new THREE.Mesh(
          this.trackDisposable(new THREE.BoxGeometry(0.55, segH, 0.55)),
          ledMat
        );
        rib.position.set(0, prevH + segH * 0.5, len * 0.92 + wid * 0.5);
        wingGroup.add(rib);
      }
      burj.add(wingGroup);
    }

    // Tapering central spire core up to 395 m
    const coreTiers = [
      { r1: 11.5, r2: 14.5, h: 110, y: 55 },
      { r1: 8.5, r2: 11.2, h: 115, y: 168 },
      { r1: 5.5, r2: 8.2, h: 98, y: 274 },
      { r1: 2.2, r2: 5.2, h: 72, y: 359 },
    ];
    for (const c of coreTiers) {
      const m = new THREE.Mesh(
        this.trackDisposable(new THREE.CylinderGeometry(c.r1, c.r2, c.h, 12)),
        glassMat
      );
      m.position.y = c.y;
      burj.add(m);
    }

    // Metallic needle spire reaching 445 m + red beacon at 448 m
    const needle = new THREE.Mesh(
      this.trackDisposable(new THREE.CylinderGeometry(0.28, 1.85, 50, 10)),
      this.trackDisposable(new THREE.MeshStandardMaterial({ color: '#f8fafc', metalness: 0.9, roughness: 0.12 }))
    );
    needle.position.y = 420;
    burj.add(needle);

    const burjBeacon = new THREE.Mesh(
      this.trackDisposable(new THREE.SphereGeometry(2.1, 10, 10)),
      this.trackDisposable(new THREE.MeshBasicMaterial({ color: '#ff3b30' }))
    );
    burjBeacon.position.y = 448;
    burj.add(burjBeacon);

    this.group.add(burj);

    // 2. Burj Al Arab (-560, 0, -210): offshore island, causeway, curved white dhow sail & helipad
    const baa = new THREE.Group();
    baa.position.set(-560, 0, -210);

    const islandMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#dfd1b8', roughness: 0.85 })
    );
    const island = new THREE.Mesh(
      this.trackDisposable(new THREE.CylinderGeometry(36, 42, 3.2, 16)),
      islandMat
    );
    island.position.y = 1.6;
    baa.add(island);

    // Causeway bridge connecting island eastward to Jumeirah Beach Promenade
    const bridgeMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#ece3d5', roughness: 0.72, metalness: 0.1 })
    );
    const causeway = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(118, 2.2, 9)),
      bridgeMat
    );
    causeway.position.set(58, 1.8, 0);
    baa.add(causeway);

    // Subtle warm gold bridge lights along both edges
    const bridgeLightGeo = this.trackDisposable(new THREE.SphereGeometry(0.42, 6, 6));
    const bridgeLightMat = this.trackDisposable(new THREE.MeshBasicMaterial({ color: '#fbbf24' }));
    for (let bx = 12; bx <= 108; bx += 16) {
      for (const side of [-1, 1]) {
        const lamp = new THREE.Mesh(bridgeLightGeo, bridgeLightMat);
        lamp.position.set(bx, 3.5, side * 4.2);
        baa.add(lamp);
      }
    }

    // White glowing dhow sail facade facing the coast (+X)
    const sailMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#f8fafc',
        emissive: '#38bdf8',
        emissiveIntensity: 0.18,
        roughness: 0.3,
        metalness: 0.18,
      })
    );
    const steelMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.78, roughness: 0.35 })
    );
    const goldTrimMat = this.trackDisposable(
      new THREE.MeshBasicMaterial({ color: '#fbbf24' })
    );

    const sailSlices = [
      { y: 18, h: 30, rx: 14, rz: 20, x: 2 },
      { y: 48, h: 32, rx: 20, rz: 23, x: 5 },
      { y: 78, h: 32, rx: 23, rz: 22, x: 6 },
      { y: 108, h: 30, rx: 21, rz: 18, x: 4 },
      { y: 136, h: 28, rx: 17, rz: 14, x: 1 },
      { y: 158, h: 20, rx: 11, rz: 9, x: -3 },
    ];
    for (const s of sailSlices) {
      const slice = new THREE.Mesh(
        this.trackDisposable(new THREE.CylinderGeometry(s.rx * 0.96, s.rx, s.h, 14)),
        sailMat
      );
      slice.scale.set(1.0, 1.0, s.rz / s.rx);
      slice.position.set(s.x, s.y, 0);
      baa.add(slice);
    }

    // Dark exoskeleton spine mast on ocean side (-X) + diagonal V-braces
    const spine = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(6.5, 178, 8.5)),
      steelMat
    );
    spine.position.set(-14, 91, 0);
    baa.add(spine);

    const braceGeo = this.trackDisposable(new THREE.BoxGeometry(3.0, 48, 2.2));
    for (const zSide of [-1, 1]) {
      for (const by of [44, 92, 134]) {
        const brace = new THREE.Mesh(braceGeo, steelMat);
        brace.position.set(2, by, zSide * 19.5);
        brace.rotation.z = by % 8 === 0 ? -0.58 : 0.58;
        baa.add(brace);
      }
    }

    // Skyview cantilevered bar restaurant near y = 136
    const skyview = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(10, 6.5, 36)),
      steelMat
    );
    skyview.position.set(6, 136, 0);
    baa.add(skyview);

    // Signature cantilevered circular helipad projecting toward coast (+X) at y = 148
    const helipadSupport = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(16, 2.4, 8)),
      steelMat
    );
    helipadSupport.position.set(18, 146.5, 0);
    baa.add(helipadSupport);

    const helipad = new THREE.Mesh(
      this.trackDisposable(new THREE.CylinderGeometry(6.8, 6.2, 1.4, 16)),
      this.trackDisposable(new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.45 }))
    );
    helipad.position.set(24, 148, 0);
    baa.add(helipad);

    const helipadRing = new THREE.Mesh(
      this.trackDisposable(new THREE.CylinderGeometry(5.8, 5.8, 0.2, 16)),
      goldTrimMat
    );
    helipadRing.position.set(24, 148.8, 0);
    baa.add(helipadRing);

    // Spire needle topping out at y = 212 with amber beacon
    const baaSpire = new THREE.Mesh(
      this.trackDisposable(new THREE.CylinderGeometry(0.35, 1.4, 48, 8)),
      steelMat
    );
    baaSpire.position.set(-14, 188, 0);
    baa.add(baaSpire);

    const baaBeacon = new THREE.Mesh(
      this.trackDisposable(new THREE.SphereGeometry(1.6, 10, 10)),
      goldTrimMat
    );
    baaBeacon.position.set(-14, 212, 0);
    baa.add(baaBeacon);

    this.group.add(baa);

    // 3. Dubai Frame (-40, 0, -900): giant gleaming gold frame ahead of Sheikh Zayed Road
    const frame = new THREE.Group();
    frame.position.set(-40, 0, -900);

    const goldMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#fbbf24',
        emissiveIntensity: 0.16,
        metalness: 0.82,
        roughness: 0.24,
      })
    );
    const frameGlassMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#0f172a',
        metalness: 0.88,
        roughness: 0.15,
      })
    );

    const frameBase = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(92, 14, 18)),
      goldMat
    );
    frameBase.position.y = 7;
    frame.add(frameBase);

    const towerGeo = this.trackDisposable(new THREE.BoxGeometry(15, 145, 15));
    for (const tx of [-38, 38]) {
      const t = new THREE.Mesh(towerGeo, goldMat);
      t.position.set(tx, 72.5, 0);
      frame.add(t);
    }

    const skyDeck = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(92, 16, 16)),
      goldMat
    );
    skyDeck.position.y = 137;
    frame.add(skyDeck);

    const skyDeckGlass = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(64, 7.5, 16.6)),
      frameGlassMat
    );
    skyDeckGlass.position.y = 137;
    frame.add(skyDeckGlass);

    this.group.add(frame);

    // 4. Instanced Palm Trees lining Sheikh Zayed Road, Jumeirah Beach & Dubai Marina
    this.buildDubaiPalmTrees();
  }

  private buildDubaiPalmTrees(): void {
    const rng = createRng(hashSeed('dubai_palms'));
    const trunkMats: THREE.Matrix4[] = [];
    const frondMats: THREE.Matrix4[] = [];
    const frondColors: THREE.Color[] = [];
    const dummy = new THREE.Object3D();
    const leafShades = ['#2d6a3e', '#3f7d42', '#357440', '#4a8c4a'];
    const targetMax = 148;
    const minClear = this.roadWidth * 0.5 + 3.6;

    const addPalm = (px: number, pz: number, baseY: number) => {
      if (trunkMats.length >= targetMax) return;
      if (px < -448) return;
      if (this.getMinTrackClearanceXZ(px, pz, 2) < minClear) return;

      const scale = 0.85 + rng() * 0.5;
      const trunkH = 7.4 * scale;
      const leanX = (rng() - 0.5) * 0.14;
      const leanZ = (rng() - 0.5) * 0.14;

      dummy.position.set(px, baseY + trunkH * 0.5, pz);
      dummy.rotation.set(leanX, rng() * Math.PI * 2, leanZ);
      dummy.scale.set(scale, trunkH, scale);
      dummy.updateMatrix();
      trunkMats.push(dummy.matrix.clone());

      const crownX = px + Math.sin(leanZ) * trunkH * 0.45;
      const crownZ = pz - Math.sin(leanX) * trunkH * 0.45;
      const crownY = baseY + trunkH;
      const baseYaw = rng() * Math.PI * 2;
      const shade = new THREE.Color(leafShades[Math.floor(rng() * leafShades.length)]);

      for (let f = 0; f < 6; f++) {
        const yaw = baseYaw + (f / 6) * Math.PI * 2;
        const frondLen = (3.1 + rng() * 0.5) * scale;
        dummy.position.set(
          crownX + Math.sin(yaw) * frondLen * 0.45,
          crownY - 0.25 * scale,
          crownZ + Math.cos(yaw) * frondLen * 0.45
        );
        dummy.rotation.set(0.38 + rng() * 0.12, yaw, 0);
        dummy.scale.set(scale, scale, frondLen / 3.4);
        dummy.updateMatrix();
        frondMats.push(dummy.matrix.clone());
        frondColors.push(shade);
      }
    };

    // Boulevard palms flanking both sides of the circuit
    for (let i = 6; i < this.sampleCount && trunkMats.length < 118; i += 10) {
      const s = this.samples[i];
      for (const side of [-1, 1]) {
        if (rng() > 0.78) continue;
        const dist = this.roadWidth * 0.5 + 4.4 + rng() * 2.8;
        const px = s.position.x + s.right.x * side * dist;
        const pz = s.position.z + s.right.z * side * dist;
        addPalm(px, pz, Math.max(0, s.position.y - 2.6));
      }
    }

    // Jumeirah Beach Promenade palm row at x = -441
    for (let z = -760; z <= 220 && trunkMats.length < targetMax; z += 34) {
      addPalm(-441 + (rng() - 0.5) * 2.5, z + (rng() - 0.5) * 6, 0.9);
    }

    if (trunkMats.length === 0) return;

    const trunkGeo = this.trackDisposable(new THREE.CylinderGeometry(0.22, 0.44, 1, 6));
    const trunkMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#7a5a3a', roughness: 0.92 })
    );
    const trunks = this.trackDisposable(new THREE.InstancedMesh(trunkGeo, trunkMat, trunkMats.length));
    for (let i = 0; i < trunkMats.length; i++) trunks.setMatrixAt(i, trunkMats[i]);
    trunks.instanceMatrix.needsUpdate = true;

    const frondGeo = this.trackDisposable(new THREE.BoxGeometry(0.65, 0.14, 3.4));
    const frondMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 })
    );
    const fronds = this.trackDisposable(new THREE.InstancedMesh(frondGeo, frondMat, frondMats.length));
    for (let i = 0; i < frondMats.length; i++) {
      fronds.setMatrixAt(i, frondMats[i]);
      fronds.setColorAt(i, frondColors[i]);
    }
    fronds.instanceMatrix.needsUpdate = true;
    if (fronds.instanceColor) fronds.instanceColor.needsUpdate = true;

    this.group.add(trunks, fronds);
  }

  private buildProceduralSkylineFallback(anisotropy: number): void {
    const rng = createRng(hashSeed(this.config.id + '_skyline_fb'));
    const theme = this.config.theme;
    const minClear = theme.buildingMinClearance;
    const placements: Array<{ x: number; z: number; w: number; h: number; d: number; yaw: number; color: THREE.Color }> = [];
    const palette =
      this.config.id === 'tokyo'
        ? ['#1e293b', '#334155', '#312e81', '#164e63']
        : this.config.id === 'monaco'
          ? ['#f1e7db', '#e2d6c5', '#d6c9b8', '#f8fafc']
          : ['#d6c7b2', '#aeb9c7', '#8f9db0', '#c9b49f'];

    for (let i = 0; i < 65; i++) {
      const x = -340 + rng() * 980;
      const z = -900 + rng() * 1240;
      if (theme.groundIsHarbor && x < -14) continue;
      if (this.getMinTrackClearanceXZ(x, z, 3) < minClear + 18) continue;

      const w = 18 + rng() * 24;
      const d = 18 + rng() * 24;
      const h = (26 + rng() * 72) * theme.buildingHeightScale;
      placements.push({
        x,
        z,
        w,
        h,
        d,
        yaw: (rng() - 0.5) * 0.25,
        color: new THREE.Color(palette[Math.floor(rng() * palette.length)]),
      });
    }

    if (placements.length === 0) return;

    const boxGeo = this.trackDisposable(new THREE.BoxGeometry(1, 1, 1));
    const mat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: this.createBuildingTexture(anisotropy, false),
        roughness: 0.65,
        metalness: 0.22,
        emissive: new THREE.Color(theme.buildingEmissive),
        emissiveIntensity: theme.buildingEmissiveIntensity * 0.5,
      })
    );

    const mesh = this.trackDisposable(new THREE.InstancedMesh(boxGeo, mat, placements.length));
    const dummy = new THREE.Object3D();
    for (let i = 0; i < placements.length; i++) {
      const b = placements[i];
      dummy.position.set(b.x, b.h * 0.5, b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.set(b.w, b.h, b.d);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, b.color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.group.add(mesh);
  }

  private buildAcaciaTrees(): void {
    const rng = createRng(8821);
    const trunkMats: THREE.Matrix4[] = [];
    const canopyMats: THREE.Matrix4[] = [];
    const canopyColors: THREE.Color[] = [];
    const dummy = new THREE.Object3D();
    const greens = ['#4b5e2e', '#586934', '#3f5126', '#616e3a'];

    for (let i = 0; i < this.sampleCount; i += 6) {
      const s = this.samples[i];
      if (s.position.y > 6.5) continue;
      for (const side of [-1, 1]) {
        if (rng() > 0.62) continue;
        const dist = 16 + rng() * 52;
        const tx = s.position.x + s.right.x * side * dist + (rng() - 0.5) * 10;
        const tz = s.position.z + s.right.z * side * dist + (rng() - 0.5) * 10;
        if (this.getMinTrackClearanceXZ(tx, tz, 3) < 14.5) continue;

        const scale = 0.78 + rng() * 0.65;
        const trunkH = 5.4 * scale;
        dummy.position.set(tx, trunkH * 0.5, tz);
        dummy.rotation.set((rng() - 0.5) * 0.14, rng() * Math.PI * 2, (rng() - 0.5) * 0.14);
        dummy.scale.set(scale, scale, scale);
        dummy.updateMatrix();
        trunkMats.push(dummy.matrix.clone());

        dummy.position.set(tx, trunkH + 0.55 * scale, tz);
        dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        dummy.scale.set(scale * (1.0 + rng() * 0.3), scale * 0.24, scale * (0.85 + rng() * 0.3));
        dummy.updateMatrix();
        canopyMats.push(dummy.matrix.clone());
        canopyColors.push(new THREE.Color(greens[Math.floor(rng() * greens.length)]));
      }
    }

    if (trunkMats.length === 0) return;

    const trunkGeo = this.trackDisposable(new THREE.CylinderGeometry(0.28, 0.55, 5.4, 6));
    const trunkMat = this.trackDisposable(new THREE.MeshStandardMaterial({ color: '#4a3525', roughness: 0.95 }));
    const trunks = this.trackDisposable(new THREE.InstancedMesh(trunkGeo, trunkMat, trunkMats.length));
    for (let i = 0; i < trunkMats.length; i++) trunks.setMatrixAt(i, trunkMats[i]);
    trunks.instanceMatrix.needsUpdate = true;

    const canopyGeo = this.trackDisposable(new THREE.DodecahedronGeometry(4.6, 1));
    const canopyMat = this.trackDisposable(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 }));
    const canopies = this.trackDisposable(new THREE.InstancedMesh(canopyGeo, canopyMat, canopyMats.length));
    for (let i = 0; i < canopyMats.length; i++) {
      canopies.setMatrixAt(i, canopyMats[i]);
      canopies.setColorAt(i, canopyColors[i]);
    }
    canopies.instanceMatrix.needsUpdate = true;
    if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;

    this.group.add(trunks, canopies);
  }

  private async mountInstancedBatches(
    container: THREE.Group,
    batches: Array<{
      modelPath: string;
      placements: PropPlacement[];
      options: InstancedPropOptions;
    }>
  ): Promise<boolean> {
    const jobs = batches
      .filter((b) => b.placements.length > 0)
      .map((b) =>
        createInstancedPropGroup(b.modelPath, b.placements, b.options).then((batch) => {
          if (!batch) return false;
          if (this.disposed) {
            batch.dispose();
            return false;
          }
          this.trackDisposable(batch);
          container.add(batch.group);
          return true;
        })
      );

    const results = await Promise.all(jobs);
    return results.some(Boolean);
  }

  private async populateGlbProps(): Promise<void> {
    const theme = this.config.theme;
    const isCityStreet = theme.roadStyle === 'city_street';
    const isNightOrDusk = this.config.id === 'tokyo' || this.config.id === 'dubai';
    const propContainer = new THREE.Group();
    this.group.add(propContainer);

    const standPlacements: PropPlacement[] = [];
    const lampPostPlacements: PropPlacement[] = [];
    const streetlightPlacements: PropPlacement[] = [];
    const barrierPlacements: PropPlacement[] = [];
    const conePlacements: PropPlacement[] = [];
    const trafficLightPlacements: PropPlacement[] = [];
    const stopSignPlacements: PropPlacement[] = [];

    const edge = isCityStreet ? this.drivableHalfWidth + 1.65 : this.roadWidth * 0.5 + 1.05;

    // 1. Low Poly Sports Stands flanking both sides of Start/Finish straightaway (skip on Tokyo city streets)
    if (!isCityStreet) {
      const standOffsets = [-0.015, 0.015, 0.04];
      for (const tOff of standOffsets) {
        const s = this.getSampleAtProgress(tOff);
        const yawBase = Math.atan2(-s.tangent.x, -s.tangent.z);
        for (const side of [-1, 1]) {
          const pos = s.position.clone().addScaledVector(s.right, side * (this.roadWidth * 0.5 + 9.5));
          pos.y = s.position.y - 0.1;
          standPlacements.push({
            position: pos,
            rotationY: yawBase + (side > 0 ? -Math.PI / 2 : Math.PI / 2),
            scale: 8.8,
          });
        }
      }
    }

    // Extra waterfront grandstands overlooking the Swimming Pool chicane in Monaco
    if (this.config.id === 'monaco') {
      for (const tOff of [0.77, 0.81]) {
        const s = this.getSampleAtProgress(tOff);
        const yawBase = Math.atan2(-s.tangent.x, -s.tangent.z);
        const pos = s.position.clone().addScaledVector(s.right, -(this.roadWidth * 0.5 + 9.5));
        pos.y = s.position.y - 0.1;
        standPlacements.push({
          position: pos,
          rotationY: yawBase + Math.PI / 2,
          scale: 8.8,
        });
      }
    }

    // 2. Streetlights & Lamp posts along outer edges
    let sideFlip = 1;
    let lightIndex = 0;
    for (let i = 10; i < this.sampleCount - 6; i += 24) {
      const s = this.samples[i];
      const yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
      const pos = s.position.clone().addScaledVector(s.right, sideFlip * edge);
      const useLampPost = lightIndex % 2 === 0;
      lightIndex++;
      const placement: PropPlacement = {
        position: pos,
        rotationY: yaw + (sideFlip > 0 ? -Math.PI / 2 : Math.PI / 2),
        scale: 7.8,
      };
      if (useLampPost) {
        lampPostPlacements.push(placement);
      } else {
        streetlightPlacements.push(placement);
      }
      sideFlip *= -1;
    }

    // 3. Street barriers & Cone clusters on the outside of sharp high-curvature bends
    let cornerCooldown = 0;
    for (let i = 0; i < this.sampleCount; i += 6) {
      if (cornerCooldown > 0) {
        cornerCooldown--;
        continue;
      }
      const s = this.samples[i];
      if (Math.abs(s.curvature) > 0.045) {
        cornerCooldown = 3;
        const outsideSide = s.curvature > 0 ? -1 : 1;
        const yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
        const barrierPos = s.position
          .clone()
          .addScaledVector(s.right, outsideSide * (this.drivableHalfWidth + 1.45));
        barrierPlacements.push({
          position: barrierPos,
          rotationY: yaw + Math.PI / 2,
          scale: 1.5,
        });
        const conePos = s.position
          .clone()
          .addScaledVector(s.right, outsideSide * (this.drivableHalfWidth + 0.95))
          .addScaledVector(s.tangent, 2.2);
        conePlacements.push({
          position: conePos,
          rotationY: yaw,
          scale: 0.95,
        });
      }
    }

    // 4. Three way traffic lights & Stop signs safely on sidewalks / outside guardrails
    if (isCityStreet) {
      const tlIndices = [24, 95, 175, 255, 335, 415, 495, 575];
      tlIndices.forEach((idx, n) => {
        const s = this.samples[idx % this.sampleCount];
        const yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
        const side = n % 2 === 0 ? 1 : -1;
        const pos = s.position.clone().addScaledVector(s.right, side * (this.drivableHalfWidth + 1.5));
        trafficLightPlacements.push({ position: pos, rotationY: yaw, scale: 6.2 });
      });
      const stopIndices = [60, 145, 235, 375, 455, 540];
      stopIndices.forEach((idx, n) => {
        const s = this.samples[idx % this.sampleCount];
        const yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
        const side = n % 2 === 0 ? -1 : 1;
        const pos = s.position.clone().addScaledVector(s.right, side * (this.drivableHalfWidth + 1.5));
        stopSignPlacements.push({ position: pos, rotationY: yaw, scale: 3.4 });
      });
    } else {
      const urbanIndices = [80, 220, 380, 540];
      urbanIndices.forEach((idx, n) => {
        const s = this.samples[idx % this.sampleCount];
        const yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
        const side = n % 2 === 0 ? 1 : -1;
        const pos = s.position.clone().addScaledVector(s.right, side * (this.roadWidth * 0.5 + 2.4));
        if (n % 2 === 0) {
          trafficLightPlacements.push({ position: pos, rotationY: yaw, scale: 6.2 });
        } else {
          stopSignPlacements.push({ position: pos, rotationY: yaw, scale: 3.4 });
        }
      });
    }

    const lightOptions: InstancedPropOptions = {
      castShadow: false,
      receiveShadow: true,
      emissiveColor: isNightOrDusk ? theme.lampEmissiveColor : undefined,
      emissiveIntensity: isNightOrDusk ? 0.45 : 0,
    };

    await this.mountInstancedBatches(propContainer, [
      {
        modelPath: PROP_MODELS.sportsStands,
        placements: standPlacements,
        options: { castShadow: false, receiveShadow: true },
      },
      { modelPath: PROP_MODELS.lampPost, placements: lampPostPlacements, options: lightOptions },
      { modelPath: PROP_MODELS.streetlight, placements: streetlightPlacements, options: lightOptions },
      {
        modelPath: PROP_MODELS.streetBarrier,
        placements: barrierPlacements,
        options: { castShadow: false, receiveShadow: true },
      },
      {
        modelPath: PROP_MODELS.cone,
        placements: conePlacements,
        options: { castShadow: false, receiveShadow: true },
      },
      {
        modelPath: PROP_MODELS.trafficLight,
        placements: trafficLightPlacements,
        options: { castShadow: false, receiveShadow: true },
      },
      {
        modelPath: PROP_MODELS.stopSign,
        placements: stopSignPlacements,
        options: { castShadow: false, receiveShadow: true },
      },
    ]);
  }

  private async populateGlbSkyline(): Promise<void> {
    const theme = this.config.theme;
    const isTokyo = this.config.id === 'tokyo';
    const rng = createRng(hashSeed(this.config.id + '_glb_skyline'));
    const skylineContainer = new THREE.Group();
    this.group.add(skylineContainer);

    const bldgPool = [
      BUILDING_MODELS.skyscraperJarlan,
      BUILDING_MODELS.skyscraperKenneyA,
      BUILDING_MODELS.skyscraperKenneyB,
      BUILDING_MODELS.skyscraperGoogle,
      BUILDING_MODELS.skyscraperBurunduk,
      BUILDING_MODELS.apartment,
      BUILDING_MODELS.buildingKay,
      BUILDING_MODELS.buildingGoogle,
      BUILDING_MODELS.roofGarden,
      BUILDING_MODELS.smallBuilding,
    ];

    // Pre-fetch exact XZ bounding radii per unit height so zero buildings ever clip the road
    const unitRadii = await Promise.all(bldgPool.map((p) => getPropFootprintRadius(p)));
    if (this.disposed) return;

    const pickHeight = (radiusPerUnitH: number): number => {
      const raw =
        radiusPerUnitH > 0.65
          ? 16 + rng() * 14
          : radiusPerUnitH > 0.45
            ? 26 + rng() * 26
            : 42 + rng() * 50;
      return raw * theme.buildingHeightScale;
    };

    const groupedBuildings = new Map<string, PropPlacement[]>();
    const placedCircles: Array<{ x: number; z: number; r: number }> = [];

    const addBuilding = (modelIdx: number, x: number, z: number, yaw: number, height: number, radius: number) => {
      const modelPath = bldgPool[modelIdx];
      let list = groupedBuildings.get(modelPath);
      if (!list) {
        list = [];
        groupedBuildings.set(modelPath, list);
      }
      list.push({
        position: new THREE.Vector3(x, 0, z),
        rotationY: yaw,
        scale: height,
      });
      placedCircles.push({ x, z, r: radius });
    };

    const canPlaceBuilding = (x: number, z: number, radius: number, roadMargin: number): boolean => {
      if (theme.groundIsHarbor && (x > 392 || z > 284)) return false;
      // Protect Monte Carlo Casino square
      if (this.config.id === 'monaco') {
        const cx = x - 240;
        const cz = z - -375;
        const casinoClear = radius + 54;
        if (cx * cx + cz * cz < casinoClear * casinoClear) return false;
      }
      // Protect KICC podium & plaza in Nairobi CBD
      if (this.config.id === 'nairobi') {
        const kx = x - -125;
        const kz = z - 110;
        const kiccClear = radius + 44;
        if (kx * kx + kz * kz < kiccClear * kiccClear) return false;
      }
      // Keep Dubai buildings east of the Jumeirah beach & clear of Burj Khalifa and Dubai Frame
      if (this.config.id === 'dubai') {
        if (x < -434) return false;
        const bx = x - 155;
        const bz = z - -450;
        const burjClear = radius + 64;
        if (bx * bx + bz * bz < burjClear * burjClear) return false;
        const fx = x - -40;
        const fz = z - -900;
        const frameClear = radius + 66;
        if (fx * fx + fz * fz < frameClear * frameClear) return false;
      }
      // Check EVERY sample (step=1) for exact road clearance
      if (this.getMinTrackClearanceXZ(x, z, 1) < this.roadWidth * 0.5 + radius + roadMargin) {
        return false;
      }
      for (let i = 0; i < placedCircles.length; i++) {
        const other = placedCircles[i];
        const minSep = (radius + other.r) * 0.78;
        const dx = x - other.x;
        const dz = z - other.z;
        if (dx * dx + dz * dz < minSep * minSep) return false;
      }
      return true;
    };

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const s of this.samples) {
      if (s.position.x < minX) minX = s.position.x;
      if (s.position.x > maxX) maxX = s.position.x;
      if (s.position.z < minZ) minZ = s.position.z;
      if (s.position.z > maxZ) maxZ = s.position.z;
    }

    if (isTokyo) {
      const maxBuildings = 240;
      let poolCursor = 0;

      // Pass 1: Dense street-frontage urban canyon lining both sides of the street
      for (let i = 0; i < this.sampleCount && placedCircles.length < maxBuildings; i += 9) {
        const s = this.samples[i];
        const streetYaw = Math.atan2(-s.tangent.x, -s.tangent.z);
        for (const side of [-1, 1]) {
          if (placedCircles.length >= maxBuildings) break;
          const modelIdx = poolCursor % bldgPool.length;
          poolCursor++;
          const height = pickHeight(unitRadii[modelIdx]);
          const radius = unitRadii[modelIdx] * height;
          const dist = this.roadWidth * 0.5 + radius + 6.0 + rng() * 5.0;
          const x = s.position.x + s.right.x * side * dist;
          const z = s.position.z + s.right.z * side * dist;
          if (!canPlaceBuilding(x, z, radius, 5.8)) continue;
          addBuilding(modelIdx, x, z, streetYaw + (rng() > 0.5 ? 0 : Math.PI), height, radius);
        }
      }

      // Pass 2: Dense city-block fill inside loop interior and across the entire surrounding district
      const gridStep = 34;
      for (let gx = minX - 240; gx <= maxX + 240 && placedCircles.length < maxBuildings; gx += gridStep) {
        for (let gz = minZ - 240; gz <= maxZ + 240 && placedCircles.length < maxBuildings; gz += gridStep) {
          const modelIdx = Math.floor(rng() * bldgPool.length);
          const height = pickHeight(unitRadii[modelIdx]);
          const radius = unitRadii[modelIdx] * height;
          const x = gx + (rng() - 0.5) * 14;
          const z = gz + (rng() - 0.5) * 14;
          if (!canPlaceBuilding(x, z, radius, 5.8)) continue;
          const yaw = Math.floor(rng() * 4) * (Math.PI / 2);
          addBuilding(modelIdx, x, z, yaw, height, radius);
        }
      }
    } else if (this.config.id === 'nairobi') {
      const maxBuildings = 170;
      let poolCursor = 0;

      // Pass 1: Dense Nairobi CBD & Upper Hill skyline cluster around KICC, University Way & Globe
      for (let gx = -360; gx <= 40 && placedCircles.length < maxBuildings; gx += 34) {
        for (let gz = -60; gz <= 320 && placedCircles.length < maxBuildings; gz += 34) {
          const modelIdx = Math.floor(rng() * bldgPool.length);
          const height = pickHeight(unitRadii[modelIdx]) * 1.15;
          const radius = unitRadii[modelIdx] * height;
          const x = gx + (rng() - 0.5) * 12;
          const z = gz + (rng() - 0.5) * 12;
          if (!canPlaceBuilding(x, z, radius, 7.0)) continue;
          const yaw = Math.floor(rng() * 4) * (Math.PI / 2);
          addBuilding(modelIdx, x, z, yaw, height, radius);
        }
      }

      // Pass 2: Corridor buildings along Expressway, Thika Superhighway, Cabanas & Eastern Bypass
      for (let i = 0; i < this.sampleCount && placedCircles.length < maxBuildings; i += 12) {
        const s = this.samples[i];
        const streetYaw = Math.atan2(-s.tangent.x, -s.tangent.z);
        for (const side of [-1, 1]) {
          if (placedCircles.length >= maxBuildings) break;
          const modelIdx = poolCursor % bldgPool.length;
          poolCursor++;
          const height = pickHeight(unitRadii[modelIdx]);
          const radius = unitRadii[modelIdx] * height;
          const dist = this.roadWidth * 0.5 + radius + 8.5 + rng() * 14;
          const x = s.position.x + s.right.x * side * dist;
          const z = s.position.z + s.right.z * side * dist;
          if (!canPlaceBuilding(x, z, radius, 7.5)) continue;
          addBuilding(modelIdx, x, z, streetYaw + (rng() > 0.5 ? 0 : Math.PI), height, radius);
        }
      }

      // Pass 3: Metro district fill across the loop interior and outskirts
      const gridStep = 48;
      for (let gx = minX - 200; gx <= maxX + 200 && placedCircles.length < maxBuildings; gx += gridStep) {
        for (let gz = minZ - 200; gz <= maxZ + 200 && placedCircles.length < maxBuildings; gz += gridStep) {
          const modelIdx = Math.floor(rng() * bldgPool.length);
          const height = pickHeight(unitRadii[modelIdx]);
          const radius = unitRadii[modelIdx] * height;
          const x = gx + (rng() - 0.5) * 18;
          const z = gz + (rng() - 0.5) * 18;
          if (!canPlaceBuilding(x, z, radius, 8.0)) continue;
          const yaw = (rng() - 0.5) * Math.PI * 0.5;
          addBuilding(modelIdx, x, z, yaw, height, radius);
        }
      }
    } else if (this.config.id === 'monaco') {
      const maxBuildings = 110;
      let poolCursor = 0;

      // Pass 1: Dense Riviera buildings hugging the hillside along Sainte Devote, Beau Rivage, Casino & Rascasse
      for (let i = 0; i < this.sampleCount && placedCircles.length < maxBuildings; i += 10) {
        const s = this.samples[i];
        const streetYaw = Math.atan2(-s.tangent.x, -s.tangent.z);
        for (const side of [-1, 1]) {
          if (placedCircles.length >= maxBuildings) break;
          const modelIdx = poolCursor % bldgPool.length;
          poolCursor++;
          const height = pickHeight(unitRadii[modelIdx]);
          const radius = unitRadii[modelIdx] * height;
          const dist = this.roadWidth * 0.5 + radius + 7.2 + rng() * 9;
          const x = s.position.x + s.right.x * side * dist;
          const z = s.position.z + s.right.z * side * dist;
          if (!canPlaceBuilding(x, z, radius, 6.5)) continue;
          addBuilding(modelIdx, x, z, streetYaw + (rng() > 0.5 ? 0 : Math.PI), height, radius);
        }
      }

      // Pass 2: Broader Monte Carlo hillside fill (staying strictly north/west of Port Hercule)
      const gridStep = 40;
      for (let gx = -380; gx <= 385 && placedCircles.length < maxBuildings; gx += gridStep) {
        for (let gz = -480; gz <= 275 && placedCircles.length < maxBuildings; gz += gridStep) {
          const modelIdx = Math.floor(rng() * bldgPool.length);
          const height = pickHeight(unitRadii[modelIdx]);
          const radius = unitRadii[modelIdx] * height;
          const x = gx + (rng() - 0.5) * 14;
          const z = gz + (rng() - 0.5) * 14;
          if (!canPlaceBuilding(x, z, radius, 6.5)) continue;
          const yaw = Math.floor(rng() * 4) * (Math.PI / 2);
          addBuilding(modelIdx, x, z, yaw, height, radius);
        }
      }
    } else if (this.config.id === 'dubai') {
      const maxBuildings = 180;
      const pickDubaiModel = (): number =>
        rng() < 0.75 ? Math.floor(rng() * 5) : 5 + Math.floor(rng() * (bldgPool.length - 5));

      // Pass 1: Dense super-tall skyscraper canyon along Sheikh Zayed Road and Dubai Marina
      for (let i = 0; i < this.sampleCount && placedCircles.length < maxBuildings; i += 10) {
        const s = this.samples[i];
        const streetYaw = Math.atan2(-s.tangent.x, -s.tangent.z);
        for (const side of [-1, 1]) {
          if (placedCircles.length >= maxBuildings) break;
          const modelIdx = pickDubaiModel();
          const height = pickHeight(unitRadii[modelIdx]);
          const radius = unitRadii[modelIdx] * height;
          const dist = this.roadWidth * 0.5 + radius + 9.0 + rng() * 14;
          const x = s.position.x + s.right.x * side * dist;
          const z = s.position.z + s.right.z * side * dist;
          if (!canPlaceBuilding(x, z, radius, 8.5)) continue;
          addBuilding(modelIdx, x, z, streetYaw + (rng() > 0.5 ? 0 : Math.PI), height, radius);
        }
      }

      // Pass 2: Dense Downtown Dubai cluster around Burj Khalifa
      for (let gx = 45; gx <= 360 && placedCircles.length < maxBuildings; gx += 38) {
        for (let gz = -680; gz <= -140 && placedCircles.length < maxBuildings; gz += 38) {
          const modelIdx = pickDubaiModel();
          const height = pickHeight(unitRadii[modelIdx]) * 1.18;
          const radius = unitRadii[modelIdx] * height;
          const x = gx + (rng() - 0.5) * 14;
          const z = gz + (rng() - 0.5) * 14;
          if (!canPlaceBuilding(x, z, radius, 8.5)) continue;
          const yaw = Math.floor(rng() * 4) * (Math.PI / 2);
          addBuilding(modelIdx, x, z, yaw, height, radius);
        }
      }

      // Pass 3: Broader Marina & urban skyline fill
      for (let gx = -420; gx <= 360 && placedCircles.length < maxBuildings; gx += 46) {
        for (let gz = -840; gz <= 420 && placedCircles.length < maxBuildings; gz += 46) {
          const modelIdx = pickDubaiModel();
          const height = pickHeight(unitRadii[modelIdx]);
          const radius = unitRadii[modelIdx] * height;
          const x = gx + (rng() - 0.5) * 16;
          const z = gz + (rng() - 0.5) * 16;
          if (!canPlaceBuilding(x, z, radius, 8.5)) continue;
          const yaw = Math.floor(rng() * 4) * (Math.PI / 2);
          addBuilding(modelIdx, x, z, yaw, height, radius);
        }
      }
    } else {
      const targetCount = 42;
      const spanX = maxX - minX + 440;
      const spanZ = maxZ - minZ + 440;
      let attempts = 0;

      while (placedCircles.length < targetCount && attempts < 450) {
        attempts++;
        const x = minX - 220 + rng() * spanX;
        const z = minZ - 220 + rng() * spanZ;
        const modelIdx = placedCircles.length % bldgPool.length;
        const height = pickHeight(unitRadii[modelIdx]);
        const radius = unitRadii[modelIdx] * height;
        if (!canPlaceBuilding(x, z, radius, 7.5)) continue;
        const yaw = (rng() - 0.5) * Math.PI * 0.5;
        addBuilding(modelIdx, x, z, yaw, height, radius);
      }
    }

    const buildingOptions: InstancedPropOptions = {
      castShadow: false,
      receiveShadow: true,
      tintColor: theme.buildingTint ? theme.buildingTint : undefined,
      tintStrength: theme.buildingTint ? 0.2 : 0,
      emissiveColor: theme.buildingEmissiveIntensity > 0 ? theme.buildingEmissive : undefined,
      emissiveIntensity: theme.buildingEmissiveIntensity,
    };

    const batches: Array<{
      modelPath: string;
      placements: PropPlacement[];
      options: InstancedPropOptions;
    }> = [];

    for (const [modelPath, placements] of groupedBuildings) {
      batches.push({ modelPath, placements, options: buildingOptions });
    }

    // Place construction cranes in Nairobi and Dubai skylines
    if (theme.includeCrane) {
      const cranePlacements: PropPlacement[] = [];
      const craneCoords: Array<[number, number]> =
        this.config.id === 'nairobi'
          ? [
              [-175, 290],
              [105, -245],
            ]
          : [
              [110, -230],
              [-195, -560],
            ];
      for (const [cx, cz] of craneCoords) {
        if (this.getMinTrackClearanceXZ(cx, cz, 3) < 28) continue;
        cranePlacements.push({
          position: new THREE.Vector3(cx, 0, cz),
          rotationY: rng() * Math.PI * 2,
          scale: 68,
        });
      }
      if (cranePlacements.length > 0) {
        batches.push({
          modelPath: BUILDING_MODELS.crane,
          placements: cranePlacements,
          options: { castShadow: false, receiveShadow: false },
        });
      }
    }

    const anyLoaded = await this.mountInstancedBatches(skylineContainer, batches);
    if (!this.disposed && !anyLoaded) {
      // Fallback to procedural skyline boxes only if GLB skyline failed to load
      this.buildProceduralSkylineFallback(this.anisotropy);
    }
  }

  private async populateGlbTrees(): Promise<void> {
    if (this.config.id === 'dubai') return;
    const theme = this.config.theme;
    const rng = createRng(hashSeed(this.config.id + '_glb_trees'));
    const treeContainer = new THREE.Group();
    this.group.add(treeContainer);

    const treePool = [
      TREE_MODELS.treeMarcSola,
      TREE_MODELS.treeQuaternius,
      TREE_MODELS.treeZskyA,
      TREE_MODELS.treeZskyB,
    ];

    const groupedTrees = new Map<string, PropPlacement[]>();
    const step = this.config.id === 'nairobi' ? 8 : this.config.id === 'monaco' ? 10 : 22;
    const density = this.config.id === 'nairobi' ? 0.68 : this.config.id === 'monaco' ? 0.56 : 0.28;
    let countPlaced = 0;
    const maxTrees =
      this.config.id === 'nairobi'
        ? 56
        : this.config.id === 'monaco'
          ? 40
          : this.config.id === 'tokyo'
            ? 18
            : 28;

    for (let i = 0; i < this.sampleCount && countPlaced < maxTrees; i += step) {
      const s = this.samples[i];
      if (this.config.id === 'nairobi' && s.position.y > 7.5) continue;

      for (const side of [-1, 1]) {
        if (countPlaced >= maxTrees) break;
        if (rng() > density) continue;

        const dist = 16 + rng() * 44;
        const tx = s.position.x + s.right.x * side * dist + (rng() - 0.5) * 9;
        const tz = s.position.z + s.right.z * side * dist + (rng() - 0.5) * 9;
        if (theme.groundIsHarbor && (tx > 392 || tz > 284)) continue;
        if (this.getMinTrackClearanceXZ(tx, tz, 3) < 15.0) continue;

        const modelPath = treePool[countPlaced % treePool.length];
        const targetHeight = 8.5 + rng() * 7.5;
        const yaw = rng() * Math.PI * 2;
        countPlaced++;

        let list = groupedTrees.get(modelPath);
        if (!list) {
          list = [];
          groupedTrees.set(modelPath, list);
        }
        list.push({
          position: new THREE.Vector3(tx, 0, tz),
          rotationY: yaw,
          scale: targetHeight,
        });
      }
    }

    const treeOptions: InstancedPropOptions = {
      castShadow: false,
      receiveShadow: true,
    };

    const batches = Array.from(groupedTrees.entries()).map(([modelPath, placements]) => ({
      modelPath,
      placements,
      options: treeOptions,
    }));

    const anyLoaded = await this.mountInstancedBatches(treeContainer, batches);
    if (!this.disposed && !anyLoaded && theme.includeAcacias) {
      // Fallback to procedural acacia trees only if GLB trees failed to load
      this.buildAcaciaTrees();
    }
  }
}
