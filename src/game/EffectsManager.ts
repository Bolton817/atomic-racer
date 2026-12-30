import * as THREE from 'three';
import type { CelebrationTier, VehicleTelemetry } from '../types/game';

const MAX_SKID_QUADS = 240;
const SKID_HALF_WIDTH = 0.16;
const WHEEL_TRACK_HALF = 0.82;
const REAR_AXLE_OFFSET = 1.32;
const SMOKE_POOL_SIZE = 52;
const CELEBRATION_POOL_SIZE = 72;

const GOLD_PALETTE = ['#fbbf24', '#f59e0b', '#38bdf8', '#f43f5e', '#34d399', '#fef08a'];
const PODIUM_PALETTE = ['#38bdf8', '#fbbf24', '#f8fafc', '#a78bfa'];
const FINISH_PALETTE = ['#f8fafc', '#7dd3fc', '#cbd5e1'];

interface SmokeParticle {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface CelebrationParticle {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  baseScale: number;
}

export class EffectsManager {
  private readonly scene: THREE.Scene;

  // Pre-allocated ring buffer for asphalt skid marks (zero per-frame allocations)
  private readonly skidPositions: Float32Array;
  private readonly skidGeometry: THREE.BufferGeometry;
  private readonly skidMesh: THREE.Mesh;
  private readonly skidMaterial: THREE.MeshBasicMaterial;
  private skidHead = 0;

  private hasPrevMark = false;
  private prevLeftX = 0;
  private prevLeftY = 0;
  private prevLeftZ = 0;
  private prevRightX = 0;
  private prevRightY = 0;
  private prevRightZ = 0;

  // Pre-allocated smoke sprite pool
  private readonly smokeTexture: THREE.CanvasTexture;
  private readonly smokePool: SmokeParticle[] = [];
  private smokeEmitTimer = 0;
  private smokeEnabled = true;

  // Pre-allocated celebration spark/confetti pool
  private readonly celebrationTexture: THREE.CanvasTexture;
  private readonly celebrationPool: CelebrationParticle[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // 1. Skid marks ring buffer
    this.skidPositions = new Float32Array(MAX_SKID_QUADS * 4 * 3);
    const indices = new Uint16Array(MAX_SKID_QUADS * 6);
    for (let i = 0; i < MAX_SKID_QUADS; i++) {
      const vb = i * 4;
      const ib = i * 6;
      indices[ib] = vb;
      indices[ib + 1] = vb + 1;
      indices[ib + 2] = vb + 2;
      indices[ib + 3] = vb;
      indices[ib + 4] = vb + 2;
      indices[ib + 5] = vb + 3;
    }

    this.skidGeometry = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(this.skidPositions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    this.skidGeometry.setAttribute('position', posAttr);
    this.skidGeometry.setIndex(new THREE.BufferAttribute(indices, 1));

    this.skidMaterial = new THREE.MeshBasicMaterial({
      color: '#090b10',
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });

    this.skidMesh = new THREE.Mesh(this.skidGeometry, this.skidMaterial);
    this.skidMesh.frustumCulled = false;
    this.scene.add(this.skidMesh);

    // 2. Smoke particle sprite pool
    this.smokeTexture = this.createSmokeTexture();
    for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.smokeTexture,
        color: '#e2e8f0',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      this.scene.add(sprite);
      this.smokePool.push({
        sprite,
        material,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.6,
      });
    }

    // 3. Celebration sparks/confetti sprite pool (always enabled, even on LOW quality)
    this.celebrationTexture = this.createSparkTexture();
    for (let i = 0; i < CELEBRATION_POOL_SIZE; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.celebrationTexture,
        color: '#fbbf24',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      this.scene.add(sprite);
      this.celebrationPool.push({
        sprite,
        material,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1.4,
        baseScale: 0.55,
      });
    }
  }

