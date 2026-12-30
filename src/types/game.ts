import type * as THREE from 'three';

export interface InputState {
  steer: number;        // -1.0 (full left) to +1.0 (full right)
  throttle: number;     // 0 to 1
  brake: number;        // 0 to 1 (also initiates drift when steering at speed)
  nitro: boolean;
}

export type SteeringMode = 'wheel' | 'arrows' | 'tilt';
export type WheelSide = 'left' | 'right';
export type ArrowLayout = 'grouped' | 'split';
export type RaceMode = 'race' | 'time_trial';
export type CameraMode = 'chase' | 'hood' | 'bumper';
export type GraphicsQuality = 'low' | 'medium' | 'high';

export interface ControlSettings {
  steeringMode: SteeringMode;
  wheelSide: WheelSide;
  arrowLayout: ArrowLayout;
  tiltSensitivity: number; // 0.5 to 2.0
  autoAccelerate: boolean;
  soundEnabled: boolean;
  masterVolume: number;    // 0.0 to 1.0
  cameraMode: CameraMode;
  graphicsQuality: GraphicsQuality;
  hapticsEnabled: boolean;
}

export const SETTINGS_STORAGE_KEY = 'atomicracer_settings';

export const DEFAULT_CONTROL_SETTINGS: ControlSettings = {
  steeringMode: 'wheel',
  wheelSide: 'left',
  arrowLayout: 'grouped',
  tiltSensitivity: 1.0,
  autoAccelerate: true,
  soundEnabled: true,
  masterVolume: 0.7,
  cameraMode: 'chase',
  graphicsQuality: 'medium',
  hapticsEnabled: true,
};

export interface CarSpecs {
  maxSpeed: number;      // km/h
  acceleration: number;  // m/s^2
  gripFactor: number;    // lateral grip and cornering stability
  brakingForce: number;  // m/s^2 deceleration and drift trigger strength
  nitroBoost: number;    // speed / accel multiplier
  nitroCapacity: number; // seconds of boost
}

export const STARTER_CAR_SPECS: CarSpecs = {
  maxSpeed: 210,
  acceleration: 14.5,
  gripFactor: 1.0,
  brakingForce: 26,
  nitroBoost: 1.35,
  nitroCapacity: 4.5,
};

export type CarTier = 1 | 2 | 3 | 4;

export interface ProceduralWheelSpec {
  frontZ: number;
  rearZ: number;
  frontHalfTrack: number;
  rearHalfTrack: number;
  frontRadius: number;
  rearRadius: number;
  frontWidth: number;
  rearWidth: number;
  bodyLiftY: number;
}

export interface CarDefinition {
  id: string;
  name: string;
  modelPath: string;
  tier: CarTier;
  price: number;
  specs: CarSpecs;
  rotationOffsetY?: number;
  stripMeshesMaxYBelow?: number;
  wheelMeshNames?: readonly string[];
  proceduralWheels?: ProceduralWheelSpec;
}

export interface UpgradeLevels {
  engine: number;
  turbo: number;
  tires: number;
  brakes: number;
  nitro: number;
}

export const DEFAULT_UPGRADE_LEVELS: UpgradeLevels = {
  engine: 0,
  turbo: 0,
  tires: 0,
  brakes: 0,
  nitro: 0,
};

export type AppMode = 'GARAGE' | 'RACE';

export type UpgradeCategory = 'engine' | 'turbo' | 'tires' | 'brakes' | 'nitro';

export interface PaintSwatch {
  id: string;
  name: string;
  hex: string;
  swatchColor: string;
  isMatte?: boolean;
}

export interface UnderglowSwatch {
  id: string;
  name: string;
  hex: string;
  price: number;
}

export type MilestoneId =
  | 'first_victory'
  | 'clean_lap'
  | 'drift_king'
  | 'speed_250'
  | 'speed_300'
  | 'ghost_buster'
  | 'world_tour'
  | 'maxed_out';

export interface MilestoneDefinition {
  id: MilestoneId;
  title: string;
  description: string;
  reward: number;
}

// Compact tuple: [lapTimeMs, progress, x, y, z, yaw, pitch, roll]
export type GhostKeyframe = [number, number, number, number, number, number, number, number];

export interface GhostRecording {
  trackId: string;
  carId: string;
  lapTimeMs: number;
  frames: GhostKeyframe[];
}

export type TrackId = 'nairobi' | 'tokyo' | 'monaco' | 'dubai';

