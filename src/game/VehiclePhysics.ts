import * as THREE from 'three';
import type { CarSpecs, InputState, StartPose, VehicleTelemetry } from '../types/game';
import type { TrackBuilder } from './TrackBuilder';

const KMH_TO_MS = 1 / 3.6;
const MS_TO_KMH = 3.6;
const WHEEL_RADIUS = 0.35;

export class VehiclePhysics {
  public specs: CarSpecs;
  private readonly track: TrackBuilder;

  private readonly position = new THREE.Vector3();
  private heading = 0; // Radians around +Y; 0 faces -Z
  private speedMs = 0;
  private driftAngle = 0;
  private currentSteerAngle = 0;
  private nitroRemaining: number;
  private nitroDepletedLock = false;
  private lastSampleIndex = 0;
  private prevTrackProgress = 0;
  private trackProgress = 0;
  private passedMidCheckpoint = false;

  private lap = 1;
  private currentLapTimeMs = 0;
  private lastLapTimeMs: number | null = null;
  private bestLapTimeMs: number | null = null;

  private isDrifting = false;
  private isNitroActive = false;
  private braking = false;
  private wallImpactIntensity = 0;
  private wallImpactSide = 0;
  private lateralAccel = 0;
  private longitudinalAccel = 0;
  private wheelSpinDelta = 0;

  private readonly gearRatios = [0, 0.19, 0.36, 0.53, 0.71, 0.87, 1.05];

  constructor(specs: CarSpecs, track: TrackBuilder) {
    this.specs = { ...specs };
    this.track = track;
    this.nitroRemaining = this.specs.nitroCapacity;
    this.reset();
  }

  public reset(): void {
    this.resetToPose(this.track.getStartPose());
  }

  public resetToPose(pose: StartPose): void {
    this.position.copy(pose.position);
    this.heading = pose.heading;
    this.speedMs = 0;
    this.driftAngle = 0;
    this.currentSteerAngle = 0;
    this.nitroRemaining = this.specs.nitroCapacity;
    this.nitroDepletedLock = false;
    const closest = this.track.getClosestTrackPoint(this.position);
    this.lastSampleIndex = closest.sampleIndex;
    this.prevTrackProgress = closest.t;
    this.trackProgress = closest.t;
    this.passedMidCheckpoint = false;
    this.lap = 1;
    this.currentLapTimeMs = 0;
    this.lastLapTimeMs = null;
    this.bestLapTimeMs = null;
    this.isDrifting = false;
    this.isNitroActive = false;
    this.braking = false;
    this.wallImpactIntensity = 0;
    this.wallImpactSide = 0;
    this.lateralAccel = 0;
    this.longitudinalAccel = 0;
    this.wheelSpinDelta = 0;
  }

  public applyCollisionImpulse(
    pushX: number,
    pushZ: number,
    speedMultiplier: number,
    impactIntensity: number,
    sideHint = 0
  ): void {
    this.position.x += pushX;
    this.position.z += pushZ;
    this.speedMs = Math.max(0, this.speedMs * speedMultiplier);
    this.wallImpactIntensity = Math.max(this.wallImpactIntensity, impactIntensity);
    if (sideHint !== 0) {
      this.wallImpactSide = sideHint;
    }

    // Re-clamp immediately against guardrails so car-to-car bumps never push a car off track
    const closest = this.track.getClosestTrackPoint(this.position, this.lastSampleIndex);
    this.lastSampleIndex = closest.sampleIndex;
    const maxLat = this.track.drivableHalfWidth - 0.92;
    if (Math.abs(closest.lateralOffset) > maxLat) {
      const side = Math.sign(closest.lateralOffset);
      this.position.x = closest.point.x + closest.right.x * side * maxLat;
      this.position.z = closest.point.z + closest.right.z * side * maxLat;
    }
    this.trackProgress = closest.t;
  }

  public setSpecs(nextSpecs: CarSpecs): void {
    this.specs = { ...nextSpecs };
    this.nitroRemaining = Math.min(this.nitroRemaining, this.specs.nitroCapacity);
  }

