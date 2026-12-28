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

export interface PropNormalizeOptions {
  rotationY?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  tintColor?: string;
  tintStrength?: number;
  emissiveColor?: string;
  emissiveIntensity?: number;
}

const loader = new GLTFLoader();
const propCache = new Map<string, Promise<THREE.Group>>();

function fetchRawProp(modelPath: string): Promise<THREE.Group> {
  const encodedUrl = encodeURI(modelPath);
  const existing = propCache.get(encodedUrl);
  if (existing) return existing;

  const promise = new Promise<THREE.Group>((resolve, reject) => {
    loader.load(
      encodedUrl,
      (gltf) => {
        resolve(gltf.scene);
      },
      undefined,
      (err) => {
        propCache.delete(encodedUrl);
        reject(err);
      }
    );
  });

  propCache.set(encodedUrl, promise);
  return promise;
}

export async function loadNormalizedProp(
  modelPath: string,
  targetHeight: number,
  options: PropNormalizeOptions = {}
): Promise<THREE.Group | null> {
  try {
    const cached = await fetchRawProp(modelPath);
    const cloned = cached.clone(true);

    const container = new THREE.Group();
    const orient = new THREE.Group();
    orient.add(cloned);
    if (options.rotationY) {
      orient.rotation.y = options.rotationY;
    }
    orient.updateMatrixWorld(true);

    const rawBox = new THREE.Box3().setFromObject(orient);
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const height = Math.max(rawSize.y, 0.001);
    const scale = targetHeight / height;
    orient.scale.setScalar(scale);
    orient.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(orient);
    const center = scaledBox.getCenter(new THREE.Vector3());
    orient.position.x -= center.x;
    orient.position.z -= center.z;
    orient.position.y -= scaledBox.min.y;

    const castShadow = options.castShadow ?? false;
    const receiveShadow = options.receiveShadow ?? true;
    const tint = options.tintColor ? new THREE.Color(options.tintColor) : null;
    const tintStrength = options.tintStrength ?? 0.35;
    const emissive =
      options.emissiveColor && (options.emissiveIntensity ?? 0) > 0
        ? new THREE.Color(options.emissiveColor)
        : null;
    const emissiveIntensity = options.emissiveIntensity ?? 0;

    const clonedMaterials: THREE.Material[] = [];

    if (tint || emissive) {
      cloned.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.castShadow = castShadow;
        obj.receiveShadow = receiveShadow;

        const patch = (mat: THREE.Material): THREE.Material => {
          const next = mat.clone();
          clonedMaterials.push(next);
          if (tint && 'color' in next && next.color instanceof THREE.Color) {
            next.color.lerp(tint, tintStrength);
          }
          if (emissive && next instanceof THREE.MeshStandardMaterial) {
            next.emissive.copy(emissive);
            next.emissiveIntensity = emissiveIntensity;
          }
          return next;
        };

        if (Array.isArray(obj.material)) {
          obj.material = obj.material.map(patch);
        } else if (obj.material) {
          obj.material = patch(obj.material);
        }
      });
    } else {
      cloned.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = castShadow;
          obj.receiveShadow = receiveShadow;
        }
      });
    }

    container.add(orient);
    container.userData.__clonedMaterials = clonedMaterials;
    return container;
  } catch (err) {
    console.warn(`[PropLoader] Failed to load "${modelPath}":`, err);
    return null;
  }
}

export function disposePropGroup(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mats = obj.userData?.__clonedMaterials as THREE.Material[] | undefined;
    if (mats) {
      for (const m of mats) m.dispose();
      delete obj.userData.__clonedMaterials;
    }
  });
}
