import * as THREE from 'three';
import type { CarDefinition, GraphicsQuality } from '../types/game';
import { CarVisual } from './CarLoader';
import {
  applyDirectionalShadowQuality,
  applyRendererGraphics,
  getGraphicsPreset,
} from './GraphicsConfig';

const TURNTABLE_HEIGHT = 0.24;
const TURNTABLE_RADIUS = 3.15;
const AUTO_ROTATE_SPEED = 0.24; // rad/s when idle
const DRAG_SENSITIVITY = 0.0095;
const INERTIA_DAMPING = 6.0;
const AUTO_RESUME_DELAY = 1.6;

export class GarageScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly turntableGroup = new THREE.Group();
  private readonly keyLight: THREE.DirectionalLight;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private currentVisual: CarVisual | null = null;
  private currentCarId: string | null = null;
  private graphicsQuality: GraphicsQuality = 'medium';

  private orbitAngle = -0.58; // Flattering front 3/4 view
  private angularVelocity = 0;
  private isDragging = false;
  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private idleTimer = 0;

  private dragTargetEl: HTMLElement | null = null;
  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onPointerUpBound: (e: PointerEvent) => void;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0c1018');
    this.scene.fog = new THREE.Fog('#0c1018', 13, 30);

    this.camera = new THREE.PerspectiveCamera(
      40,
      window.innerWidth / Math.max(window.innerHeight, 1),
      0.2,
      80
    );
    this.updateCameraFraming(window.innerWidth, window.innerHeight);

    // Dark matte studio floor
    const floorGeo = this.track(new THREE.CircleGeometry(28, 48));
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#111622',
        roughness: 0.92,
        metalness: 0.08,
      })
    );
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Elevated circular turntable platform
    this.scene.add(this.turntableGroup);
    this.buildTurntable();

    // Subtle studio lighting rig (hemisphere + warm key + cool cyan rim + gentle fill)
    const hemi = new THREE.HemisphereLight('#d4e4f7', '#1a1f2c', 0.85);
    this.scene.add(hemi);

    this.keyLight = new THREE.DirectionalLight('#fff2dc', 2.4);
    this.keyLight.position.set(5.5, 8.5, 6.2);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 26;
    const sb = 5.5;
    this.keyLight.shadow.camera.left = -sb;
    this.keyLight.shadow.camera.right = sb;
    this.keyLight.shadow.camera.top = sb;
    this.keyLight.shadow.camera.bottom = -sb;
    this.keyLight.shadow.bias = -0.0006;
    this.scene.add(this.keyLight);

    const rimLight = new THREE.DirectionalLight('#38bdf8', 1.35);
    rimLight.position.set(-6.5, 4.2, -5.8);
    this.scene.add(rimLight);

    const warmFill = new THREE.DirectionalLight('#f59e0b', 0.55);
    warmFill.position.set(4.5, 2.2, -4.5);
    this.scene.add(warmFill);

    // Subtle background studio light ring arch
    const backdropGeo = this.track(new THREE.TorusGeometry(6.8, 0.03, 8, 64, Math.PI));
    const backdropMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.28,
      })
    );
    const backdropArc = new THREE.Mesh(backdropGeo, backdropMat);
    backdropArc.position.set(0, 0.2, -5.2);
    this.scene.add(backdropArc);

    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
  }

  public attachDragTarget(element: HTMLElement): void {
    this.detachDragTarget();
    this.dragTargetEl = element;
    element.addEventListener('pointerdown', this.onPointerDownBound);
    element.addEventListener('pointermove', this.onPointerMoveBound);
    element.addEventListener('pointerup', this.onPointerUpBound);
    element.addEventListener('pointercancel', this.onPointerUpBound);
    element.addEventListener('lostpointercapture', this.onPointerUpBound);
  }

  public detachDragTarget(): void {
    if (!this.dragTargetEl) return;
    this.dragTargetEl.removeEventListener('pointerdown', this.onPointerDownBound);
    this.dragTargetEl.removeEventListener('pointermove', this.onPointerMoveBound);
    this.dragTargetEl.removeEventListener('pointerup', this.onPointerUpBound);
    this.dragTargetEl.removeEventListener('pointercancel', this.onPointerUpBound);
    this.dragTargetEl.removeEventListener('lostpointercapture', this.onPointerUpBound);
    this.dragTargetEl = null;
  }

  public activate(): void {
    this.renderer.toneMappingExposure = 1.12;
    this.isDragging = false;
    this.activePointerId = null;
    this.angularVelocity = 0;
  }

  public showCar(carDef: CarDefinition, paintHex: string, underglowHex = 'none'): void {
    if (this.currentCarId === carDef.id && this.currentVisual) {
      this.currentVisual.setPaint(paintHex);
      this.currentVisual.setUnderglow(underglowHex);
      return;
    }

    if (this.currentVisual) {
      this.turntableGroup.remove(this.currentVisual.root);
      this.currentVisual.dispose();
      this.currentVisual = null;
    }

    this.currentCarId = carDef.id;
    const visual = new CarVisual(carDef, {
      paintHex,
      underglowHex,
      enableUnderglowLight: true,
    });
    visual.setUnderglowLightEnabled(getGraphicsPreset(this.graphicsQuality).underglowLightEnabled);
    visual.root.position.set(0, TURNTABLE_HEIGHT, 0);
    visual.root.rotation.y = 0;
    this.turntableGroup.add(visual.root);
    this.currentVisual = visual;
  }

  public whenReady(): Promise<void> {
    return this.currentVisual ? this.currentVisual.ready : Promise.resolve();
  }

  public applyGraphicsQuality(quality: GraphicsQuality): void {
    this.graphicsQuality = quality;
    const preset = getGraphicsPreset(quality);
    applyRendererGraphics(this.renderer, preset, window.innerWidth, window.innerHeight);
    applyDirectionalShadowQuality(this.keyLight, preset);
    this.currentVisual?.setUnderglowLightEnabled(preset.underglowLightEnabled);
  }

  public setPaint(paintHex: string): void {
    this.currentVisual?.setPaint(paintHex);
  }

  public setUnderglow(hex: string): void {
    this.currentVisual?.setUnderglow(hex);
  }

  public resize(width: number, height: number): void {
    const safeH = Math.max(height, 1);
    const preset = getGraphicsPreset(this.graphicsQuality);
    this.camera.aspect = width / safeH;
    this.updateCameraFraming(width, safeH);
    this.camera.updateProjectionMatrix();
    applyRendererGraphics(this.renderer, preset, width, safeH);
  }

  public render(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);

    if (!this.isDragging) {
      if (Math.abs(this.angularVelocity) > 0.002) {
        this.orbitAngle += this.angularVelocity * safeDt;
        this.angularVelocity *= Math.exp(-INERTIA_DAMPING * safeDt);
      } else {
        this.angularVelocity = 0;
        this.idleTimer += safeDt;
        if (this.idleTimer >= AUTO_RESUME_DELAY) {
          this.orbitAngle += AUTO_ROTATE_SPEED * safeDt;
        }
      }
    }

    this.turntableGroup.rotation.y = this.orbitAngle;
    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    this.detachDragTarget();
    if (this.currentVisual) {
      this.turntableGroup.remove(this.currentVisual.root);
      this.currentVisual.dispose();
      this.currentVisual = null;
    }
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }

  private updateCameraFraming(width: number, height: number): void {
    const aspect = width / Math.max(height, 1);
    // Shift camera target slightly right so the car sits in the open left/center area
    const targetOffsetX = aspect >= 1.35 ? 1.45 : 0.9;
    const distance = aspect >= 1.7 ? 7.4 : 8.1;
    this.camera.position.set(targetOffsetX, 2.35, distance);
    this.camera.lookAt(targetOffsetX, 0.72, 0);
  }

  private buildTurntable(): void {
    const topTex = this.createTurntableTexture();

    const baseGeo = this.track(
      new THREE.CylinderGeometry(TURNTABLE_RADIUS, TURNTABLE_RADIUS + 0.24, TURNTABLE_HEIGHT, 56)
    );
    const sideMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#1e2534',
        metalness: 0.7,
        roughness: 0.35,
      })
    );
    const topMat = this.track(
      new THREE.MeshStandardMaterial({
        map: topTex,
        metalness: 0.45,
        roughness: 0.32,
      })
    );
    const platform = new THREE.Mesh(baseGeo, [sideMat, topMat, sideMat]);
    platform.position.y = TURNTABLE_HEIGHT * 0.5;
    platform.receiveShadow = true;
    this.turntableGroup.add(platform);

    // Subtle amber LED perimeter accent ring
    const ringGeo = this.track(new THREE.TorusGeometry(TURNTABLE_RADIUS + 0.04, 0.032, 10, 64));
    ringGeo.rotateX(Math.PI / 2);
    const ringMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#f59e0b',
      })
    );
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = TURNTABLE_HEIGHT - 0.015;
    this.turntableGroup.add(ring);

    // Outer subtle cyan floor ring
    const outerRingGeo = this.track(
      new THREE.RingGeometry(TURNTABLE_RADIUS + 0.45, TURNTABLE_RADIUS + 0.52, 64)
    );
    outerRingGeo.rotateX(-Math.PI / 2);
    const outerRingMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.32,
      })
    );
    const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
    outerRing.position.y = 0.01;
    this.turntableGroup.add(outerRing);
  }

  private createTurntableTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const cx = 256;
    const cy = 256;

    const grad = ctx.createRadialGradient(cx, cy, 18, cx, cy, 256);
    grad.addColorStop(0, '#2a3346');
    grad.addColorStop(0.55, '#19202e');
    grad.addColorStop(0.92, '#111622');
    grad.addColorStop(1, '#2f3a4f');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);

    // Subtle radial turntable ticks
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.14)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const r0 = i % 3 === 0 ? 196 : 214;
      const r1 = 236;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }

    // Concentric detail rings
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 165, 0, Math.PI * 2);
    ctx.stroke();

    const texture = this.track(new THREE.CanvasTexture(canvas));
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private handlePointerDown(e: PointerEvent): void {
    if (this.activePointerId !== null) return;
    e.preventDefault();
    this.activePointerId = e.pointerId;
    this.dragTargetEl?.setPointerCapture(e.pointerId);
    this.isDragging = true;
    this.lastPointerX = e.clientX;
    this.angularVelocity = 0;
    this.idleTimer = 0;
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.isDragging || e.pointerId !== this.activePointerId) return;
    e.preventDefault();
    const dx = e.clientX - this.lastPointerX;
    this.lastPointerX = e.clientX;
    const deltaAngle = dx * DRAG_SENSITIVITY;
    this.orbitAngle += deltaAngle;
    this.angularVelocity = deltaAngle * 42;
    this.idleTimer = 0;
  }

  private handlePointerUp(e: PointerEvent): void {
    if (e.pointerId !== this.activePointerId) return;
    this.activePointerId = null;
    this.isDragging = false;
    this.idleTimer = 0;
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }
}