  public step(input: InputState, dt: number, movementLocked = false): void {
    if (movementLocked) {
      this.speedMs = 0;
      this.driftAngle = 0;
      this.isDrifting = false;
      this.isNitroActive = false;
      this.braking = input.brake > 0.08;
      this.wheelSpinDelta = 0;
      this.lateralAccel = 0;
      this.longitudinalAccel = 0;
      this.wallImpactIntensity = Math.max(0, this.wallImpactIntensity - dt * 5);
      const targetWheelAngle = input.steer * 0.44;
      this.currentSteerAngle = THREE.MathUtils.lerp(
        this.currentSteerAngle,
        targetWheelAngle,
        1 - Math.exp(-14 * dt)
      );
      return;
    }

    const prevSpeed = this.speedMs;
    this.wallImpactIntensity = Math.max(0, this.wallImpactIntensity - dt * 4.5);
    if (this.wallImpactIntensity <= 0.02) {
      this.wallImpactSide = 0;
    }

    const baseMaxMs = this.specs.maxSpeed * KMH_TO_MS;
    const speedKmh = this.speedMs * MS_TO_KMH;

    // Nitro consumption & anti-stutter lock when drained
    if (!input.nitro || this.nitroRemaining >= this.specs.nitroCapacity * 0.15) {
      this.nitroDepletedLock = false;
    }
    const wantsNitro =
      input.nitro && !this.nitroDepletedLock && this.nitroRemaining > 0.04 && input.throttle > 0.05;
    this.isNitroActive = wantsNitro;
    if (this.isNitroActive) {
      this.nitroRemaining = Math.max(0, this.nitroRemaining - dt);
      if (this.nitroRemaining <= 0.01) {
        this.nitroDepletedLock = true;
      }
    }

    const activeMaxMs = this.isNitroActive ? baseMaxMs * this.specs.nitroBoost : baseMaxMs;
    const accelMult = this.isNitroActive ? this.specs.nitroBoost * 1.15 : 1.0;

    // Drift trigger: holding Brake while steering above 60 km/h
    const steeringMag = Math.abs(input.steer);
    this.isDrifting = input.brake > 0.2 && steeringMag > 0.2 && speedKmh > 60;
    this.braking = input.brake > 0.08;

    // Longitudinal forces (arcade-sim torque curve + drag)
    let targetAccel = 0;
    if (input.throttle > 0.01) {
      const speedRatio = Math.min(1.0, this.speedMs / Math.max(activeMaxMs, 1));
      const torqueCurve = 1.0 - 0.56 * speedRatio * speedRatio;
      targetAccel += this.specs.acceleration * accelMult * input.throttle * torqueCurve;
    }

    if (input.brake > 0.01) {
      if (this.isDrifting) {
        // Maintain exciting corner speed while drifting instead of hard-stopping
        targetAccel -= this.specs.brakingForce * 0.28 * input.brake;
      } else {
        targetAccel -= this.specs.brakingForce * input.brake;
      }
    }

    // Gentle engine drag / rolling resistance
    const drag = 0.014 * this.speedMs * this.speedMs * 0.08 + (input.throttle < 0.05 ? 3.2 : 0.4);
    targetAccel -= drag;

    this.speedMs = THREE.MathUtils.clamp(this.speedMs + targetAccel * dt, 0, activeMaxMs);
    this.longitudinalAccel = (this.speedMs - prevSpeed) / Math.max(dt, 0.001);

    // Speed-sensitive steering (responsive at mid-speed, stable at 200+ km/h)
    const speedFactor = THREE.MathUtils.clamp(this.speedMs / 8, 0, 1);
    const highSpeedDamp = THREE.MathUtils.lerp(1.0, 0.56, THREE.MathUtils.clamp(speedKmh / 240, 0, 1));
    const maxTurnRate = 1.92 * Math.sqrt(Math.max(0.4, this.specs.gripFactor)) * highSpeedDamp;
    const driftTurnBoost = this.isDrifting ? 1.38 : 1.0;

    // Turning right (input.steer > 0) decreases heading around +Y
    const yawRate = -input.steer * maxTurnRate * driftTurnBoost * speedFactor;
    this.heading += yawRate * dt;

    // Visual & physical rear slip angle during drift
    const targetDriftAngle = this.isDrifting ? -input.steer * 0.36 : 0;
    const driftLerp = this.isDrifting ? 6.5 : 5.2 * this.specs.gripFactor;
    this.driftAngle = THREE.MathUtils.lerp(
      this.driftAngle,
      targetDriftAngle,
      1 - Math.exp(-driftLerp * dt)
    );

    // Passive nitro recharge when not boosting, accelerated while drifting
    if (!this.isNitroActive && this.nitroRemaining < this.specs.nitroCapacity) {
      const passiveRate = this.specs.nitroCapacity * 0.045;
      const driftBonusRate = this.isDrifting
        ? this.specs.nitroCapacity * 0.115 * (0.45 + 0.55 * steeringMag)
        : 0;
      this.nitroRemaining = Math.min(
        this.specs.nitroCapacity,
        this.nitroRemaining + (passiveRate + driftBonusRate) * dt
      );
    }

    // Visual front wheel steer angle (counter-steers slightly in deep drift)
    const targetWheelAngle = input.steer * 0.44 - this.driftAngle * 0.25;
    this.currentSteerAngle = THREE.MathUtils.lerp(
      this.currentSteerAngle,
      targetWheelAngle,
      1 - Math.exp(-14 * dt)
    );

    // Move along travel direction (heading lags visually behind nose during drift)
    const travelHeading = this.heading - this.driftAngle * 0.55;
    const fwdX = -Math.sin(travelHeading);
    const fwdZ = -Math.cos(travelHeading);

    this.position.x += fwdX * this.speedMs * dt;
    this.position.z += fwdZ * this.speedMs * dt;

    this.lateralAccel = -yawRate * this.speedMs;
    this.wheelSpinDelta = (this.speedMs * dt) / WHEEL_RADIUS;

    // Track projection, elevation lock & guardrail collision clamping
    const closest = this.track.getClosestTrackPoint(this.position, this.lastSampleIndex);
    this.lastSampleIndex = closest.sampleIndex;
    this.position.y = THREE.MathUtils.lerp(this.position.y, closest.point.y, 1 - Math.exp(-22 * dt));

    const maxLat = this.track.drivableHalfWidth - 0.92;
    if (Math.abs(closest.lateralOffset) > maxLat) {
      const side = Math.sign(closest.lateralOffset); // -1 left wall, +1 right wall
      const penetration = Math.abs(closest.lateralOffset) - maxLat;

      // Push car smoothly back inside the guardrail
      this.position.x = closest.point.x + closest.right.x * side * maxLat;
      this.position.z = closest.point.z + closest.right.z * side * maxLat;

      // Align heading smoothly toward track tangent so car slides along wall instead of sticking
      const tangentHeading = Math.atan2(-closest.tangent.x, -closest.tangent.z);
      const angleDiff = normalizeAngle(tangentHeading - this.heading);
      const intoWall = (side > 0 && angleDiff > 0) || (side < 0 && angleDiff < 0);

      if (intoWall) {
        const impactStrength = THREE.MathUtils.clamp(
          Math.abs(Math.sin(angleDiff)) * (this.speedMs / 35) + penetration * 0.25,
          0.15,
          1.0
        );
        this.heading += angleDiff * Math.min(1, 0.38 + dt * 6);
        this.speedMs *= Math.max(0.76, 1 - impactStrength * 0.14);
        this.driftAngle *= 0.65;
        this.wallImpactIntensity = Math.max(this.wallImpactIntensity, impactStrength);
        this.wallImpactSide = side;
      } else {
        this.speedMs *= 0.985;
        this.wallImpactIntensity = Math.max(this.wallImpactIntensity, 0.22);
        this.wallImpactSide = side;
      }
    }

    // Lap timer & checkpoint detection
    this.currentLapTimeMs += dt * 1000;
    this.prevTrackProgress = this.trackProgress;
    this.trackProgress = closest.t;

    if (this.trackProgress >= 0.4 && this.trackProgress <= 0.6) {
      this.passedMidCheckpoint = true;
    }

    if (this.passedMidCheckpoint && this.prevTrackProgress > 0.82 && this.trackProgress < 0.18) {
      this.passedMidCheckpoint = false;
      this.lastLapTimeMs = this.currentLapTimeMs;
      if (this.bestLapTimeMs === null || this.currentLapTimeMs < this.bestLapTimeMs) {
        this.bestLapTimeMs = this.currentLapTimeMs;
      }
      this.currentLapTimeMs = 0;
      this.lap += 1;
    }
  }

