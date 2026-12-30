import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type {
  CarDefinition,
  PaintSwatch,
  ProceduralWheelSpec,
  UnderglowSwatch,
  VehicleVisualState,
} from '../types/game';
import { CarModel } from './CarModel';

const TARGET_LENGTH_UNITS = 4.4;
const WHEEL_NAME_RE = /wheel|tire|rim/i;
const SPARE_NAME_RE = /spare/i;
const PAINT_EXCLUDE_RE =
  /wheel|tire|rim|glass|window|windshield|light|lamp|exhaust|chrome|interior|plate|grille/i;

export const PAINT_SWATCHES: readonly PaintSwatch[] = [
  { id: 'stock', name: 'Stock', hex: 'stock', swatchColor: 'linear-gradient(135deg, #94a3b8 0%, #334155 50%, #e2e8f0 100%)' },
  { id: 'atomic_red', name: 'Atomic Red', hex: '#dc2626', swatchColor: '#dc2626' },
  { id: 'nairobi_gold', name: 'Nairobi Gold', hex: '#eab308', swatchColor: '#eab308' },
  { id: 'midnight_blue', name: 'Midnight Blue', hex: '#1d4ed8', swatchColor: '#1d4ed8' },
  { id: 'stealth_matte', name: 'Stealth Matte', hex: '#1f2937', swatchColor: '#1f2937', isMatte: true },
  { id: 'emerald', name: 'Emerald', hex: '#059669', swatchColor: '#059669' },
  { id: 'pearl_white', name: 'Pearl White', hex: '#f1f5f9', swatchColor: '#f1f5f9' },
  { id: 'sunset_orange', name: 'Sunset Orange', hex: '#f97316', swatchColor: '#f97316' },
];

export const UNDERGLOW_SWATCHES: readonly UnderglowSwatch[] = [
  { id: 'none', name: 'None', hex: 'none', price: 0 },
  { id: 'cyan', name: 'Atomic Cyan', hex: '#22d3ee', price: 750 },
  { id: 'magenta', name: 'Neon Magenta', hex: '#e879f9', price: 750 },
  { id: 'gold', name: 'Nairobi Gold', hex: '#f59e0b', price: 750 },
  { id: 'acid_green', name: 'Acid Green', hex: '#84cc16', price: 750 },
  { id: 'crimson', name: 'Crimson Red', hex: '#ef4444', price: 750 },
  { id: 'ultraviolet', name: 'Ultraviolet', hex: '#8b5cf6', price: 750 },
];

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

const MAX_CACHED_CARS = 14;

interface CarCacheEntry {
  url: string;
  promise: Promise<THREE.Group>;
  scene: THREE.Group | null;
  refCount: number;
  lastUsed: number;
  evicted: boolean;
}

const loader = new GLTFLoader();
const sceneCache = new Map<string, CarCacheEntry>();
let lruClock = 0;
let sharedUnderglowTexture: THREE.CanvasTexture | null = null;

function disposeGlbResources(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.geometry) geometries.add(obj.geometry);
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const mat of mats) {
      materials.add(mat);
      for (const value of Object.values(mat)) {
        if (value instanceof THREE.Texture) {
          textures.add(value);
        }
      }
    }
  });

  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
  for (const geo of geometries) geo.dispose();
}

function evictUnusedCars(): void {
  while (sceneCache.size > MAX_CACHED_CARS) {
    let victim: CarCacheEntry | null = null;
    for (const entry of sceneCache.values()) {
      if (entry.refCount > 0) continue;
      if (!victim || entry.lastUsed < victim.lastUsed) {
        victim = entry;
      }
    }
    if (!victim) break;

    sceneCache.delete(victim.url);
    victim.evicted = true;
    if (victim.scene) {
      disposeGlbResources(victim.scene);
      victim.scene = null;
    }
  }
}

function acquireResolvedCarScene(modelPath: string): THREE.Group | null {
  const encodedUrl = encodeURI(modelPath);
  const entry = sceneCache.get(encodedUrl);
  if (!entry || !entry.scene || entry.evicted) return null;
  entry.refCount++;
  entry.lastUsed = ++lruClock;
  return entry.scene;
}

