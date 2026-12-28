import * as THREE from 'three';
import type { VehicleTelemetry } from '../types/game';

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

export class CarModel {
  public readonly root = new THREE.Group();
  private readonly bodyGroup = new THREE.Group();
  private readonly frontWheelPivots: THREE.Group[] = [];
  private readonly wheelSpinGroups: THREE.Group[] = [];
  private readonly brakeLightMat: THREE.MeshStandardMaterial;
  private readonly nitroFlames: THREE.Group[] = [];
  private readonly sparkPool: SparkParticle[] = [];
  private readonly sparkGroup = new THREE.Group();
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private wheelSpinAngle = 0;
  private currentRoll = 0;
  private currentPitch = 0;
  private flameClock = 0;
  private sparkSpawnTimer = 0;

  constructor() {
    this.root.add(this.bodyGroup);

    // Materials
    const paintMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#ef4444', // Vibrant racing crimson hot-hatch
        metalness: 0.62,
        roughness: 0.24,
      })
    );
    const trimMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#171c26',
        metalness: 0.35,
        roughness: 0.6,
      })
    );
    const glassMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#0d1522',
        metalness: 0.85,
        roughness: 0.14,
      })
    );
    const alloyMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#d4dce8',
        metalness: 0.85,
        roughness: 0.25,
      })
    );
    const caliperMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        metalness: 0.3,
        roughness: 0.45,
      })
    );
    const tireMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#181a1f',
        roughness: 0.9,
        metalness: 0.05,
      })
    );
    const headlightMat = this.trackDisposable(
      new THREE.MeshBasicMaterial({
        color: '#fef9c3',
      })
    );
    this.brakeLightMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#7f1d1d',
        emissive: '#ff1f1f',
        emissiveIntensity: 0.55,
        roughness: 0.25,
      })
    );
    const chromeMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        metalness: 0.92,
        roughness: 0.18,
      })
    );

    // Lower body chassis (hot-hatch proportions: ~1.88m wide x ~4.15m long, nose at -Z)
    const lowerBody = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(1.86, 0.52, 4.12)),
      paintMat
    );
    lowerBody.position.set(0, 0.56, 0);
    lowerBody.castShadow = true;
    lowerBody.receiveShadow = true;
    this.bodyGroup.add(lowerBody);

    // Sculpted sloped hood toward nose (-Z)
    const hood = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(1.74, 0.22, 1.38)),
      paintMat
    );
    hood.position.set(0, 0.82, -1.24);
    hood.rotation.x = 0.09;
    hood.castShadow = true;
    this.bodyGroup.add(hood);

    // Front splitter & intake
    const splitter = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(1.94, 0.12, 0.5)),
      trimMat
    );
    splitter.position.set(0, 0.29, -1.94);
    this.bodyGroup.add(splitter);

    const grille = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(1.22, 0.24, 0.1)),
      trimMat
    );
    grille.position.set(0, 0.48, -2.06);
    this.bodyGroup.add(grille);

    // Side skirts
    const skirtGeo = this.trackDisposable(new THREE.BoxGeometry(0.12, 0.14, 2.55));
    for (const side of [-1, 1]) {
      const skirt = new THREE.Mesh(skirtGeo, trimMat);
      skirt.position.set(side * 0.93, 0.3, 0.02);
      this.bodyGroup.add(skirt);
    }

    // Racing center accent stripe
    const stripeMat = this.trackDisposable(
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.32, metalness: 0.2 })
    );
    const hoodStripe = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(0.28, 0.02, 1.34)),
      stripeMat
    );
    hoodStripe.position.set(0, 0.935, -1.25);
    hoodStripe.rotation.x = 0.09;
    this.bodyGroup.add(hoodStripe);

    // Hot-hatch upper greenhouse cabin
    const cabin = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(1.58, 0.52, 2.15)),
      glassMat
    );
    cabin.position.set(0, 1.09, 0.22);
    cabin.castShadow = true;
    this.bodyGroup.add(cabin);

    // Roof cap & hatch rear pillar blend
    const roof = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(1.54, 0.1, 1.98)),
      paintMat
    );
    roof.position.set(0, 1.36, 0.32);
    roof.castShadow = true;
    this.bodyGroup.add(roof);

    const roofStripe = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(0.28, 0.02, 1.92)),
      stripeMat
    );
    roofStripe.position.set(0, 1.42, 0.32);
    this.bodyGroup.add(roofStripe);

    // Rear hot-hatch C-pillars
    const pillarGeo = this.trackDisposable(new THREE.BoxGeometry(0.18, 0.52, 0.62));
    for (const side of [-1, 1]) {
      const cPillar = new THREE.Mesh(pillarGeo, paintMat);
      cPillar.position.set(side * 0.72, 1.09, 1.12);
      cPillar.rotation.x = -0.22;
      this.bodyGroup.add(cPillar);
    }

    // Sporty rear roof spoiler
    const spoilerWing = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(1.66, 0.08, 0.44)),
      trimMat
    );
    spoilerWing.position.set(0, 1.48, 1.48);
    spoilerWing.rotation.x = -0.1;
    spoilerWing.castShadow = true;
    this.bodyGroup.add(spoilerWing);

    const spoilerStrutGeo = this.trackDisposable(new THREE.BoxGeometry(0.1, 0.2, 0.22));
    for (const side of [-1, 1]) {
      const strut = new THREE.Mesh(spoilerStrutGeo, trimMat);
      strut.position.set(side * 0.56, 1.38, 1.34);
      this.bodyGroup.add(strut);
    }

    // Side mirrors
    const mirrorGeo = this.trackDisposable(new THREE.BoxGeometry(0.24, 0.12, 0.16));
    for (const side of [-1, 1]) {
      const mirror = new THREE.Mesh(mirrorGeo, paintMat);
      mirror.position.set(side * 0.94, 0.95, -0.58);
      this.bodyGroup.add(mirror);
    }

    // Rear diffuser
    const diffuser = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(1.76, 0.2, 0.28)),
      trimMat
    );
    diffuser.position.set(0, 0.34, 2.02);
    this.bodyGroup.add(diffuser);

    // Subtle ground contact shadow plane under car
    const shadowMat = this.trackDisposable(
      new THREE.MeshBasicMaterial({
        color: '#000000',
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      })
    );
    const contactShadow = new THREE.Mesh(
      this.trackDisposable(new THREE.PlaneGeometry(2.15, 4.4)),
      shadowMat
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.04;
    this.root.add(contactShadow);

    // Glowing angular LED headlights (-Z)
    const hlGeo = this.trackDisposable(new THREE.BoxGeometry(0.46, 0.12, 0.08));
    for (const side of [-1, 1]) {
      const hl = new THREE.Mesh(hlGeo, headlightMat);
      hl.position.set(side * 0.62, 0.69, -2.07);
      this.bodyGroup.add(hl);
    }

    // Subtle additive headlight cones projecting ahead on dusk road
    const beamMat = this.trackDisposable(
      new THREE.MeshBasicMaterial({
        color: '#fff3c4',
        transparent: true,
        opacity: 0.11,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const beamGeo = this.trackDisposable(new THREE.PlaneGeometry(1.4, 8.5));
    beamGeo.rotateX(-Math.PI / 2);
    for (const side of [-1, 1]) {
      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.set(side * 0.72, 0.12, -6.35);
      this.bodyGroup.add(beam);
    }

    // Dynamic full-width LED rear brake light bar (+Z)
    const tailBar = new THREE.Mesh(
      this.trackDisposable(new THREE.BoxGeometry(1.62, 0.14, 0.08)),
      this.brakeLightMat
    );
    tailBar.position.set(0, 0.72, 2.06);
    this.bodyGroup.add(tailBar);

    // Twin exhaust tips + additive blue nitro flames (+Z)
    const pipeGeo = this.trackDisposable(new THREE.CylinderGeometry(0.085, 0.095, 0.24, 12));
    pipeGeo.rotateX(Math.PI / 2);

    const outerFlameMat = this.trackDisposable(
      new THREE.MeshBasicMaterial({
        color: '#0ea5e9',
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const coreFlameMat = this.trackDisposable(
      new THREE.MeshBasicMaterial({
        color: '#e0f2fe',
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const outerFlameGeo = this.trackDisposable(new THREE.ConeGeometry(0.16, 1.35, 10));
    outerFlameGeo.rotateX(Math.PI / 2);
    outerFlameGeo.translate(0, 0, 0.67);

    const coreFlameGeo = this.trackDisposable(new THREE.ConeGeometry(0.09, 0.82, 8));
    coreFlameGeo.rotateX(Math.PI / 2);
    coreFlameGeo.translate(0, 0, 0.41);

    for (const side of [-1, 1]) {
      const pipe = new THREE.Mesh(pipeGeo, chromeMat);
      pipe.position.set(side * 0.46, 0.34, 2.13);
      this.bodyGroup.add(pipe);

      const flameGroup = new THREE.Group();
      flameGroup.position.set(side * 0.46, 0.34, 2.2);
      flameGroup.visible = false;

      const outerFlame = new THREE.Mesh(outerFlameGeo, outerFlameMat);
      const coreFlame = new THREE.Mesh(coreFlameGeo, coreFlameMat);
      flameGroup.add(outerFlame, coreFlame);

      this.bodyGroup.add(flameGroup);
      this.nitroFlames.push(flameGroup);
    }

    // 4 wheels: front wheels steerable & spinning, rear wheels spinning
    const wheelRadius = 0.35;
    const wheelWidth = 0.28;
    const tireGeo = this.trackDisposable(new THREE.CylinderGeometry(wheelRadius, wheelRadius, wheelWidth, 18));
    tireGeo.rotateZ(Math.PI / 2);

    const rimGeo = this.trackDisposable(new THREE.CylinderGeometry(0.22, 0.22, wheelWidth + 0.02, 12));
    rimGeo.rotateZ(Math.PI / 2);

    const spokeGeo = this.trackDisposable(new THREE.BoxGeometry(wheelWidth + 0.04, 0.38, 0.06));
    const caliperGeo = this.trackDisposable(new THREE.BoxGeometry(0.12, 0.16, 0.18));

    const wheelCoords: Array<{ x: number; z: number; front: boolean }> = [
      { x: -0.94, z: -1.32, front: true },
      { x: 0.94, z: -1.32, front: true },
      { x: -0.94, z: 1.32, front: false },
      { x: 0.94, z: 1.32, front: false },
    ];

    for (const wc of wheelCoords) {
      const pivot = new THREE.Group();
      pivot.position.set(wc.x, wheelRadius, wc.z);
      this.root.add(pivot);

      const caliper = new THREE.Mesh(caliperGeo, caliperMat);
      caliper.position.set(wc.x > 0 ? -0.09 : 0.09, 0.08, 0.08);
      pivot.add(caliper);

      const spinGroup = new THREE.Group();
      pivot.add(spinGroup);

      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      spinGroup.add(tire);

      const rim = new THREE.Mesh(rimGeo, alloyMat);
      spinGroup.add(rim);

      const spokeA = new THREE.Mesh(spokeGeo, trimMat);
      const spokeB = new THREE.Mesh(spokeGeo, trimMat);
      spokeB.rotation.x = Math.PI / 3;
      const spokeC = new THREE.Mesh(spokeGeo, trimMat);
      spokeC.rotation.x = (Math.PI * 2) / 3;
      spinGroup.add(spokeA, spokeB, spokeC);

      this.wheelSpinGroups.push(spinGroup);
      if (wc.front) {
        this.frontWheelPivots.push(pivot);
      }
    }

    // Lightweight pooled guardrail scrape sparks (no per-frame allocations)
    const sparkGeo = this.trackDisposable(new THREE.BoxGeometry(0.08, 0.08, 0.24));
    const sparkMat = this.trackDisposable(new THREE.MeshBasicMaterial({ color: '#fde047' }));
    for (let i = 0; i < 16; i++) {
      const mesh = new THREE.Mesh(sparkGeo, sparkMat);
      mesh.visible = false;
      this.sparkGroup.add(mesh);
      this.sparkPool.push({
        mesh,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.25,
      });
    }
    this.root.add(this.sparkGroup);
  }

  public update(telemetry: VehicleTelemetry, dt: number): void {
    this.root.position.copy(telemetry.position);
    this.root.rotation.y = telemetry.heading;

    // Spin wheels forward around X (nose faces -Z -> negative X rotation)
    this.wheelSpinAngle -= telemetry.wheelSpinDelta;
    for (const spinGroup of this.wheelSpinGroups) {
      spinGroup.rotation.x = this.wheelSpinAngle;
    }

    // Steer front wheel pivots (positive telemetry.steerAngle = right turn)
    for (const pivot of this.frontWheelPivots) {
      pivot.rotation.y = -telemetry.steerAngle;
    }

    // Body roll and pitch from acceleration / cornering
    const targetRoll = THREE.MathUtils.clamp(-telemetry.lateralAccel * 0.0085, -0.09, 0.09);
    const targetPitch = THREE.MathUtils.clamp(telemetry.longitudinalAccel * 0.0038, -0.05, 0.05);
    const damp = 1 - Math.exp(-10 * dt);
    this.currentRoll = THREE.MathUtils.lerp(this.currentRoll, targetRoll, damp);
    this.currentPitch = THREE.MathUtils.lerp(this.currentPitch, targetPitch, damp);

    this.bodyGroup.rotation.z = this.currentRoll;
    this.bodyGroup.rotation.x = this.currentPitch;

    // Dynamic brake lights
    this.brakeLightMat.emissiveIntensity = telemetry.braking ? 3.8 : 0.55;

    // Blue nitro exhaust flames
    this.flameClock += dt * 42;
    for (let i = 0; i < this.nitroFlames.length; i++) {
      const flame = this.nitroFlames[i];
      flame.visible = telemetry.isNitroActive;
      if (telemetry.isNitroActive) {
        const flicker = 0.88 + Math.sin(this.flameClock + i * 2.1) * 0.26;
        flame.scale.set(0.95 + flicker * 0.14, 0.95 + flicker * 0.14, flicker * 1.18);
      }
    }

    // Guardrail impact sparks
    this.sparkSpawnTimer = Math.max(0, this.sparkSpawnTimer - dt);
    if (telemetry.wallImpactIntensity > 0.12 && this.sparkSpawnTimer <= 0) {
      this.spawnSparks(telemetry.wallImpactSide, telemetry.wallImpactIntensity);
      this.sparkSpawnTimer = 0.03;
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
      const s = p.life / p.maxLife;
      p.mesh.scale.setScalar(s);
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
      p.mesh.position.set(dir * 0.96, 0.45 + Math.random() * 0.2, -0.4 + Math.random() * 1.4);
      p.vel.set(-dir * (1.2 + Math.random() * 2.5), 1.8 + Math.random() * 2.6, 2.5 + Math.random() * 4.0 * intensity);
      spawned++;
      if (spawned >= 3) break;
    }
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }

  private trackDisposable<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }
}
