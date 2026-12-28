import * as THREE from 'three';
import type { CarDefinition, StartPose, VehicleVisualState } from '../types/game';
import { CarVisual } from './CarLoader';
import type { TrackBuilder } from './TrackBuilder';

const KMH_TO_MS = 1 / 3.6;
const WHEEL_RADIUS = 0.35;

export interface NearbyCarInfo {
  id: string;
  position: THREE.Vector3;
  trackProgress: number;
  lateralOffset: number;
}

export interface AIRacerOptions {
  id: string;
  car: CarDefinition;
  tintHex?: string;
  minimapColor: string;
  track: TrackBuilder;
  skillMultiplier: number;      // ~0.94 to 1.03 for natural pack spread
  referenceMaxSpeedKmh: number; // anchored near player car so races stay competitive
  preferredLaneOffset: number;
}

export class AIRacer {
  public readonly id: string;
  public readonly name: string;
  public readonly minimapColor: string;
  public readonly visual: CarVisual;
  public readonly position = new THREE.Vector3();

  public heading = 0;
  public speedMs = 0;
  public trackProgress = 0;
  public lateralOffset = 0;

  private readonly track: TrackBuilder;
  private readonly baseMaxSpeedMs: number;
  private readonly baseAccel: number;
  private readonly gripFactor: number;
  private readonly preferredLaneOffset: number;

  private targetLaneOffset = 0;
  private currentLaneOffset = 0;
  private laneShiftTimer = 3.0;
  private lastSampleIndex = 0;

  private steerAngle = 0;
  private lateralAccel = 0;
  private longitudinalAccel = 0;
  private wheelSpinDelta = 0;
  private braking = false;
  private isNitroActive = false;
  private nitroTimer = 0;
  private nitroCooldown = 5.0;
  private wallImpactIntensity = 0;
  private wallImpactSide = 0;

  private readonly tempTarget = new THREE.Vector3();

  constructor(options: AIRacerOptions) {
    this.id = options.id;
    this.name = options.car.name;
    this.minimapColor = options.minimapColor;
    this.track = options.track;
    this.visual = new CarVisual(options.car, { tintHex: options.tintHex });

    // Anchor AI base pace close to player's car speed with subtle skill variation
    const blendedSpeedKmh = options.referenceMaxSpeedKmh * 0.88 + options.car.specs.maxSpeed * 0.12;
    this.baseMaxSpeedMs = blendedSpeedKmh * KMH_TO_MS * options.skillMultiplier;
    this.baseAccel = Math.max(12.2, options.car.specs.acceleration * 0.92);
    this.gripFactor = Math.max(1.0, options.car.specs.gripFactor);
    this.preferredLaneOffset = options.preferredLaneOffset;
    this.targetLaneOffset = options.preferredLaneOffset;
    this.currentLaneOffset = options.preferredLaneOffset;
  }

  public resetToPose(pose: StartPose): void {
    this.position.copy(pose.position);
    this.heading = pose.heading;
    this.speedMs = 0;
    this.steerAngle = 0;
    this.lateralAccel = 0;
    this.longitudinalAccel = 0;
    this.wheelSpinDelta = 0;
    this.braking = false;
    this.isNitroActive = false;
    this.nitroTimer = 0;
    this.nitroCooldown = 4.0 + Math.random() * 4.0;
    this.wallImpactIntensity = 0;
    this.wallImpactSide = 0;
    this.laneShiftTimer = 2.8 + Math.random() * 3.0;

    const closest = this.track.getClosestTrackPoint(this.position);
    this.lastSampleIndex = closest.sampleIndex;
    this.trackProgress = closest.t;
    this.lateralOffset = closest.lateralOffset;
    this.targetLaneOffset = this.preferredLaneOffset;
    this.currentLaneOffset = closest.lateralOffset;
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

    const closest = this.track.getClosestTrackPoint(this.position, this.lastSampleIndex);
    this.lastSampleIndex = closest.sampleIndex;
    const maxLat = this.track.drivableHalfWidth - 0.95;
    if (Math.abs(closest.lateralOffset) > maxLat) {
      const side = Math.sign(closest.lateralOffset);
      this.position.x = closest.point.x + closest.right.x * side * maxLat;
      this.position.z = closest.point.z + closest.right.z * side * maxLat;
      this.lateralOffset = side * maxLat;
    } else {
      this.lateralOffset = closest.lateralOffset;
    }
    this.trackProgress = closest.t;
  }

