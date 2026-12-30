import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const STEERING_WHEEL_MODEL_PATH =
  '/models/props/Steering wheel by Poly by Google - bIYbhKwE4L0.glb';

export interface WheelViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WheelOverlayState {
  visible: boolean;
  angleDeg: number;
  viewport: WheelViewportRect | null;
}

export class SteeringWheelOverlay {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(34, 1, 0.1, 20);
  private readonly tiltGroup = new THREE.Group();
  private readonly wheelPivot = new THREE.Group();
  private readonly sizeScratch = new THREE.Vector2();

  private lastAspect = 1;
  private loaded = false;
  private disposed = false;

  constructor() {
    this.camera.position.set(0, 0, 4.1);
    this.camera.lookAt(0, 0, 0);

    // Subtle dish angle for crisp 3D depth over the race viewport
    this.tiltGroup.rotation.x = -0.16;
    this.tiltGroup.add(this.wheelPivot);
    this.scene.add(this.tiltGroup);

    // Three-point studio lighting rig with zero shadow casters
    const hemi = new THREE.HemisphereLight('#f1f5f9', '#1e293b', 1.35);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fff7ed', 2.2);
    keyLight.position.set(2.4, 3.2, 4.5);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#38bdf8', 1.8);
    rimLight.position.set(-3.2, 1.8, -1.8);
    this.scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight('#f59e0b', 0.7);
    fillLight.position.set(2.5, -2.0, 2.5);
    this.scene.add(fillLight);

    this.loadWheelModel();
  }

  private loadWheelModel(): void {
    const loader = new GLTFLoader();
    const encodedUrl = encodeURI(STEERING_WHEEL_MODEL_PATH);

    loader.load(
      encodedUrl,
      (gltf) => {
        if (this.disposed) {
          this.disposeObjectResources(gltf.scene);
          return;
        }

        const raw = gltf.scene;
        raw.updateMatrixWorld(true);

        const rawBox = new THREE.Box3().setFromObject(raw);
        const rawSize = rawBox.getSize(new THREE.Vector3());
        const rawCenter = rawBox.getCenter(new THREE.Vector3());
        const maxDiameter = Math.max(rawSize.x, rawSize.z, 0.001);
        const scale = 2.0 / maxDiameter;

        raw.position.set(-rawCenter.x, -rawCenter.y, -rawCenter.z);

        // Raw GLB has front rim on +Y, recessed hub on -Y, single spoke on -Z.
        // Rotating +90 deg around X faces the rim toward +Z (driver/camera),
        // then 180 deg around Z places the 3 spokes in a 10 / 2 / 6 o'clock Y-shape.
        const faceCamera = new THREE.Group();
        faceCamera.add(raw);
        faceCamera.rotation.x = Math.PI / 2;

        const orientGroup = new THREE.Group();
        orientGroup.add(faceCamera);
        orientGroup.rotation.z = Math.PI;
        orientGroup.scale.setScalar(scale);

        raw.traverse((obj) => {
          if (!(obj instanceof THREE.Mesh)) return;
          obj.castShadow = false;
          obj.receiveShadow = false;

          const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
          for (const mat of mats) {
            if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
            if (mat.name === 'Black') {
              mat.color.set('#1c2230');
              mat.roughness = 0.48;
              mat.metalness = 0.22;
            } else {
              mat.color.set('#e2e8f0');
              mat.roughness = 0.34;
              mat.metalness = 0.55;
            }
          }
        });

        this.wheelPivot.add(orientGroup);
        this.loaded = true;
      },
      undefined,
      (err) => {
        if (!this.disposed) {
          console.warn('[SteeringWheelOverlay] Failed to load steering wheel GLB:', err);
        }
      }
    );
  }

  public render(renderer: THREE.WebGLRenderer, state: WheelOverlayState): void {
    if (
      this.disposed ||
      !this.loaded ||
      !state.visible ||
      !state.viewport ||
      state.viewport.width <= 0 ||
      state.viewport.height <= 0
    ) {
      return;
    }

    const vp = state.viewport;
    const aspect = vp.width / Math.max(vp.height, 1);
    if (Math.abs(aspect - this.lastAspect) > 0.001) {
      this.lastAspect = aspect;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }

    // Negative Z rotation turns clockwise in right-handed 3D when steering right
    this.wheelPivot.rotation.z = -THREE.MathUtils.degToRad(state.angleDeg);

    renderer.getSize(this.sizeScratch);
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setScissorTest(true);
    renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
    renderer.setScissor(vp.x, vp.y, vp.width, vp.height);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, this.sizeScratch.x, this.sizeScratch.y);
    renderer.autoClear = prevAutoClear;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeObjectResources(this.wheelPivot);
    this.wheelPivot.clear();
  }

  private disposeObjectResources(root: THREE.Object3D): void {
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
}