function acquireCarSceneAsync(modelPath: string): Promise<THREE.Group> {
  const encodedUrl = encodeURI(modelPath);
  const existing = sceneCache.get(encodedUrl);
  if (existing && !existing.evicted) {
    existing.refCount++;
    existing.lastUsed = ++lruClock;
    return existing.promise;
  }

  let entry!: CarCacheEntry;
  const promise = new Promise<THREE.Group>((resolve, reject) => {
    loader.load(
      encodedUrl,
      (gltf) => {
        if (entry.evicted) {
          disposeGlbResources(gltf.scene);
          resolve(gltf.scene);
          return;
        }
        entry.scene = gltf.scene;
        entry.lastUsed = ++lruClock;
        evictUnusedCars();
        resolve(gltf.scene);
      },
      undefined,
      (err) => {
        entry.refCount = Math.max(0, entry.refCount - 1);
        if (sceneCache.get(encodedUrl) === entry) {
          sceneCache.delete(encodedUrl);
        }
        entry.evicted = true;
        reject(err);
      }
    );
  });

  entry = {
    url: encodedUrl,
    promise,
    scene: null,
    refCount: 1,
    lastUsed: ++lruClock,
    evicted: false,
  };
  sceneCache.set(encodedUrl, entry);
  evictUnusedCars();
  return promise;
}

function releaseCarScene(modelPath: string): void {
  const encodedUrl = encodeURI(modelPath);
  const entry = sceneCache.get(encodedUrl);
  if (!entry) return;
  entry.refCount = Math.max(0, entry.refCount - 1);
  entry.lastUsed = ++lruClock;
  evictUnusedCars();
}

export function getCarCacheSize(): number {
  return sceneCache.size;
}

export function clearCarCache(): void {
  for (const entry of sceneCache.values()) {
    entry.evicted = true;
    if (entry.scene) {
      disposeGlbResources(entry.scene);
      entry.scene = null;
    }
  }
  sceneCache.clear();
  if (sharedUnderglowTexture) {
    sharedUnderglowTexture.dispose();
    sharedUnderglowTexture = null;
  }
}

function getUnderglowTexture(): THREE.CanvasTexture {
  if (sharedUnderglowTexture) return sharedUnderglowTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 16, 128, 128, 126);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.52)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  sharedUnderglowTexture = new THREE.CanvasTexture(canvas);
  return sharedUnderglowTexture;
}

function hasExcludedAncestor(obj: THREE.Object3D, stopAt: THREE.Object3D): boolean {
  let curr: THREE.Object3D | null = obj;
  while (curr && curr !== stopAt) {
    if (curr.name && PAINT_EXCLUDE_RE.test(curr.name)) return true;
    curr = curr.parent;
  }
  return false;
}

function shouldSkipMaterialForPaint(material: THREE.Material): boolean {
  if (material.name && PAINT_EXCLUDE_RE.test(material.name)) return true;
  if (material.transparent && material.opacity < 0.92) return true;

  if ('emissive' in material && material.emissive instanceof THREE.Color) {
    const emissiveStrength =
      'emissiveIntensity' in material && typeof material.emissiveIntensity === 'number'
        ? material.emissiveIntensity
        : 1;
    const eLum =
      (material.emissive.r * 0.2126 +
        material.emissive.g * 0.7152 +
        material.emissive.b * 0.0722) *
      emissiveStrength;
    if (eLum > 0.25) return true;
  }

  const hasMap = 'map' in material && Boolean(material.map);
  if (!hasMap && 'color' in material && material.color instanceof THREE.Color) {
    const lum =
      material.color.r * 0.2126 + material.color.g * 0.7152 + material.color.b * 0.0722;
    if (lum < 0.045) return true;
  }

  return false;
}

function disposePaintClones(mesh: THREE.Mesh): void {
  const previous = mesh.userData.__paintClonedMaterials as THREE.Material[] | undefined;
  if (!previous) return;
  for (const m of previous) m.dispose();
  delete mesh.userData.__paintClonedMaterials;
}