export interface TrackTheme {
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  skyBottom: string;
  sunDirection: [number, number, number];
  sunColor: [number, number, number];
  sunIntensity: number;
  showStars: boolean;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  backgroundColor: string;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  keyLightColor: string;
  keyLightIntensity: number;
  rimLightColor: string;
  rimLightIntensity: number;
  exposure: number;
  asphaltBase: string;
  asphaltRoughness: number;
  asphaltMetalness: number;
  roadStyle?: 'highway' | 'city_street' | 'f1_street' | 'dubai_boulevard';
  laneColor: string;
  shoulderColor: string;
  barrierColor: string;
  neonBarrierColors?: [string, string];
  groundColor: string;
  groundPatchA: string;
  groundPatchB: string;
  groundIsHarbor?: boolean;
  lampEmissiveColor: string;
  bannerAccentA: string;
  bannerAccentB: string;
  landmarkType: 'kicc' | 'tokyo_tower' | 'monaco_harbor' | 'dubai_spire';
  buildingTint: string;
  buildingEmissive: string;
  buildingEmissiveIntensity: number;
  buildingHeightScale: number;
  buildingMinClearance: number;
  includeAcacias: boolean;
  includeCrane: boolean;
}

export interface TrackConfig {
  id: TrackId;
  name: string;
  subtitle: string;
  styleTag: string;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD' | 'EXPERT';
  unlockCost: number;
  payoutMultiplier: number;
  roadWidth: number;
  drivableHalfWidth: number;
  controlPoints: Array<[number, number, number]>;
  theme: TrackTheme;
}

export interface SaveData {
  cash: number;
  selectedCarId: string;
  ownedCarIds: string[];
  carUpgrades: Record<string, UpgradeLevels>;
  carPaints: Record<string, string>;
  carUnderglows: Record<string, string>;
  ownedUnderglowColors: string[];
  unlockedTrackIds: string[];
  selectedTrackId: TrackId;
  bestLapTimes: Record<string, number>;
  completedMilestoneIds: string[];
}

export const SAVE_STORAGE_KEY = 'atomicracer_save';

export type RaceState = 'COUNTDOWN' | 'RACING' | 'FINISHED';
export type CelebrationTier = 'gold' | 'podium' | 'finish';

export interface MinimapOpponent {
  id: string;
  x: number;
  z: number;
  heading: number;
  color: string;
}

export interface RaceResult {
  raceMode: RaceMode;
  trackName: string;
  payoutMultiplier: number;
  finalPosition: number;
  totalRaceTimeMs: number;
  bestLapTimeMs: number | null;
  driftSeconds: number;
  podiumReward: number;
  driftBonus: number;
  newRecordBonus: number;
  isNewRecord: boolean;
  totalEarned: number;
  newTotalCash: number;
}

export interface RaceSnapshot {
  raceMode: RaceMode;
  hasGhost: boolean;
  splitDeltaSec: number | null;
  trackName: string;
  state: RaceState;
  countdownValue: number;      // 3, 2, 1, or 0 during GO / racing
  showGoBanner: boolean;
  showFinalLapBanner: boolean;
  playerPosition: number;      // 1 to 4
  totalRacers: number;
  currentLap: number;          // 1 to totalLaps
  totalLaps: number;
  totalRaceTimeMs: number;
  currentLapTimeMs: number;
  bestLapTimeMs: number | null;
  totalDriftSeconds: number;
  cash: number;
  opponents: MinimapOpponent[];
  result: RaceResult | null;
  finishElapsedSec: number;
}

export interface TrackSample {
  t: number;
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  curvature: number;
}

export interface ClosestTrackPoint {
  point: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  lateralOffset: number;
  t: number;
  sampleIndex: number;
  curvature: number;
}

export interface MinimapData {
  points: Array<{ x: number; z: number }>;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  startPoint: { x: number; z: number; dx: number; dz: number };
}

export interface StartPose {
  position: THREE.Vector3;
  heading: number;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
}

export interface VehicleVisualState {
  position: THREE.Vector3;
  heading: number;
  wheelSpinDelta: number;
  steerAngle: number;
  lateralAccel: number;
  longitudinalAccel: number;
  braking: boolean;
  isNitroActive: boolean;
  wallImpactIntensity: number;
  wallImpactSide: number;
}

export interface VehicleTelemetry extends VehicleVisualState {
  speedKmh: number;
  speedMs: number;
  gear: number;
  rpmNormalized: number;
  nitroNormalized: number;
  isDrifting: boolean;
  driftAngle: number;
  trackProgress: number;
  lap: number;
  currentLapTimeMs: number;
  bestLapTimeMs: number | null;
  lastLapTimeMs: number | null;
}
