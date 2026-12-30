import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const PROP_MODELS = {
  cone: '/models/props/Cone by J-Toastie - WoXpAJT0oD.glb',
  lampPost: '/models/props/Lamp post by Poly by Google - ez9fM9NvtRB.glb',
  sportsStands: '/models/props/Low Poly Sports Stands by Cole Brenner - 26j2bQ3zuUL.glb',
  stopSign: '/models/props/Stop sign by Poly by Google - 60GyU9CdZ9r.glb',
  streetBarrier: '/models/props/Street barrier by Boogaard53 - Vdw83XGiJL.glb',
  streetlight: '/models/props/Streetlight by Kay Lousberg - vPFSLYh6sg.glb',
  trafficLight: '/models/props/Three way traffic light by Poly by Google - ayAwgj82oUR.glb',
} as const;

export const TREE_MODELS = {
  treeMarcSola: '/models/props/Tree by Marc Solà - 6Yjt8nIwLsD.glb',
  treeQuaternius: '/models/props/Tree by Quaternius - qZtx0AHhcy.glb',
  treeZskyA: '/models/props/Tree by Zsky - uxSb2WTPU4.glb',
  treeZskyB: '/models/props/Tree by Zsky - VfZbAkek1r.glb',
} as const;

export const BUILDING_MODELS = {
  apartment: '/models/buildings/Apartment building by Poly by Google - 01lqee-dZAr.glb',
  buildingKay: '/models/buildings/Building by Kay Lousberg - T3oyvK6VEU.glb',
  buildingGoogle: '/models/buildings/Building by Poly by Google - fuAgJluDLwx.glb',
  crane: '/models/buildings/Building construction crane by Kieran Farr - cm5teXZ5Ctr.glb',
  roofGarden: '/models/buildings/City Building with Roof Garden by Anonymous - 8ywGTrLRgBE.glb',
  skyscraperJarlan: '/models/buildings/Skyscraper by Jarlan Perez - 7WF09z31G_v.glb',
  skyscraperKenneyA: '/models/buildings/Skyscraper by Kenney - XST1j6kYsL.glb',
  skyscraperKenneyB: '/models/buildings/Skyscraper by Kenney - obYD8hWLTZ.glb',
  skyscraperGoogle: '/models/buildings/Skyscraper by Poly by Google - 5mOW8KZSHtU.glb',
  skyscraperBurunduk: '/models/buildings/Skyscraper by burunduk - NcMARBzYKG.glb',
  smallBuilding: '/models/buildings/Small Building by Kenney - gyjF60t7CG.glb',
} as const;

export interface PropPlacement {
  position: THREE.Vector3;
  rotationY: number;
  scale: number;
}

export interface InstancedPropOptions {
  castShadow?: boolean;
  receiveShadow?: boolean;
  tintColor?: string;
  tintStrength?: number;
  emissiveColor?: string;
  emissiveIntensity?: number;
}

export interface InstancedPropBatch {
  group: THREE.Group;
  meshCount: number;
  clonedMaterialCount: number;
  dispose: () => void;
}

interface NormalizedMeshPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  localMatrix: THREE.Matrix4;
}

interface NormalizedPropPrototype {
  scene: THREE.Group;
  parts: NormalizedMeshPart[];
  footprintRadiusXZ: number;
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const placementMat = new THREE.Matrix4();
const finalMat = new THREE.Matrix4();
const scratchQuat = new THREE.Quaternion();
const scratchScale = new THREE.Vector3();

const loader = new GLTFLoader();
const propCache = new Map<string, Promise<NormalizedPropPrototype>>();
const resolvedPrototypes: NormalizedPropPrototype[] = [];
let cacheGeneration = 0;

function disposeObjectResources(root: THREE.Object3D): void {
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

function normalizePrototypeScene(rawScene: THREE.Group): NormalizedPropPrototype {
  rawScene.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(rawScene);
  const rawSize = rawBox.getSize(new THREE.Vector3());
  const height = Math.max(rawSize.y, 0.001);
  const unitScale = 1 / height;
  const center = rawBox.getCenter(new THREE.Vector3());

  const orient = new THREE.Group();
  orient.add(rawScene);
  orient.scale.setScalar(unitScale);
  orient.position.set(
    -center.x * unitScale,
    -rawBox.min.y * unitScale,
    -center.z * unitScale
  );
  orient.updateMatrixWorld(true);

  const parts: NormalizedMeshPart[] = [];
  orient.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    parts.push({
      geometry: obj.geometry,
      material: obj.material,
      localMatrix: obj.matrixWorld.clone(),
    });
  });