export function applyCarPaint(root: THREE.Object3D, hexColor: string): void {
  const normalized = (hexColor || 'stock').trim().toLowerCase();
  const isStock = normalized === 'stock' || normalized === '';
  const swatch = PAINT_SWATCHES.find((s) => s.hex.toLowerCase() === normalized);
  const isMatte = swatch?.isMatte ?? normalized === '#1f2937';
  const paintColor = isStock ? null : new THREE.Color(normalized);

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;

    if (!obj.userData.__originalMaterial) {
      obj.userData.__originalMaterial = obj.material;
    }

    const originalMat = obj.userData.__originalMaterial as THREE.Material | THREE.Material[];
    disposePaintClones(obj);

    if (isStock || !paintColor) {
      obj.material = originalMat;
      return;
    }

    if (hasExcludedAncestor(obj, root)) {
      obj.material = originalMat;
      return;
    }

    const clonedList: THREE.Material[] = [];
    const paintOne = (mat: THREE.Material): THREE.Material => {
      if (shouldSkipMaterialForPaint(mat)) return mat;
      const cloned = mat.clone();
      clonedList.push(cloned);

      if ('color' in cloned && cloned.color instanceof THREE.Color) {
        cloned.color.copy(paintColor);
      }
      if (cloned instanceof THREE.MeshStandardMaterial || cloned instanceof THREE.MeshPhysicalMaterial) {
        cloned.metalness = isMatte ? 0.2 : 0.56;
        cloned.roughness = isMatte ? 0.78 : 0.24;
      }
      return cloned;
    };

    obj.material = Array.isArray(originalMat) ? originalMat.map(paintOne) : paintOne(originalMat);
    if (clonedList.length > 0) {
      obj.userData.__paintClonedMaterials = clonedList;
    }
  });
}

function computePreciseBox3(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const pos = obj.geometry.attributes?.position;
    if (!pos) return;
    const mat = obj.matrixWorld;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mat);
      box.expandByPoint(v);
    }
  });

  return box;
}

function stripPlatformMeshes(root: THREE.Object3D, maxYThreshold: number): void {
  root.updateMatrixWorld(true);
  const meshBox = new THREE.Box3();
  const toRemove: THREE.Object3D[] = [];

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    meshBox.setFromObject(obj);
    if (!meshBox.isEmpty() && meshBox.max.y < maxYThreshold) {
      toRemove.push(obj);
    }
  });

  for (const mesh of toRemove) {
    mesh.parent?.remove(mesh);
  }
}

export async function createGhostCarRig(carDef: CarDefinition): Promise<THREE.Group | null> {
  let acquired = false;
  try {
    let cachedScene = acquireResolvedCarScene(carDef.modelPath);
    if (cachedScene) {
      acquired = true;
    } else {
      acquired = true;
      cachedScene = await acquireCarSceneAsync(carDef.modelPath);
    }
    const cloned = cachedScene.clone(true);
    if (carDef.stripMeshesMaxYBelow !== undefined) {
      stripPlatformMeshes(cloned, carDef.stripMeshesMaxYBelow);
    }

    const root = new THREE.Group();
    const orientGroup = new THREE.Group();
    orientGroup.add(cloned);
    orientGroup.rotation.y = carDef.rotationOffsetY ?? 0;
    orientGroup.updateMatrixWorld(true);

    const rawBox = computePreciseBox3(orientGroup);
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const scale = TARGET_LENGTH_UNITS / Math.max(rawSize.x, rawSize.z, 0.001);
    orientGroup.scale.setScalar(scale);
    orientGroup.updateMatrixWorld(true);

    const scaledBox = computePreciseBox3(orientGroup);
    const center = scaledBox.getCenter(new THREE.Vector3());
    orientGroup.position.x -= center.x;
    orientGroup.position.z -= center.z;
    orientGroup.position.y -= scaledBox.min.y;

    const ghostMat = new THREE.MeshBasicMaterial({
      color: '#22d3ee',
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      wireframe: true,
    });

    cloned.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.material = ghostMat;
        obj.castShadow = false;
        obj.receiveShadow = false;
      }
    });

    root.add(orientGroup);
    root.userData.__ghostMaterial = ghostMat;
    root.userData.__ghostModelPath = carDef.modelPath;
    return root;
  } catch (err) {
    if (acquired) {
      releaseCarScene(carDef.modelPath);
    }
    console.warn(`[CarLoader] Failed to create ghost rig for "${carDef.name}":`, err);
    return null;
  }
}

export function disposeGhostCarRig(rig: THREE.Group): void {
  const mat = rig.userData?.__ghostMaterial as THREE.Material | undefined;
  if (mat) {
    mat.dispose();
    delete rig.userData.__ghostMaterial;
  }
  const modelPath = rig.userData?.__ghostModelPath as string | undefined;
  if (modelPath) {
    releaseCarScene(modelPath);
    delete rig.userData.__ghostModelPath;
  }
}

export interface CarVisualOptions {
  tintHex?: string;
  paintHex?: string;
  underglowHex?: string;
  enableUnderglowLight?: boolean;
}