  public step(
    dt: number,
    movementLocked: boolean,
    playerTotalProgress: number,
    aiTotalProgress: number,
    nearbyCars: readonly NearbyCarInfo[]
  ): void {
    if (movementLocked) {
      this.speedMs = 0;
      this.wheelSpinDelta = 0;
      this.lateralAccel = 0;
      this.longitudinalAccel = 0;
      this.braking = false;
      this.isNitroActive = false;
      this.wallImpactIntensity = Math.max(0, this.wallImpactIntensity - dt * 5);
      return;
    }

    const prevSpeed = this.speedMs;
    this.wallImpactIntensity = Math.max(0, this.wallImpactIntensity - dt * 4.5);
    if (this.wallImpactIntensity <= 0.02) this.wallImpactSide = 0;

    const trackLen = this.track.getTrackLength();
    const maxLane = this.track.drivableHalfWidth - 2.1;

    // Periodically shift target lane to keep racing lines lively and overtake
    this.laneShiftTimer -= dt;
    if (this.laneShiftTimer <= 0) {
      this.laneShiftTimer = 3.2 + Math.random() * 3.4;
      this.targetLaneOffset = (Math.random() * 2 - 1) * maxLane;
    }

    // Simple obstacle avoidance: shift lateral target if a car is directly ahead
    for (const other of nearbyCars) {
      if (other.id === this.id) continue;
      let deltaT = other.trackProgress - this.trackProgress;
      if (deltaT < -0.5) deltaT += 1;
      if (deltaT > 0.5) deltaT -= 1;
      const aheadDist = deltaT * trackLen;
      if (aheadDist > 2.5 && aheadDist < 17 && Math.abs(other.lateralOffset - this.currentLaneOffset) < 2.3) {
        const shiftDir = other.lateralOffset > 0 ? -1 : 1;
        this.targetLaneOffset = THREE.MathUtils.clamp(other.lateralOffset + shiftDir * 3.1, -maxLane, maxLane);
        this.laneShiftTimer = Math.max(this.laneShiftTimer, 1.4);
        break;
      }
    }

    this.currentLaneOffset = THREE.MathUtils.lerp(
      this.currentLaneOffset,
      this.targetLaneOffset,
      1 - Math.exp(-1.9 * dt)
    );

    // Lookahead point along Nairobi Expressway spline
    const lookaheadDist = 17 + this.speedMs * 0.34;
    const lookaheadT = (this.trackProgress + lookaheadDist / trackLen) % 1;
    const targetSample = this.track.getSampleAtProgress(lookaheadT);
    this.tempTarget
      .copy(targetSample.position)
      .addScaledVector(targetSample.right, this.currentLaneOffset);

    const toTargetX = this.tempTarget.x - this.position.x;
    const toTargetZ = this.tempTarget.z - this.position.z;
    const desiredHeading = Math.atan2(-toTargetX, -toTargetZ);
    const headingError = normalizeAngle(desiredHeading - this.heading);

    // Smooth steering toward lookahead point
    const steerNorm = THREE.MathUtils.clamp(-headingError * 1.85, -1, 1);
    const speedFactor = THREE.MathUtils.clamp(this.speedMs / 7.5, 0.25, 1);
    const maxTurnRate = 2.05 * Math.sqrt(this.gripFactor);
    const yawRate = -steerNorm * maxTurnRate * speedFactor;
    this.heading += yawRate * dt;

    this.steerAngle = THREE.MathUtils.lerp(
      this.steerAngle,
      steerNorm * 0.4,
      1 - Math.exp(-10 * dt)
    );

    // Inspect upcoming curvature to brake naturally before sharp bends
    const cur1 = Math.abs(this.track.getSampleAtProgress((this.trackProgress + 16 / trackLen) % 1).curvature);
    const cur2 = Math.abs(this.track.getSampleAtProgress((this.trackProgress + 38 / trackLen) % 1).curvature);
    const cur3 = Math.abs(this.track.getSampleAtProgress((this.trackProgress + 62 / trackLen) % 1).curvature);
    const maxCurvature = Math.max(cur1, cur2, cur3 * 0.85);

    const cornerFactor = THREE.MathUtils.clamp(1.0 - Math.max(0, maxCurvature - 0.032) * 3.4, 0.56, 1.0);

    // Fair rubber-banding capped strictly to ±12%
    const progressGap = playerTotalProgress - aiTotalProgress;
    const rubberBand = THREE.MathUtils.clamp(1.0 + progressGap * 0.45, 0.88, 1.12);

    // Occasional straightaway nitro burst when slightly behind player
    this.nitroCooldown = Math.max(0, this.nitroCooldown - dt);
    if (this.nitroTimer > 0) {
      this.nitroTimer = Math.max(0, this.nitroTimer - dt);
      if (maxCurvature > 0.06) this.nitroTimer = 0;
    } else if (
      this.nitroCooldown <= 0 &&
      progressGap > 0.025 &&
      maxCurvature < 0.03 &&
      this.speedMs > 28
    ) {
      this.nitroTimer = 1.6 + Math.random() * 0.9;
      this.nitroCooldown = 7.5 + Math.random() * 4.0;
    }
    this.isNitroActive = this.nitroTimer > 0;

    const targetSpeedMs =
      this.baseMaxSpeedMs * cornerFactor * rubberBand * (this.isNitroActive ? 1.12 : 1.0);

    if (this.speedMs < targetSpeedMs) {
      const accelBoost = this.isNitroActive ? 1.25 : 1.0;
      const speedRatio = Math.min(1, this.speedMs / Math.max(targetSpeedMs, 1));
      const accel = this.baseAccel * accelBoost * (1.0 - 0.48 * speedRatio * speedRatio);
      this.speedMs = Math.min(targetSpeedMs, this.speedMs + accel * dt);
      this.braking = false;
    } else {
      const decel = Math.max(10, (this.speedMs - targetSpeedMs) * 2.6);
      this.speedMs = Math.max(targetSpeedMs, this.speedMs - decel * dt);
      this.braking = this.speedMs - targetSpeedMs > 3.2;
    }

    this.longitudinalAccel = (this.speedMs - prevSpeed) / Math.max(dt, 0.001);
    this.lateralAccel = -yawRate * this.speedMs;
    this.wheelSpinDelta = (this.speedMs * dt) / WHEEL_RADIUS;

    // Move along heading
    this.position.x += -Math.sin(this.heading) * this.speedMs * dt;
    this.position.z += -Math.cos(this.heading) * this.speedMs * dt;

    // Track elevation & guardrail clamping
    const closest = this.track.getClosestTrackPoint(this.position, this.lastSampleIndex);
    this.lastSampleIndex = closest.sampleIndex;
    this.position.y = THREE.MathUtils.lerp(this.position.y, closest.point.y, 1 - Math.exp(-22 * dt));
    this.trackProgress = closest.t;

    const maxLat = this.track.drivableHalfWidth - 0.95;
    if (Math.abs(closest.lateralOffset) > maxLat) {
      const side = Math.sign(closest.lateralOffset);
      this.position.x = closest.point.x + closest.right.x * side * maxLat;
      this.position.z = closest.point.z + closest.right.z * side * maxLat;
      this.lateralOffset = side * maxLat;
      const tangentHeading = Math.atan2(-closest.tangent.x, -closest.tangent.z);
      this.heading += normalizeAngle(tangentHeading - this.heading) * 0.4;
      this.speedMs *= 0.94;
      this.wallImpactIntensity = Math.max(this.wallImpactIntensity, 0.35);
      this.wallImpactSide = side;
    } else {
      this.lateralOffset = closest.lateralOffset;
    }
  }

  public updateVisual(dt: number): void {
    const state: VehicleVisualState = {
      position: this.position,
      heading: this.heading,
      wheelSpinDelta: this.wheelSpinDelta,
      steerAngle: this.steerAngle,
      lateralAccel: this.lateralAccel,
      longitudinalAccel: this.longitudinalAccel,
      braking: this.braking,
      isNitroActive: this.isNitroActive,
      wallImpactIntensity: this.wallImpactIntensity,
      wallImpactSide: this.wallImpactSide,
    };
    this.visual.update(state, dt);
  }

  public dispose(): void {
    this.visual.dispose();
  }
}

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