  const footprintRadiusXZ = Math.hypot(rawSize.x * 0.5, rawSize.z * 0.5) * unitScale;
  return { scene: orient, parts, footprintRadiusXZ };
}

function fetchNormalizedPrototype(modelPath: string): Promise<NormalizedPropPrototype> {
  const encodedUrl = encodeURI(modelPath);
  const existing = propCache.get(encodedUrl);
  if (existing) return existing;

  const gen = cacheGeneration;
  const promise = new Promise<NormalizedPropPrototype>((resolve, reject) => {
    loader.load(
      encodedUrl,
      (gltf) => {
        if (gen !== cacheGeneration) {
          disposeObjectResources(gltf.scene);
          reject(new Error(`Prop cache cleared while loading "${modelPath}"`));
          return;
        }
        const proto = normalizePrototypeScene(gltf.scene);
        resolvedPrototypes.push(proto);
        resolve(proto);
      },
      undefined,
      (err) => {
        if (gen === cacheGeneration) {
          propCache.delete(encodedUrl);
        }
        reject(err);
      }
    );
  });

  propCache.set(encodedUrl, promise);
  return promise;
}

export async function createInstancedPropGroup(
  modelPath: string,
  transforms: readonly PropPlacement[],
  options: InstancedPropOptions = {}
): Promise<InstancedPropBatch | null> {
  if (transforms.length === 0) return null;

  try {
    const proto = await fetchNormalizedPrototype(modelPath);
    if (proto.parts.length === 0) return null;

    const castShadow = options.castShadow ?? false;
    const receiveShadow = options.receiveShadow ?? true;
    const tint = options.tintColor ? new THREE.Color(options.tintColor) : null;
    const tintStrength = options.tintStrength ?? 0.35;
    const emissive =
      options.emissiveColor && (options.emissiveIntensity ?? 0) > 0
        ? new THREE.Color(options.emissiveColor)
        : null;
    const emissiveIntensity = options.emissiveIntensity ?? 0;

    const materialMap = new Map<THREE.Material, THREE.Material>();
    const clonedMaterials: THREE.Material[] = [];

    const resolveMaterial = (base: THREE.Material): THREE.Material => {
      if (!tint && !emissive) return base;
      const cached = materialMap.get(base);
      if (cached) return cached;

      const next = base.clone();
      if (tint && 'color' in next && next.color instanceof THREE.Color) {
        next.color.lerp(tint, tintStrength);
      }
      if (emissive && next instanceof THREE.MeshStandardMaterial) {
        next.emissive.copy(emissive);
        next.emissiveIntensity = emissiveIntensity;
      }
      materialMap.set(base, next);
      clonedMaterials.push(next);
      return next;
    };

    const group = new THREE.Group();
    const instancedMeshes: THREE.InstancedMesh[] = [];
    const count = transforms.length;

    for (const part of proto.parts) {
      const mat = Array.isArray(part.material)
        ? part.material.map(resolveMaterial)
        : resolveMaterial(part.material);

      const im = new THREE.InstancedMesh(part.geometry, mat, count);
      im.castShadow = castShadow;
      im.receiveShadow = receiveShadow;

      for (let i = 0; i < count; i++) {
        const tr = transforms[i];
        scratchQuat.setFromAxisAngle(Y_AXIS, tr.rotationY);
        scratchScale.setScalar(tr.scale);
        placementMat.compose(tr.position, scratchQuat, scratchScale);
        finalMat.multiplyMatrices(placementMat, part.localMatrix);
        im.setMatrixAt(i, finalMat);
      }
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();

      group.add(im);
      instancedMeshes.push(im);
    }

    return {
      group,
      meshCount: instancedMeshes.length,
      clonedMaterialCount: clonedMaterials.length,
      dispose: () => {
        for (const im of instancedMeshes) {
          im.dispose();
        }
        instancedMeshes.length = 0;
        for (const m of clonedMaterials) {
          m.dispose();
        }
        clonedMaterials.length = 0;
      },
    };
  } catch (err) {
    console.warn(`[PropLoader] Failed to create instanced batch for "${modelPath}":`, err);
    return null;
  }
}

export async function getPropFootprintRadius(modelPath: string): Promise<number> {
  try {
    const proto = await fetchNormalizedPrototype(modelPath);
    return proto.footprintRadiusXZ;
  } catch {
    return 0.6;
  }
}

export function clearPropCache(): void {
  cacheGeneration++;
  propCache.clear();
  const toDispose = resolvedPrototypes.splice(0, resolvedPrototypes.length);
  for (const proto of toDispose) {
    disposeObjectResources(proto.scene);
  }
}