  public triggerCelebrationBurst(origin: THREE.Vector3, tier: CelebrationTier): void {
    const palette =
      tier === 'gold' ? GOLD_PALETTE : tier === 'podium' ? PODIUM_PALETTE : FINISH_PALETTE;
    const totalToSpawn = tier === 'gold' ? 48 : tier === 'podium' ? 34 : 18;
    let spawned = 0;

    // Side fountain bursts + overhead firework burst for gold
    for (let i = 0; i < this.celebrationPool.length && spawned < totalToSpawn; i++) {
      const p = this.celebrationPool[i];
      if (p.life > 0) continue;

      const isAerial = tier === 'gold' && spawned >= 28;
      const side = spawned % 2 === 0 ? -1 : 1;
      const color = palette[spawned % palette.length];
      p.material.color.set(color);
      p.life = (isAerial ? 1.5 : 1.25) + Math.random() * 0.55;
      p.maxLife = p.life;
      p.baseScale = isAerial ? 0.68 + Math.random() * 0.42 : 0.42 + Math.random() * 0.34;
      p.sprite.visible = true;
      p.sprite.scale.set(p.baseScale, p.baseScale, 1);
      p.material.opacity = 1;

      if (isAerial) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.random() * Math.PI * 0.72;
        const speed = 5.5 + Math.random() * 6.5;
        p.sprite.position.set(
          origin.x + (Math.random() - 0.5) * 3.0,
          origin.y + 5.5 + Math.random() * 1.4,
          origin.z + (Math.random() - 0.5) * 3.0
        );
        p.vel.set(
          Math.sin(phi) * Math.cos(theta) * speed,
          Math.cos(phi) * speed * 0.85 + 2.2,
          Math.sin(phi) * Math.sin(theta) * speed
        );
      } else {
        p.sprite.position.set(
          origin.x + side * (1.8 + Math.random() * 1.6),
          origin.y + 0.6 + Math.random() * 0.7,
          origin.z + (Math.random() - 0.5) * 2.2
        );
        p.vel.set(
          side * (2.6 + Math.random() * 3.8) + (Math.random() - 0.5) * 2.2,
          6.8 + Math.random() * 5.2,
          (Math.random() - 0.5) * 4.5
        );
      }
      spawned++;
    }
  }

  public setSmokeEnabled(enabled: boolean): void {
    this.smokeEnabled = enabled;
    if (!enabled) {
      for (let i = 0; i < this.smokePool.length; i++) {
        this.smokePool[i].life = 0;
        this.smokePool[i].sprite.visible = false;
        this.smokePool[i].material.opacity = 0;
      }
    }
  }