export class CarVisual {
  public readonly root = new THREE.Group();
  public readonly ready: Promise<void>;
  private readonly chassisGroup = new THREE.Group();
  private readonly sparkGroup = new THREE.Group();

  private fallbackCar: CarModel | null = null;
  private glbRoot: THREE.Object3D | null = null;
  private acquiredModelPath: string | null = null;
  private glbLoaded = false;
  private disposed = false;
  private currentPaintHex = 'stock';
  private currentUnderglowHex = 'none';
  private readonly enableUnderglowLight: boolean;
  private underglowLightAllowed = true;

  private underglowMesh: THREE.Mesh | null = null;
  private underglowMat: THREE.MeshBasicMaterial | null = null;
  private underglowLight: THREE.PointLight | null = null;

  private readonly frontWheelSteerPivots: THREE.Group[] = [];
  private readonly wheelSpinPivots: THREE.Group[] = [];
  private readonly nitroFlames: THREE.Group[] = [];
  private readonly sparkPool: SparkParticle[] = [];
  private readonly extraDisposables: Array<{ dispose: () => void }> = [];
  private readonly clonedMaterials: THREE.Material[] = [];

  private wheelSpinAngle = 0;
  private currentRoll = 0;
  private currentPitch = 0;
  private flameClock = 0;
  private sparkSpawnTimer = 0;

  constructor(carDef: CarDefinition, options: CarVisualOptions = {}) {
    this.currentPaintHex = options.paintHex || 'stock';
    this.currentUnderglowHex = options.underglowHex || 'none';
    this.enableUnderglowLight = Boolean(options.enableUnderglowLight);

    this.root.add(this.chassisGroup);
    this.root.add(this.sparkGroup);

    this.initUnderglow(2.2, 4.4);
    this.initSparkPool();

    const cachedScene = acquireResolvedCarScene(carDef.modelPath);
    if (cachedScene) {
      this.acquiredModelPath = carDef.modelPath;
      this.mountGlbScene(cachedScene, carDef, options.tintHex);
      this.ready = Promise.resolve();
    } else {
      // Do NOT flash the red procedural CarModel while GLB is loading; only fall back on load failure
      this.ready = this.attachGlb(carDef, options.tintHex);
    }
  }

  public isReady(): boolean {
    return this.glbLoaded || this.fallbackCar !== null;
  }

  public getChassisPitch(): number {
    return this.currentPitch;
  }

  public getChassisRoll(): number {
    return this.currentRoll;
  }

  public setPaint(hexColor: string): void {
    this.currentPaintHex = hexColor || 'stock';
    if (this.glbRoot) {
      applyCarPaint(this.glbRoot, this.currentPaintHex);
    }
  }

  public setUnderglow(hexColor: string): void {
    this.currentUnderglowHex = (hexColor || 'none').trim().toLowerCase();
    const active = this.currentUnderglowHex !== 'none' && this.currentUnderglowHex !== '';

    if (this.underglowMesh && this.underglowMat) {
      this.underglowMesh.visible = active;
      if (active) {
        this.underglowMat.color.set(this.currentUnderglowHex);
      }
    }
    if (this.underglowLight) {
      this.underglowLight.visible = active && this.underglowLightAllowed;
      if (active) {
        this.underglowLight.color.set(this.currentUnderglowHex);
      }
    }
  }

  public setUnderglowLightEnabled(enabled: boolean): void {
    this.underglowLightAllowed = enabled;
    if (this.underglowLight) {
      const active = this.currentUnderglowHex !== 'none' && this.currentUnderglowHex !== '';
      this.underglowLight.visible = active && this.underglowLightAllowed;
    }
  }

  private initUnderglow(width: number, length: number): void {
    const geo = new THREE.PlaneGeometry(width * 1.48, length * 1.24);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: getUnderglowTexture(),
      color: '#22d3ee',
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0.05;
    mesh.visible = false;
    this.root.add(mesh);

    this.underglowMesh = mesh;
    this.underglowMat = mat;
    this.extraDisposables.push(geo, mat);

    if (this.enableUnderglowLight) {
      const light = new THREE.PointLight('#22d3ee', 2.4, 6.8, 2);
      light.position.set(0, 0.32, 0);
      light.visible = false;
      this.root.add(light);
      this.underglowLight = light;
    }

    this.setUnderglow(this.currentUnderglowHex);
  }

