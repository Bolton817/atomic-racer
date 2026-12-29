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
    const clampedSlot = Math.max(0, Math.min(3, Math.floor(slotIndex)));
    const distanceBehind = 8 + clampedSlot * 6;
    const lateralOffset = clampedSlot % 2 === 0 ? -2.8 : 2.8;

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

    const wearCenters = [110, 175, 228, 284, 338, 402];
    for (const cx of wearCenters) {
      const grad = ctx.createLinearGradient(cx - 22, 0, cx + 22, 0);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.5, this.config.id === 'tokyo' ? 'rgba(56,189,248,0.08)' : 'rgba(8,10,14,0.26)');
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
    const isTokyo = this.config.id === 'tokyo';

    for (let i = 0; i < 8; i++) {
      if (isTokyo) {
        ctx.fillStyle = i % 2 === 0 ? '#22d3ee' : '#e879f9';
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
      this.config.id === 'tokyo' ? 'rgba(56, 189, 248, 0.14)' : 'rgba(58, 54, 48, 0.18)';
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

    // Turquoise harbor water plane flanking the Monaco street circuit
    if (this.config.theme.groundIsHarbor) {
      const waterGeo = this.trackDisposable(new THREE.PlaneGeometry(1800, 2200));
      waterGeo.rotateX(-Math.PI / 2);
      const waterMat = this.trackDisposable(
        new THREE.MeshStandardMaterial({
          color: '#0891b2',
          roughness: 0.16,
          metalness: 0.55,
        })
      );
      const water = new THREE.Mesh(waterGeo, waterMat);
      water.position.set(-915, 0.35, -80);
      this.group.add(water);

      // Harbor quay promenade strip along waterfront edge
      const quayGeo = this.trackDisposable(new THREE.BoxGeometry(16, 1.4, 2200));
      const quayMat = this.trackDisposable(
        new THREE.MeshStandardMaterial({ color: '#e5dfd5', roughness: 0.85 })
      );
      const quay = new THREE.Mesh(quayGeo, quayMat);
      quay.position.set(-18, 0.7, -80);
      this.group.add(quay);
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
        roughness: 0.86,
        metalness: 0.1,
      })
    );
    const structMesh = new THREE.Mesh(structGeo, structMat);
    structMesh.receiveShadow = true;
    this.group.add(structMesh);

    // Glowing cyan/magenta neon barrier accent strips for Tokyo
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

    const threshold = this.config.id === 'monaco' ? 0.024 : 0.04;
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

  private buildCityLandmark(anisotropy: number): void {
    const landmark = this.config.theme.landmarkType;
    if (landmark === 'kicc') {
      this.buildKICCLandmark(anisotropy);
    } else if (landmark === 'tokyo_tower') {
      this.buildTokyoTowerLandmark();
    } else if (landmark === 'dubai_spire') {
      this.buildDubaiSpireLandmark();
    }
  }

  private buildKICCLandmark(anisotropy: number): void {
    const kicc = new THREE.Group();
    kicc.position.set(-125, 0, -490);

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
    tower.position.set(-140, 0, -480);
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

  private buildDubaiSpireLandmark(): void {
    const spire = new THREE.Group();
    spire.position.set(-160, 0, -560);
    const glassMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        metalness: 0.85,
        roughness: 0.18,
      })
    );
    const tiers = [
      { r1: 22, r2: 28, h: 70, y: 35 },
      { r1: 15, r2: 21, h: 85, y: 112 },
      { r1: 9, r2: 14, h: 90, y: 198 },
      { r1: 3.5, r2: 8, h: 85, y: 284 },
      { r1: 0.5, r2: 2.5, h: 55, y: 350 },
    ];
    for (const t of tiers) {
      const m = new THREE.Mesh(
        this.trackDisposable(new THREE.CylinderGeometry(t.r1, t.r2, t.h, 12)),
        glassMat
      );
      m.position.y = t.y;
      spire.add(m);
    }
    const beacon = new THREE.Mesh(
      this.trackDisposable(new THREE.SphereGeometry(1.8, 10, 10)),
      this.trackDisposable(new THREE.MeshBasicMaterial({ color: '#fbbf24' }))
    );
    beacon.position.y = 378;
    spire.add(beacon);
    this.group.add(spire);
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

    const edge = this.roadWidth * 0.5 + 1.05;

    // 1. Low Poly Sports Stands flanking both sides of Start/Finish straightaway facing the track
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

    // 4. Three way traffic lights & Stop signs safely outside guardrails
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

    const groupedBuildings = new Map<string, PropPlacement[]>();
    const targetCount = this.config.id === 'monaco' ? 28 : 42;
    let placed = 0;
    let attempts = 0;

    while (placed < targetCount && attempts < 220) {
      attempts++;
      const x = -290 + rng() * 880;
      const z = -820 + rng() * 1120;
      if (theme.groundIsHarbor && x < -10) continue;
      if (this.getMinTrackClearanceXZ(x, z, 3) < theme.buildingMinClearance) continue;

      const modelPath = bldgPool[placed % bldgPool.length];
      const baseHeight = 28 + rng() * 58;
      const targetHeight = baseHeight * theme.buildingHeightScale;
      const yaw = (rng() - 0.5) * Math.PI * 0.5;
      placed++;

      let list = groupedBuildings.get(modelPath);
      if (!list) {
        list = [];
        groupedBuildings.set(modelPath, list);
      }
      list.push({
        position: new THREE.Vector3(x, 0, z),
        rotationY: yaw,
        scale: targetHeight,
      });
    }

    const buildingOptions: InstancedPropOptions = {
      castShadow: false,
      receiveShadow: true,
      tintColor: theme.buildingTint,
      tintStrength: this.config.id === 'tokyo' ? 0.5 : 0.2,
      emissiveColor: theme.buildingEmissive,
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
      const craneCoords: Array<[number, number]> = [
        [-78, -320],
        [490, -240],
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
    const step = this.config.id === 'nairobi' ? 8 : this.config.id === 'monaco' ? 10 : 18;
    const density = this.config.id === 'nairobi' ? 0.68 : this.config.id === 'monaco' ? 0.56 : 0.34;
    let countPlaced = 0;
    const maxTrees = this.config.id === 'nairobi' ? 56 : this.config.id === 'monaco' ? 40 : 28;

    for (let i = 0; i < this.sampleCount && countPlaced < maxTrees; i += step) {
      const s = this.samples[i];
      if (this.config.id === 'nairobi' && s.position.y > 7.5) continue;

      for (const side of [-1, 1]) {
        if (countPlaced >= maxTrees) break;
        if (rng() > density) continue;

        const dist = 16 + rng() * 44;
        const tx = s.position.x + s.right.x * side * dist + (rng() - 0.5) * 9;
        const tz = s.position.z + s.right.z * side * dist + (rng() - 0.5) * 9;
        if (theme.groundIsHarbor && tx < -10) continue;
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
      tintColor: this.config.id === 'tokyo' ? '#1e293b' : undefined,
      tintStrength: this.config.id === 'tokyo' ? 0.45 : 0,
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