  public update(telemetry: VehicleTelemetry, dt: number): void {
    const rightX = Math.cos(telemetry.heading);
    const rightZ = -Math.sin(telemetry.heading);
    const backX = Math.sin(telemetry.heading);
    const backZ = Math.cos(telemetry.heading);

    const rearCenterX = telemetry.position.x + backX * REAR_AXLE_OFFSET;
    const rearCenterZ = telemetry.position.z + backZ * REAR_AXLE_OFFSET;
    const markY = telemetry.position.y + 0.04;

    const leftX = rearCenterX - rightX * WHEEL_TRACK_HALF;
    const leftZ = rearCenterZ - rightZ * WHEEL_TRACK_HALF;
    const rX = rearCenterX + rightX * WHEEL_TRACK_HALF;
    const rZ = rearCenterZ + rightZ * WHEEL_TRACK_HALF;

    const leavingMarks =
      (telemetry.isDrifting && telemetry.speedKmh > 60) ||
      (telemetry.braking && telemetry.speedKmh > 95);

    if (leavingMarks) {
      if (this.hasPrevMark) {
        const moveSq =
          (leftX - this.prevLeftX) * (leftX - this.prevLeftX) +
          (leftZ - this.prevLeftZ) * (leftZ - this.prevLeftZ);
        // Only write a quad when the car has moved far enough (and guard against teleport resets)
        if (moveSq > 0.14 && moveSq < 16) {
          this.writeSkidQuad(
            this.prevLeftX,
            this.prevLeftY,
            this.prevLeftZ,
            leftX,
            markY,
            leftZ,
            rightX,
            rightZ
          );
          this.writeSkidQuad(
            this.prevRightX,
            this.prevRightY,
            this.prevRightZ,
            rX,
            markY,
            rZ,
            rightX,
            rightZ
          );
          (this.skidGeometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

          this.prevLeftX = leftX;
          this.prevLeftY = markY;
          this.prevLeftZ = leftZ;
          this.prevRightX = rX;
          this.prevRightY = markY;
          this.prevRightZ = rZ;
        }
      } else {
        this.hasPrevMark = true;
        this.prevLeftX = leftX;
        this.prevLeftY = markY;
        this.prevLeftZ = leftZ;
        this.prevRightX = rX;
        this.prevRightY = markY;
        this.prevRightZ = rZ;
      }
    } else {
      this.hasPrevMark = false;
    }

    // Always update celebration sparks/confetti regardless of smoke setting
    for (let i = 0; i < this.celebrationPool.length; i++) {
      const p = this.celebrationPool[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.sprite.visible = false;
        p.material.opacity = 0;
        continue;
      }
      const progress = 1 - p.life / p.maxLife;
      p.vel.y -= 7.8 * dt;
      p.vel.multiplyScalar(Math.exp(-1.15 * dt));
      p.sprite.position.addScaledVector(p.vel, dt);
      const scale = p.baseScale * (1.0 - progress * 0.45);
      p.sprite.scale.set(scale, scale, 1);
      p.material.opacity = Math.max(0, 1 - progress * progress);
    }

    // Smoke emission during drifts (skipped on LOW graphics preset)
    if (!this.smokeEnabled) return;
    this.smokeEmitTimer = Math.max(0, this.smokeEmitTimer - dt);
    if (telemetry.isDrifting && telemetry.speedKmh > 60 && this.smokeEmitTimer <= 0) {
      this.emitSmoke(leftX, markY + 0.18, leftZ, backX, backZ);
      this.emitSmoke(rX, markY + 0.18, rZ, backX, backZ);
      this.smokeEmitTimer = 0.032;
    }

    // Update active smoke puffs
    for (let i = 0; i < this.smokePool.length; i++) {
      const p = this.smokePool[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.sprite.visible = false;
        p.material.opacity = 0;
        continue;
      }
      const progress = 1 - p.life / p.maxLife;
      p.sprite.position.addScaledVector(p.vel, dt);
      p.vel.y += 1.4 * dt;
      const scale = 0.58 + progress * 1.72;
      p.sprite.scale.set(scale, scale, 1);
      p.material.opacity = (1 - progress) * 0.42;
    }
  }

  public clear(): void {
    this.skidPositions.fill(0);
    (this.skidGeometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.skidHead = 0;
    this.hasPrevMark = false;

    for (let i = 0; i < this.smokePool.length; i++) {
      this.smokePool[i].life = 0;
      this.smokePool[i].sprite.visible = false;
      this.smokePool[i].material.opacity = 0;
    }

    for (let i = 0; i < this.celebrationPool.length; i++) {
      this.celebrationPool[i].life = 0;
      this.celebrationPool[i].sprite.visible = false;
      this.celebrationPool[i].material.opacity = 0;
    }
  }

  public dispose(): void {
    this.scene.remove(this.skidMesh);
    this.skidGeometry.dispose();
    this.skidMaterial.dispose();
    for (const p of this.smokePool) {
      this.scene.remove(p.sprite);
      p.material.dispose();
    }
    this.smokeTexture.dispose();
    for (const p of this.celebrationPool) {
      this.scene.remove(p.sprite);
      p.material.dispose();
    }
    this.celebrationTexture.dispose();
  }

  private writeSkidQuad(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    rightX: number,
    rightZ: number
  ): void {
    const base = this.skidHead * 12;
    const ox = rightX * SKID_HALF_WIDTH;
    const oz = rightZ * SKID_HALF_WIDTH;

    this.skidPositions[base] = x0 - ox;
    this.skidPositions[base + 1] = y0;
    this.skidPositions[base + 2] = z0 - oz;

    this.skidPositions[base + 3] = x0 + ox;
    this.skidPositions[base + 4] = y0;
    this.skidPositions[base + 5] = z0 + oz;

    this.skidPositions[base + 6] = x1 + ox;
    this.skidPositions[base + 7] = y1;
    this.skidPositions[base + 8] = z1 + oz;

    this.skidPositions[base + 9] = x1 - ox;
    this.skidPositions[base + 10] = y1;
    this.skidPositions[base + 11] = z1 - oz;

    this.skidHead = (this.skidHead + 1) % MAX_SKID_QUADS;
  }

  private emitSmoke(x: number, y: number, z: number, backX: number, backZ: number): void {
    for (let i = 0; i < this.smokePool.length; i++) {
      const p = this.smokePool[i];
      if (p.life > 0) continue;
      p.life = 0.56 + Math.random() * 0.14;
      p.maxLife = p.life;
      p.sprite.visible = true;
      p.sprite.position.set(x, y, z);
      p.sprite.scale.set(0.55, 0.55, 1);
      p.vel.set(
        backX * (1.0 + Math.random() * 1.4) + (Math.random() - 0.5) * 1.2,
        0.9 + Math.random() * 0.8,
        backZ * (1.0 + Math.random() * 1.4) + (Math.random() - 0.5) * 1.2
      );
      p.material.opacity = 0.4;
      break;
    }
  }

  private createSmokeTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, 'rgba(241,245,249,0.9)');
    grad.addColorStop(0.5, 'rgba(203,213,225,0.45)');
    grad.addColorStop(1, 'rgba(203,213,225,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(canvas);
  }

  private createSparkTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,1.0)');
    grad.addColorStop(0.32, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.7, 'rgba(255,255,255,0.22)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(canvas);
  }
}