  private mountGlbScene(
    cachedScene: THREE.Group,
    carDef: CarDefinition,
    tintHex?: string
  ): void {
    const cloned = cachedScene.clone(true);
    if (carDef.stripMeshesMaxYBelow !== undefined) {
      stripPlatformMeshes(cloned, carDef.stripMeshesMaxYBelow);
    }

    const orientGroup = new THREE.Group();
    orientGroup.add(cloned);
    orientGroup.rotation.y = carDef.rotationOffsetY ?? 0;
    orientGroup.updateMatrixWorld(true);

    const rawBox = computePreciseBox3(orientGroup);
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const uniformScale = TARGET_LENGTH_UNITS / Math.max(rawSize.x, rawSize.z, 0.001);
    orientGroup.scale.setScalar(uniformScale);
    orientGroup.updateMatrixWorld(true);

    const scaledBox = computePreciseBox3(orientGroup);
    const center = scaledBox.getCenter(new THREE.Vector3());
    orientGroup.position.x -= center.x;
    orientGroup.position.z -= center.z;
    orientGroup.position.y -= scaledBox.min.y;
    if (carDef.proceduralWheels) {
      orientGroup.position.y += carDef.proceduralWheels.bodyLiftY;
    }
    orientGroup.updateMatrixWorld(true);

    const tintColor = tintHex ? new THREE.Color(tintHex) : null;
    cloned.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        if (tintColor) {
          if (Array.isArray(obj.material)) {
            obj.material = obj.material.map((m) => this.cloneAndTintMaterial(m, tintColor));
          } else if (obj.material) {
            obj.material = this.cloneAndTintMaterial(obj.material, tintColor);
          }
        }
        obj.userData.__originalMaterial = obj.material;
      }
    });

    this.chassisGroup.add(orientGroup);
    this.chassisGroup.updateMatrixWorld(true);
    this.glbRoot = cloned;

    if (carDef.proceduralWheels) {
      this.attachProceduralWheels(carDef.proceduralWheels);
      this.chassisGroup.updateMatrixWorld(true);
    }

    const finalBox = new THREE.Box3().setFromObject(this.chassisGroup);
    const finalSize = finalBox.getSize(new THREE.Vector3());

    // Match underglow plane tightly to loaded GLB footprint
    if (this.underglowMesh) {
      this.underglowMesh.scale.set(
        Math.max(0.75, (finalSize.x * 1.48) / (2.2 * 1.48)),
        1,
        Math.max(0.75, (finalSize.z * 1.24) / (4.4 * 1.24))
      );
    }

    if (!carDef.proceduralWheels) {
      this.setupWheels(cloned, finalSize, carDef.wheelMeshNames);
    }

    if (this.currentPaintHex && this.currentPaintHex !== 'stock') {
      applyCarPaint(cloned, this.currentPaintHex);
    }

    this.attachContactShadow(finalSize.x, finalSize.z);
    this.attachNitroFlames(finalBox, finalSize);

    if (this.fallbackCar) {
      this.root.remove(this.fallbackCar.root);
      this.fallbackCar.dispose();
      this.fallbackCar = null;
    }

    this.glbLoaded = true;
  }

  private async attachGlb(carDef: CarDefinition, tintHex?: string): Promise<void> {
    this.acquiredModelPath = carDef.modelPath;
    try {
      const cachedScene = await acquireCarSceneAsync(carDef.modelPath);
      if (this.disposed) return;
      this.mountGlbScene(cachedScene, carDef, tintHex);
    } catch (err) {
      this.acquiredModelPath = null;
      if (!this.disposed) {
        if (!this.fallbackCar) {
          this.fallbackCar = new CarModel();
          this.root.add(this.fallbackCar.root);
        }
        console.warn(
          `[CarLoader] Failed to load GLB "${carDef.name}" (${carDef.modelPath}), using procedural fallback.`,
          err
        );
      }
    }
  }

  private cloneAndTintMaterial(material: THREE.Material, tint: THREE.Color): THREE.Material {
    const cloned = material.clone();
    this.clonedMaterials.push(cloned);
    if ('color' in cloned && cloned.color instanceof THREE.Color) {
      cloned.color.lerp(tint, 0.35);
    }
    return cloned;
  }

  private attachProceduralWheels(spec: ProceduralWheelSpec): void {
    const tireMat = new THREE.MeshStandardMaterial({
      color: '#111318',
      roughness: 0.9,
      metalness: 0.08,
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.28,
      metalness: 0.85,
    });
    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: '#334155',
      roughness: 0.4,
      metalness: 0.72,
    });
    const caliperMat = new THREE.MeshStandardMaterial({
      color: '#ef4444',
      roughness: 0.35,
      metalness: 0.5,
    });
    this.extraDisposables.push(tireMat, rimMat, darkMetalMat, caliperMat);

    const buildWheel = (
      x: number,
      z: number,
      radius: number,
      width: number,
      isFront: boolean
    ) => {
      const steerPivot = new THREE.Group();
      steerPivot.name = `procedural_wheel_steer_${isFront ? 'f' : 'r'}_${x < 0 ? 'l' : 'r'}`;
      steerPivot.position.set(x, radius, z);
      this.chassisGroup.add(steerPivot);

      const spinPivot = new THREE.Group();
      spinPivot.name = `procedural_wheel_spin_${isFront ? 'f' : 'r'}_${x < 0 ? 'l' : 'r'}`;
      steerPivot.add(spinPivot);

      // Tire cylinder oriented along X axis
      const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 24);
      tireGeo.rotateZ(Math.PI / 2);
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.name = 'procedural_wheel_tire';
      tire.castShadow = true;
      tire.receiveShadow = true;
      spinPivot.add(tire);

      // Recessed alloy barrel / brake disc backing
      const innerGeo = new THREE.CylinderGeometry(radius * 0.72, radius * 0.72, width + 0.015, 20);
      innerGeo.rotateZ(Math.PI / 2);
      const inner = new THREE.Mesh(innerGeo, darkMetalMat);
      inner.name = 'procedural_wheel_inner';
      spinPivot.add(inner);

      // Outer lip rim ring on visible face
      const sideSign = x < 0 ? -1 : 1;
      const rimRingGeo = new THREE.TorusGeometry(radius * 0.68, radius * 0.065, 10, 22);
      rimRingGeo.rotateY(Math.PI / 2);
      const rimRing = new THREE.Mesh(rimRingGeo, rimMat);
      rimRing.name = 'procedural_wheel_rim';
      rimRing.position.x = sideSign * (width * 0.44);
      spinPivot.add(rimRing);

      // Center hub cap
      const hubGeo = new THREE.CylinderGeometry(radius * 0.2, radius * 0.2, width + 0.045, 12);
      hubGeo.rotateZ(Math.PI / 2);
      const hub = new THREE.Mesh(hubGeo, rimMat);
      hub.name = 'procedural_wheel_hub';
      spinPivot.add(hub);

      // 5 sporty spokes
      const spokeGeo = new THREE.BoxGeometry(0.04, radius * 0.56, radius * 0.14);
      this.extraDisposables.push(tireGeo, innerGeo, rimRingGeo, hubGeo, spokeGeo);
      for (let s = 0; s < 5; s++) {
        const spoke = new THREE.Mesh(spokeGeo, rimMat);
        spoke.name = 'procedural_wheel_spoke';
        const angle = (s / 5) * Math.PI * 2;
        spoke.position.set(
          sideSign * (width * 0.45),
          Math.cos(angle) * radius * 0.36,
          Math.sin(angle) * radius * 0.36
        );
        spoke.rotation.x = -angle;
        spinPivot.add(spoke);
      }

      // Brake caliper accent (stays stationary on steerPivot)
      const calGeo = new THREE.BoxGeometry(width * 0.55, radius * 0.32, radius * 0.22);
      const caliper = new THREE.Mesh(calGeo, caliperMat);
      caliper.name = 'procedural_wheel_caliper';
      caliper.position.set(sideSign * (width * 0.12), radius * 0.26, -radius * 0.32);
      steerPivot.add(caliper);
      this.extraDisposables.push(calGeo);

      this.wheelSpinPivots.push(spinPivot);
      if (isFront) {
        this.frontWheelSteerPivots.push(steerPivot);
      }
    };

    buildWheel(-spec.frontHalfTrack, spec.frontZ, spec.frontRadius, spec.frontWidth, true);
    buildWheel(spec.frontHalfTrack, spec.frontZ, spec.frontRadius, spec.frontWidth, true);
    buildWheel(-spec.rearHalfTrack, spec.rearZ, spec.rearRadius, spec.rearWidth, false);
    buildWheel(spec.rearHalfTrack, spec.rearZ, spec.rearRadius, spec.rearWidth, false);
  }

  private setupWheels(
    clonedRoot: THREE.Object3D,
    carSize: THREE.Vector3,
    wheelMeshNames?: readonly string[]
  ): void {
    const candidates: THREE.Object3D[] = [];
    const matchedSet = new Set<THREE.Object3D>();
    const explicitSet = wheelMeshNames && wheelMeshNames.length > 0 ? new Set(wheelMeshNames) : null;

    clonedRoot.traverse((obj) => {
      if (obj === clonedRoot || !obj.name) return;
      const explicitMatch = explicitSet?.has(obj.name) ?? false;
      const regexMatch = WHEEL_NAME_RE.test(obj.name) && !SPARE_NAME_RE.test(obj.name);
      if (!explicitMatch && !regexMatch) return;

      let ancestor = obj.parent;
      while (ancestor && ancestor !== clonedRoot) {
        if (matchedSet.has(ancestor)) return;
        ancestor = ancestor.parent;
      }

      let hasMesh = false;
      obj.traverse((child) => {
        if (child instanceof THREE.Mesh) hasMesh = true;
      });
      if (!hasMesh) return;

      matchedSet.add(obj);
      candidates.push(obj);
    });

    if (candidates.length === 0) return;

    const invChassis = new THREE.Matrix4().copy(this.chassisGroup.matrixWorld).invert();
    const wheelBox = new THREE.Box3();
    const wheelCenter = new THREE.Vector3();
    const wheelSize = new THREE.Vector3();

    for (const wheelObj of candidates) {
      wheelBox.setFromObject(wheelObj);
      if (wheelBox.isEmpty()) continue;

      wheelBox.applyMatrix4(invChassis);
      wheelBox.getCenter(wheelCenter);
      wheelBox.getSize(wheelSize);

      const steerPivot = new THREE.Group();
      steerPivot.position.copy(wheelCenter);
      this.chassisGroup.add(steerPivot);

      const spinPivot = new THREE.Group();
      steerPivot.add(spinPivot);

      this.chassisGroup.updateMatrixWorld(true);
      spinPivot.attach(wheelObj);

      this.wheelSpinPivots.push(spinPivot);

      const isFront = wheelCenter.z < -0.1;
      const isSingleWheel = wheelSize.x < carSize.x * 0.55;
      if (isFront && isSingleWheel) {
        this.frontWheelSteerPivots.push(steerPivot);
      }
    }
  }

  private attachContactShadow(width: number, length: number): void {
    const shadowGeo = new THREE.PlaneGeometry(width * 1.08, length * 1.06);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.y = 0.038;
    this.root.add(shadowMesh);
    this.extraDisposables.push(shadowGeo, shadowMat);
  }

  private attachNitroFlames(finalBox: THREE.Box3, finalSize: THREE.Vector3): void {
    const outerFlameMat = new THREE.MeshBasicMaterial({
      color: '#0ea5e9',
      transparent: true,
      opacity: 0.86,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreFlameMat = new THREE.MeshBasicMaterial({
      color: '#e0f2fe',
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const outerFlameGeo = new THREE.ConeGeometry(0.16, 1.4, 10);
    outerFlameGeo.rotateX(Math.PI / 2);
    outerFlameGeo.translate(0, 0, 0.7);

    const coreFlameGeo = new THREE.ConeGeometry(0.09, 0.85, 8);
    coreFlameGeo.rotateX(Math.PI / 2);
    coreFlameGeo.translate(0, 0, 0.42);

    this.extraDisposables.push(outerFlameMat, coreFlameMat, outerFlameGeo, coreFlameGeo);

    const exhaustX = Math.min(0.46, finalSize.x * 0.24);
    const exhaustY = Math.max(0.26, Math.min(0.44, finalSize.y * 0.26));
    const exhaustZ = finalBox.max.z + 0.04;

    for (const side of [-1, 1]) {
      const flameGroup = new THREE.Group();
      flameGroup.position.set(side * exhaustX, exhaustY, exhaustZ);
      flameGroup.visible = false;

      const outer = new THREE.Mesh(outerFlameGeo, outerFlameMat);
      const core = new THREE.Mesh(coreFlameGeo, coreFlameMat);
      flameGroup.add(outer, core);

      this.chassisGroup.add(flameGroup);
      this.nitroFlames.push(flameGroup);
    }
  }

  private initSparkPool(): void {
    const sparkGeo = new THREE.BoxGeometry(0.08, 0.08, 0.24);
    const sparkMat = new THREE.MeshBasicMaterial({ color: '#fde047' });
    this.extraDisposables.push(sparkGeo, sparkMat);

    for (let i = 0; i < 14; i++) {
      const mesh = new THREE.Mesh(sparkGeo, sparkMat);
      mesh.visible = false;
      this.sparkGroup.add(mesh);
      this.sparkPool.push({
        mesh,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.24,
      });
    }
  }

  public update(state: VehicleVisualState, dt: number): void {
    if (!this.glbLoaded && this.fallbackCar) {
      this.fallbackCar.update(
        {
          ...state,
          speedKmh: 0,
          speedMs: 0,
          gear: 1,
          rpmNormalized: 0,
          nitroNormalized: 1,
          isDrifting: false,
          driftAngle: 0,
          trackProgress: 0,
          lap: 1,
          currentLapTimeMs: 0,
          bestLapTimeMs: null,
          lastLapTimeMs: null,
        },
        dt
      );
      return;
    }

    this.root.position.copy(state.position);
    this.root.rotation.y = state.heading;

    this.wheelSpinAngle -= state.wheelSpinDelta;
    for (const spinPivot of this.wheelSpinPivots) {
      spinPivot.rotation.x = this.wheelSpinAngle;
    }
    for (const steerPivot of this.frontWheelSteerPivots) {
      steerPivot.rotation.y = -state.steerAngle;
    }

    const mergedBoost = this.wheelSpinPivots.length === 0 ? 1.35 : 1.0;
    const targetRoll = THREE.MathUtils.clamp(
      -state.lateralAccel * 0.0085 * mergedBoost,
      -0.11,
      0.11
    );
    const targetPitch = THREE.MathUtils.clamp(
      state.longitudinalAccel * 0.0038 * mergedBoost,
      -0.065,
      0.065
    );
    const damp = 1 - Math.exp(-10 * dt);
    this.currentRoll = THREE.MathUtils.lerp(this.currentRoll, targetRoll, damp);
    this.currentPitch = THREE.MathUtils.lerp(this.currentPitch, targetPitch, damp);

    this.chassisGroup.rotation.z = this.currentRoll;
    this.chassisGroup.rotation.x = this.currentPitch;

    this.flameClock += dt * 42;
    for (let i = 0; i < this.nitroFlames.length; i++) {
      const flame = this.nitroFlames[i];
      flame.visible = state.isNitroActive;
      if (state.isNitroActive) {
        const flicker = 0.88 + Math.sin(this.flameClock + i * 2.1) * 0.28;
        flame.scale.set(0.95 + flicker * 0.14, 0.95 + flicker * 0.14, flicker * 1.18);
      }
    }

    this.sparkSpawnTimer = Math.max(0, this.sparkSpawnTimer - dt);
    if (state.wallImpactIntensity > 0.14 && this.sparkSpawnTimer <= 0) {
      this.spawnSparks(state.wallImpactSide, state.wallImpactIntensity);
      this.sparkSpawnTimer = 0.032;
    }

    for (const p of this.sparkPool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      p.vel.y -= 12 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.scale.setScalar(p.life / p.maxLife);
    }
  }

  private spawnSparks(side: number, intensity: number): void {
    const dir = side === 0 ? 1 : side;
    let spawned = 0;
    for (const p of this.sparkPool) {
      if (p.life > 0) continue;
      p.life = 0.16 + Math.random() * 0.14;
      p.maxLife = p.life;
      p.mesh.visible = true;
      p.mesh.position.set(dir * 0.96, 0.44 + Math.random() * 0.2, -0.4 + Math.random() * 1.4);
      p.vel.set(
        -dir * (1.2 + Math.random() * 2.5),
        1.8 + Math.random() * 2.6,
        2.5 + Math.random() * 4.0 * intensity
      );
      spawned++;
      if (spawned >= 3) break;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.fallbackCar) {
      this.fallbackCar.dispose();
      this.fallbackCar = null;
    }
    if (this.glbRoot) {
      this.glbRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          disposePaintClones(obj);
        }
      });
      this.glbRoot = null;
    }
    for (const mat of this.clonedMaterials) mat.dispose();
    this.clonedMaterials.length = 0;
    for (const d of this.extraDisposables) d.dispose();
    this.extraDisposables.length = 0;
    if (this.acquiredModelPath) {
      const path = this.acquiredModelPath;
      this.acquiredModelPath = null;
      releaseCarScene(path);
    }
  }
}