  public getTelemetry(): VehicleTelemetry {
    const speedKmh = this.speedMs * MS_TO_KMH;
    const normSpeed = THREE.MathUtils.clamp(speedKmh / Math.max(this.specs.maxSpeed, 1), 0, 1.35);

    let gear = 1;
    for (let g = 1; g <= 6; g++) {
      if (normSpeed >= this.gearRatios[g - 1]) {
        gear = g;
      }
    }
    const gMin = this.gearRatios[gear - 1];
    const gMax = this.gearRatios[gear];
    const rpmNormalized = THREE.MathUtils.clamp(
      (normSpeed - gMin) / Math.max(gMax - gMin, 0.08),
      0.16,
      1.0
    );

    return {
      speedKmh,
      speedMs: this.speedMs,
      gear,
      rpmNormalized: speedKmh < 2 ? 0.12 : rpmNormalized,
      nitroNormalized: THREE.MathUtils.clamp(this.nitroRemaining / Math.max(this.specs.nitroCapacity, 0.1), 0, 1),
      isNitroActive: this.isNitroActive,
      isDrifting: this.isDrifting,
      driftAngle: this.driftAngle,
      steerAngle: this.currentSteerAngle,
      wheelSpinDelta: this.wheelSpinDelta,
      braking: this.braking,
      wallImpactIntensity: this.wallImpactIntensity,
      wallImpactSide: this.wallImpactSide,
      lateralAccel: this.lateralAccel,
      longitudinalAccel: this.longitudinalAccel,
      position: this.position,
      heading: this.heading,
      trackProgress: this.trackProgress,
      lap: this.lap,
      currentLapTimeMs: this.currentLapTimeMs,
      bestLapTimeMs: this.bestLapTimeMs,
      lastLapTimeMs: this.lastLapTimeMs,
    };
  }
}

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
