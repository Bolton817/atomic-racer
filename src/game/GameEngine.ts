import * as THREE from 'three';
import { getCarById, selectOpponentCars } from '../data/carCatalog';
import { getTrackById } from '../data/trackCatalog';
import type {
  CameraMode,
  CarSpecs,
  CelebrationTier,
  GraphicsQuality,
  MinimapData,
  RaceMode,
  RaceSnapshot,
  TrackConfig,
  TrackId,
  VehicleTelemetry,
} from '../types/game';
import { AIRacer, type NearbyCarInfo } from './AIRacer';
import { CarVisual } from './CarLoader';
import { EffectsManager } from './EffectsManager';
import { GhostManager } from './GhostManager';
import {
  applyDirectionalShadowQuality,
  applyRendererGraphics,
  getGraphicsPreset,
} from './GraphicsConfig';
import type { HapticsManager } from './HapticsManager';
import type { InputManager } from './InputManager';
import { RaceManager } from './RaceManager';
import type { SaveManager } from './SaveManager';
import type { SoundManager } from './SoundManager';
import { clearPropCache } from './PropLoader';
import { SteeringWheelOverlay, type WheelOverlayState } from './SteeringWheelOverlay';
import { TrackBuilder } from './TrackBuilder';
import { getEffectiveSpecs } from './UpgradeSystem';
import { VehiclePhysics } from './VehiclePhysics';

const FIXED_DT = 1 / 60;
const MAX_FRAME_DT = 0.05;
const BASE_FOV = 62;
const NITRO_FOV = 76;
const AI_OPPONENT_COUNT = 8;
const AI_COLORS = [
  '#38bdf8',
  '#f59e0b',
  '#a855f7',
  '#22c55e',
  '#f43f5e',
  '#14b8a6',
  '#eab308',
  '#fb923c',
];

export interface FrameState {
  telemetry: VehicleTelemetry;
  race: RaceSnapshot;
  rendered: boolean;
}

interface CollisionBody {
  id: string;
  x: number;
  z: number;
  heading: number;
  isPlayer: boolean;
  ai?: AIRacer;
}

export class GameEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly input: InputManager;
  private readonly saveManager: SaveManager;
  private readonly sound: SoundManager;
  private readonly haptics: HapticsManager;
  private readonly effects: EffectsManager;
  private readonly ghostManager: GhostManager;
  private readonly steeringWheelOverlay = new SteeringWheelOverlay();

  private graphicsQuality: GraphicsQuality = 'medium';
  private lastGearForHaptics = 1;
  private wasNitroForHaptics = false;

  private trackConfig: TrackConfig;
  private currentTrackId: TrackId;
  private raceMode: RaceMode = 'race';
  private track: TrackBuilder;
  private playerVisual: CarVisual;
  private currentPlayerCarId: string;
  private currentTurboLevel = 0;
  private physics: VehiclePhysics;
  private readonly aiRacers: AIRacer[] = [];
  private readonly raceManager: RaceManager;

  private readonly camPosition = new THREE.Vector3();
  private readonly camLookAt = new THREE.Vector3();
  private readonly desiredCamPos = new THREE.Vector3();
  private readonly desiredLookAt = new THREE.Vector3();
  private readonly camOffset = new THREE.Vector3();
  private readonly nearbyCarsBuffer: NearbyCarInfo[] = [];
  private readonly collisionBodies: CollisionBody[] = [];
  private playerLastSampleIndex = -1;

  private accumulator = 0;
  private paused = false;
  private finishedCoastSettled = false;
  private finishCelebrationTimer = 0;
  private finishCelebrationTriggered = false;
  private finishSecondBurstFired = false;
  private finishTier: CelebrationTier = 'finish';
  private finishHapticTimer: number | null = null;
  private currentFov = BASE_FOV;
  private shakeClock = 0;
  private lastCountdownBeepValue = -1;
  private lastGoBeepPlayed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    input: InputManager,
    saveManager: SaveManager,
    sound: SoundManager,
    haptics: HapticsManager
  ) {
    this.input = input;
    this.saveManager = saveManager;
    this.sound = sound;
    this.haptics = haptics;
    this.renderer = renderer;
    this.graphicsQuality = this.input.getSettings().graphicsQuality;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      BASE_FOV,
      window.innerWidth / Math.max(window.innerHeight, 1),
      0.25,
      2600
    );

    this.hemiLight = new THREE.HemisphereLight('#ffd8a8', '#3c3028', 0.95);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#ffba70', 2.25);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 220;
    const shadowBound = 46;
    this.sunLight.shadow.camera.left = -shadowBound;
    this.sunLight.shadow.camera.right = shadowBound;
    this.sunLight.shadow.camera.top = shadowBound;
    this.sunLight.shadow.camera.bottom = -shadowBound;
    this.sunLight.shadow.bias = -0.0008;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight('#7dd3fc', 0.55);
    this.rimLight.position.set(80, 60, 120);
    this.scene.add(this.rimLight);

    this.effects = new EffectsManager(this.scene);
    this.ghostManager = new GhostManager(this.scene);

    this.trackConfig = getTrackById(this.saveManager.getSelectedTrackId());
    this.currentTrackId = this.trackConfig.id;
    const maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.track = new TrackBuilder(this.trackConfig, maxAnisotropy);
    this.scene.add(this.track.group);
    this.applyThemeEnvironment(this.trackConfig);

    const selectedCar = getCarById(this.saveManager.getSelectedCarId());
    this.currentPlayerCarId = selectedCar.id;
    const upgrades = this.saveManager.getUpgradesForCar(selectedCar.id);
    this.currentTurboLevel = upgrades.turbo;
    const effectiveSpecs = getEffectiveSpecs(selectedCar, upgrades);
    this.playerVisual = new CarVisual(selectedCar, {
      paintHex: this.saveManager.getPaintForCar(selectedCar.id),
      underglowHex: this.saveManager.getUnderglowForCar(selectedCar.id),
      enableUnderglowLight: true,
    });
    this.scene.add(this.playerVisual.root);

    this.physics = new VehiclePhysics(effectiveSpecs, this.track);
    this.rebuildAiRacers(selectedCar.id, selectedCar.specs.maxSpeed);
    this.raceManager = new RaceManager(this.trackConfig, this.saveManager);
    this.raceManager.setLapCompleteListener((info) => {
      if (this.raceMode === 'time_trial') {
        this.ghostManager.commitLapIfBest(
          this.currentPlayerCarId,
          info.lapTimeMs,
          info.previousBestLapMs
        );
      }
    });
  }

  public applyGraphicsQuality(quality: GraphicsQuality): void {
    this.graphicsQuality = quality;
    const preset = getGraphicsPreset(quality);

    applyRendererGraphics(this.renderer, preset, window.innerWidth, window.innerHeight);
    applyDirectionalShadowQuality(this.sunLight, preset);

    this.camera.far = preset.cameraFar;
    this.camera.updateProjectionMatrix();

    const theme = this.trackConfig.theme;
    this.scene.fog = new THREE.Fog(
      theme.fogColor,
      theme.fogNear * preset.fogNearScale,
      theme.fogFar * preset.fogFarScale
    );

    this.track.setShadowQuality(preset.shadowsEnabled);
    this.effects.setSmokeEnabled(preset.smokeEnabled);
    this.playerVisual.setUnderglowLightEnabled(preset.underglowLightEnabled);
    if (this.paused || this.finishedCoastSettled) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public setRaceMode(mode: RaceMode): void {
    this.raceMode = mode;
    this.raceManager.setRaceMode(mode);
  }

  public activate(mode: RaceMode): void {
    this.setRaceMode(mode);
    this.syncPlayerAndTrack();
    this.applyThemeEnvironment(this.trackConfig);
    this.camera.aspect = window.innerWidth / Math.max(window.innerHeight, 1);
    this.applyGraphicsQuality(this.input.getSettings().graphicsQuality);
    this.setPaused(false);
    this.restartRace();
  }

  public getTrackTitle(): string {
    return this.trackConfig.subtitle;
  }

  public getMinimapData(): MinimapData {
    return this.track.getMinimapData();
  }

  public getTelemetry(): VehicleTelemetry {
    return this.physics.getTelemetry();
  }

  public getRaceSnapshot(): RaceSnapshot {
    return this.raceManager.getSnapshot();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.accumulator = 0;
      this.input.clearAllActiveInputs();
      this.sound.silenceContinuous();
    }
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public setCarSpecs(specs: CarSpecs): void {
    this.physics.setSpecs(specs);
  }

  public restartRace(): void {
    const isTT = this.raceMode === 'time_trial';
    for (let i = 0; i < this.aiRacers.length; i++) {
      this.aiRacers[i].visual.root.visible = !isTT;
      if (!isTT) {
        this.aiRacers[i].resetToPose(this.track.getGridPose(i));
        this.aiRacers[i].updateVisual(FIXED_DT);
      }
    }

    // Solo Time Trial places player at P1 slot; Race places player at the back of the grid (P9)
    const playerPose = this.track.getGridPose(isTT ? 0 : this.aiRacers.length);
    this.physics.resetToPose(playerPose);
    const initial = this.physics.getTelemetry();
    this.playerVisual.update(initial, FIXED_DT);
    this.effects.clear();

    const selectedCar = getCarById(this.currentPlayerCarId);
    void this.ghostManager.prepareForRun(this.currentTrackId, selectedCar, isTT);

    this.raceManager.reset(initial.trackProgress, this.aiRacers, isTT && this.ghostManager.hasGhost());
    this.input.clearAllActiveInputs();
    this.accumulator = 0;
    this.playerLastSampleIndex = -1;
    this.finishedCoastSettled = false;
    this.finishCelebrationTimer = 0;
    this.finishCelebrationTriggered = false;
    this.finishSecondBurstFired = false;
    this.finishTier = 'finish';
    if (this.finishHapticTimer !== null) {
      window.clearTimeout(this.finishHapticTimer);
      this.finishHapticTimer = null;
    }
    this.lastCountdownBeepValue = -1;
    this.lastGoBeepPlayed = false;
    this.lastGearForHaptics = 1;
    this.wasNitroForHaptics = false;

    this.currentFov = BASE_FOV;
    this.camera.fov = BASE_FOV;
    this.camera.updateProjectionMatrix();
    this.snapCamera(initial);
    this.updateShadowTarget(initial.position);
  }

  public resize(width: number, height: number): void {
    const safeH = Math.max(height, 1);
    const preset = getGraphicsPreset(this.graphicsQuality);
    this.camera.aspect = width / safeH;
    this.camera.far = preset.cameraFar;
    this.camera.updateProjectionMatrix();
    applyRendererGraphics(this.renderer, preset, width, safeH);
    if (this.paused || this.finishedCoastSettled) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public renderWheelOverlay(state: WheelOverlayState): void {
    this.steeringWheelOverlay.render(this.renderer, state);
  }

  public tick(frameDt: number): FrameState {
    const clampedDt = Math.min(Math.max(frameDt, 0), MAX_FRAME_DT);
    const isTT = this.raceMode === 'time_trial';
    const cameraMode = this.input.getSettings().cameraMode;

    if (this.paused || this.finishedCoastSettled) {
      this.sound.silenceContinuous();
      return {
        telemetry: this.physics.getTelemetry(),
        race: this.raceManager.getSnapshot(),
        rendered: false,
      };
    }

    if (!this.paused) {
      this.accumulator += clampedDt;
      let throttleActive = false;

      while (this.accumulator >= FIXED_DT) {
        const locked = this.raceManager.isMovementLocked();
        const finished = this.raceManager.isFinished();

        const rawInput = this.input.update(FIXED_DT);
        throttleActive = !finished && rawInput.throttle > 0.05;
        const stepInput = finished
          ? this.computeFinishCruiseInput(this.physics.getTelemetry())
          : rawInput;

        const prevImpact = this.physics.getTelemetry().wallImpactIntensity;
        this.physics.step(stepInput, FIXED_DT, locked);
        const playerTelemetry = this.physics.getTelemetry();

        if (playerTelemetry.wallImpactIntensity > prevImpact + 0.1) {
          this.sound.playCollisionThud(playerTelemetry.wallImpactIntensity);
          this.haptics.impactHeavy();
          this.raceManager.markPlayerCollision();
        }

        // Haptics: light pulse on gear upshift, medium pulse on nitro ignition
        if (!locked && !finished) {
          if (playerTelemetry.gear > this.lastGearForHaptics && playerTelemetry.speedKmh > 30) {
            this.haptics.impactLight();
          }
          if (playerTelemetry.isNitroActive && !this.wasNitroForHaptics) {
            this.haptics.impactMedium();
          }
        }
        this.lastGearForHaptics = playerTelemetry.gear;
        this.wasNitroForHaptics = playerTelemetry.isNitroActive;

        // Speed milestones
        if (!locked && playerTelemetry.speedKmh >= 250) {
          this.saveManager.completeMilestone('speed_250');
        }
        if (!locked && playerTelemetry.speedKmh >= 300) {
          this.saveManager.completeMilestone('speed_300');
        }

        if (!isTT) {
          const playerClosest = this.track.getClosestTrackPoint(
            playerTelemetry.position,
            this.playerLastSampleIndex >= 0 ? this.playerLastSampleIndex : undefined,
            12
          );
          this.playerLastSampleIndex = playerClosest.sampleIndex;

          const needed = 1 + this.aiRacers.length;
          while (this.nearbyCarsBuffer.length < needed) {
            this.nearbyCarsBuffer.push({
              id: '',
              position: playerTelemetry.position,
              trackProgress: 0,
              lateralOffset: 0,
            });
          }
          this.nearbyCarsBuffer.length = needed;

          const playerEntry = this.nearbyCarsBuffer[0];
          playerEntry.id = 'player';
          playerEntry.position = playerTelemetry.position;
          playerEntry.trackProgress = playerTelemetry.trackProgress;
          playerEntry.lateralOffset = playerClosest.lateralOffset;

          for (let i = 0; i < this.aiRacers.length; i++) {
            const ai = this.aiRacers[i];
            const entry = this.nearbyCarsBuffer[i + 1];
            entry.id = ai.id;
            entry.position = ai.position;
            entry.trackProgress = ai.trackProgress;
            entry.lateralOffset = ai.lateralOffset;
          }

          const playerTotalProgress = this.raceManager.getTotalProgress('player');
          for (const ai of this.aiRacers) {
            const aiTotalProgress = this.raceManager.getTotalProgress(ai.id);
            ai.step(FIXED_DT, locked, playerTotalProgress, aiTotalProgress, this.nearbyCarsBuffer);
          }

          if (!locked) {
            this.resolveCarCollisions();
          }
        }

        // Ghost recording & live split delta in Time Trial
        if (isTT && this.raceManager.isPlayerOnActiveLap()) {
          const lapMs = this.raceManager.getCurrentLapTimeMs();
          this.ghostManager.recordSample(
            lapMs,
            playerTelemetry.trackProgress,
            playerTelemetry.position,
            playerTelemetry.heading,
            this.playerVisual.getChassisPitch(),
            this.playerVisual.getChassisRoll()
          );
          const delta = this.ghostManager.computeSplitDeltaSec(lapMs, playerTelemetry.trackProgress);
          this.raceManager.setGhostFeedback(this.ghostManager.hasGhost(), delta);
        } else if (isTT) {
          this.raceManager.setGhostFeedback(this.ghostManager.hasGhost(), null);
        }

        const snap = this.raceManager.update(FIXED_DT, this.physics.getTelemetry(), this.aiRacers);

        if (
          snap.state === 'COUNTDOWN' &&
          snap.countdownValue > 0 &&
          snap.countdownValue !== this.lastCountdownBeepValue
        ) {
          this.lastCountdownBeepValue = snap.countdownValue;
          this.sound.playCountdownBeep(false);
        } else if (snap.state === 'RACING' && snap.showGoBanner && !this.lastGoBeepPlayed) {
          this.lastGoBeepPlayed = true;
          this.sound.playCountdownBeep(true);
          this.haptics.impactMedium();
        }

        this.accumulator -= FIXED_DT;
      }

      const telemetry = this.physics.getTelemetry();
      const race = this.raceManager.getSnapshot();
      const isFinished = race.state === 'FINISHED';

      // Trigger celebratory finish sequence on the exact transition frame
      if (isFinished && race.result && !this.finishCelebrationTriggered) {
        this.finishCelebrationTriggered = true;
        this.finishCelebrationTimer = 0;
        this.finishSecondBurstFired = false;
        const res = race.result;
        if (
          (res.raceMode === 'race' && res.finalPosition === 1) ||
          (res.raceMode === 'time_trial' && res.isNewRecord)
        ) {
          this.finishTier = 'gold';
        } else if (res.raceMode === 'race' && res.finalPosition <= 3) {
          this.finishTier = 'podium';
        } else {
          this.finishTier = 'finish';
        }
        this.sound.playFinishFanfare(this.finishTier);
        this.effects.triggerCelebrationBurst(telemetry.position, this.finishTier);
        this.haptics.impactMedium();
        if (this.finishTier === 'gold') {
          this.finishHapticTimer = window.setTimeout(() => {
            this.finishHapticTimer = null;
            this.haptics.impactLight();
          }, 220);
        }
      }

      if (isFinished) {
        this.finishCelebrationTimer += clampedDt;
        if (
          !this.finishSecondBurstFired &&
          (this.finishTier === 'gold' || this.finishTier === 'podium') &&
          this.finishCelebrationTimer >= 0.75
        ) {
          this.finishSecondBurstFired = true;
          this.effects.triggerCelebrationBurst(telemetry.position, this.finishTier);
        }
      }

      // Always show the car during the finish celebration (even if player raced in bumper view)
      this.playerVisual.root.visible = isFinished || cameraMode !== 'bumper';
      this.playerVisual.update(telemetry, clampedDt);

      if (!isTT) {
        for (const ai of this.aiRacers) {
          ai.updateVisual(clampedDt);
        }
      } else {
        this.ghostManager.updatePlayback(
          race.currentLapTimeMs,
          this.raceManager.isPlayerOnActiveLap()
        );
      }

      if (race.state !== 'COUNTDOWN') {
        this.effects.update(telemetry, clampedDt);
      }

      if (isFinished && this.finishCelebrationTimer > 3.0) {
        this.sound.silenceContinuous();
      } else {
        this.sound.updateRaceAudio(
          telemetry,
          race.state,
          this.paused,
          this.currentTurboLevel,
          throttleActive,
          clampedDt
        );
      }

      this.updateCamera(telemetry, cameraMode, clampedDt, isFinished);
      this.updateShadowTarget(telemetry.position);
      this.renderer.render(this.scene, this.camera);

      return { telemetry, race, rendered: true };
    }

    this.sound.silenceContinuous();
    return {
      telemetry: this.physics.getTelemetry(),
      race: this.raceManager.getSnapshot(),
      rendered: false,
    };
  }

  private syncPlayerAndTrack(): void {
    const selectedTrack = getTrackById(this.saveManager.getSelectedTrackId());
    const selectedCar = getCarById(this.saveManager.getSelectedCarId());
    const upgrades = this.saveManager.getUpgradesForCar(selectedCar.id);
    this.currentTurboLevel = upgrades.turbo;
    const effectiveSpecs = getEffectiveSpecs(selectedCar, upgrades);
    const savedPaint = this.saveManager.getPaintForCar(selectedCar.id);
    const savedUnderglow = this.saveManager.getUnderglowForCar(selectedCar.id);

    const trackChanged = selectedTrack.id !== this.currentTrackId;
    if (trackChanged) {
      this.scene.remove(this.track.group);
      this.track.dispose();
      clearPropCache();

      this.trackConfig = selectedTrack;
      this.currentTrackId = selectedTrack.id;
      const maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();
      this.track = new TrackBuilder(this.trackConfig, maxAnisotropy);
      this.scene.add(this.track.group);

      this.physics = new VehiclePhysics(effectiveSpecs, this.track);
      this.playerLastSampleIndex = -1;
      this.raceManager.setTrack(this.trackConfig);
    } else {
      this.physics.setSpecs(effectiveSpecs);
    }

    const carChanged = selectedCar.id !== this.currentPlayerCarId;
    if (carChanged) {
      this.scene.remove(this.playerVisual.root);
      this.playerVisual.dispose();
      this.currentPlayerCarId = selectedCar.id;
      this.playerVisual = new CarVisual(selectedCar, {
        paintHex: savedPaint,
        underglowHex: savedUnderglow,
        enableUnderglowLight: true,
      });
      this.scene.add(this.playerVisual.root);
    } else {
      this.playerVisual.setPaint(savedPaint);
      this.playerVisual.setUnderglow(savedUnderglow);
    }

    if (trackChanged || carChanged) {
      this.rebuildAiRacers(selectedCar.id, selectedCar.specs.maxSpeed);
    }
  }

  private applyThemeEnvironment(config: TrackConfig): void {
    const theme = config.theme;
    const preset = getGraphicsPreset(this.graphicsQuality);
    this.scene.background = new THREE.Color(theme.backgroundColor);
    this.scene.fog = new THREE.Fog(
      theme.fogColor,
      theme.fogNear * preset.fogNearScale,
      theme.fogFar * preset.fogFarScale
    );
    this.hemiLight.color.set(theme.hemiSky);
    this.hemiLight.groundColor.set(theme.hemiGround);
    this.hemiLight.intensity = theme.hemiIntensity;
    this.sunLight.color.set(theme.keyLightColor);
    this.sunLight.intensity = theme.keyLightIntensity;
    this.rimLight.color.set(theme.rimLightColor);
    this.rimLight.intensity = theme.rimLightIntensity;
    this.renderer.toneMappingExposure = theme.exposure;
  }

  private rebuildAiRacers(playerCarId: string, referenceMaxSpeedKmh: number): void {
    for (const ai of this.aiRacers) {
      this.scene.remove(ai.visual.root);
      ai.dispose();
    }
    this.aiRacers.length = 0;

    const opponentSelections = selectOpponentCars(playerCarId, AI_OPPONENT_COUNT);
    const skillProfiles = [1.03, 1.01, 0.995, 0.98, 0.965, 0.95, 0.935, 0.92];

    for (let i = 0; i < opponentSelections.length; i++) {
      const sel = opponentSelections[i];
      const ai = new AIRacer({
        id: `ai_${i + 1}`,
        car: sel.car,
        tintHex: sel.tintHex,
        minimapColor: AI_COLORS[i % AI_COLORS.length],
        track: this.track,
        skillMultiplier: skillProfiles[i % skillProfiles.length],
        referenceMaxSpeedKmh,
        preferredLaneOffset: i % 2 === 0 ? -2.6 : 2.6,
      });
      this.aiRacers.push(ai);
      this.scene.add(ai.visual.root);
    }
  }

  private resolveCarCollisions(): void {
    const pTel = this.physics.getTelemetry();
    const needed = 1 + this.aiRacers.length;
    while (this.collisionBodies.length < needed) {
      this.collisionBodies.push({
        id: '',
        x: 0,
        z: 0,
        heading: 0,
        isPlayer: false,
      });
    }
    this.collisionBodies.length = needed;

    const pBody = this.collisionBodies[0];
    pBody.id = 'player';
    pBody.x = pTel.position.x;
    pBody.z = pTel.position.z;
    pBody.heading = pTel.heading;
    pBody.isPlayer = true;
    pBody.ai = undefined;

    for (let i = 0; i < this.aiRacers.length; i++) {
      const ai = this.aiRacers[i];
      const body = this.collisionBodies[i + 1];
      body.id = ai.id;
      body.x = ai.position.x;
      body.z = ai.position.z;
      body.heading = ai.heading;
      body.isPlayer = false;
      body.ai = ai;
    }

    const bodies = this.collisionBodies;
    const circleOffset = 1.08;
    const radius = 0.98;
    const minDist = radius * 2;
    const minDistSq = minDist * minDist;

    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i];
        const b = bodies[j];

        const cx = b.x - a.x;
        const cz = b.z - a.z;
        if (cx * cx + cz * cz > 25) continue;

        const aFx = -Math.sin(a.heading) * circleOffset;
        const aFz = -Math.cos(a.heading) * circleOffset;
        const bFx = -Math.sin(b.heading) * circleOffset;
        const bFz = -Math.cos(b.heading) * circleOffset;

        const a0x = a.x + aFx;
        const a0z = a.z + aFz;
        const a1x = a.x - aFx;
        const a1z = a.z - aFz;
        const b0x = b.x + bFx;
        const b0z = b.z + bFz;
        const b1x = b.x - bFx;
        const b1z = b.z - bFz;

        let maxOverlap = 0;
        let sepNx = 0;
        let sepNz = 0;

        for (let aiIdx = 0; aiIdx < 2; aiIdx++) {
          const ax = aiIdx === 0 ? a0x : a1x;
          const az = aiIdx === 0 ? a0z : a1z;
          for (let biIdx = 0; biIdx < 2; biIdx++) {
            const bx = biIdx === 0 ? b0x : b1x;
            const bz = biIdx === 0 ? b0z : b1z;
            const dx = bx - ax;
            const dz = bz - az;
            const dSq = dx * dx + dz * dz;
            if (dSq < minDistSq) {
              const dist = Math.sqrt(dSq);
              const overlap = minDist - dist;
              if (overlap > maxOverlap) {
                maxOverlap = overlap;
                if (dist > 0.001) {
                  sepNx = dx / dist;
                  sepNz = dz / dist;
                } else {
                  sepNx = 1;
                  sepNz = 0;
                }
              }
            }
          }
        }

        if (maxOverlap <= 0.001) continue;

        const halfPush = Math.min(maxOverlap * 0.55, 0.45);
        const pushX = sepNx * halfPush;
        const pushZ = sepNz * halfPush;
        const impact = THREE.MathUtils.clamp(maxOverlap * 0.65, 0.2, 0.85);
        const speedDamp = 0.965;

        if (a.isPlayer) {
          const rightX = Math.cos(a.heading);
          const rightZ = -Math.sin(a.heading);
          const sideA = Math.sign(sepNx * rightX + sepNz * rightZ) || 1;
          this.physics.applyCollisionImpulse(-pushX, -pushZ, speedDamp, impact, sideA);
          this.sound.playCollisionThud(impact);
          this.haptics.impactHeavy();
          this.raceManager.markPlayerCollision();
        } else if (a.ai) {
          a.ai.applyCollisionImpulse(-pushX, -pushZ, speedDamp, impact);
        }

        if (b.isPlayer) {
          const rightX = Math.cos(b.heading);
          const rightZ = -Math.sin(b.heading);
          const sideB = Math.sign(-sepNx * rightX - sepNz * rightZ) || 1;
          this.physics.applyCollisionImpulse(pushX, pushZ, speedDamp, impact, sideB);
          this.sound.playCollisionThud(impact);
          this.haptics.impactHeavy();
          this.raceManager.markPlayerCollision();
        } else if (b.ai) {
          b.ai.applyCollisionImpulse(pushX, pushZ, speedDamp, impact);
        }
      }
    }
  }

  private updateShadowTarget(carPos: THREE.Vector3): void {
    this.sunLight.position
      .copy(carPos)
      .addScaledVector(this.track.sunDirection, 110);
    this.sunLight.target.position.copy(carPos);
  }

  private snapCamera(telemetry: VehicleTelemetry): void {
    const backX = Math.sin(telemetry.heading);
    const backZ = Math.cos(telemetry.heading);
    this.camPosition.set(
      telemetry.position.x + backX * 8.2,
      telemetry.position.y + 3.4,
      telemetry.position.z + backZ * 8.2
    );
    this.camLookAt.set(
      telemetry.position.x - backX * 5.0,
      telemetry.position.y + 1.45,
      telemetry.position.z - backZ * 5.0
    );
    this.camera.position.copy(this.camPosition);
    this.camera.lookAt(this.camLookAt);
  }

  private computeFinishCruiseInput(telemetry: VehicleTelemetry) {
    // Smoothly steer toward the track centerline ~20m ahead and cruise around ~48 km/h
    const trackLen = Math.max(this.track.getTrackLength(), 1);
    const lookaheadT = (telemetry.trackProgress + 20 / trackLen) % 1;
    const sample = this.track.getSampleAtProgress(lookaheadT);
    const toX = sample.position.x - telemetry.position.x;
    const toZ = sample.position.z - telemetry.position.z;
    const desiredHeading = Math.atan2(-toX, -toZ);
    let diff = desiredHeading - telemetry.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    const steer = THREE.MathUtils.clamp(-diff * 1.9, -0.7, 0.7);
    const speedKmh = telemetry.speedKmh;
    const throttle = speedKmh < 44 ? 0.28 : speedKmh > 56 ? 0 : 0.08;
    const brake = speedKmh > 56 ? 0.22 : 0;
    return { steer, throttle, brake, nitro: false };
  }

  private updateCamera(
    telemetry: VehicleTelemetry,
    mode: CameraMode,
    dt: number,
    isFinished = false
  ): void {
    if (isFinished) {
      // Heroic sweeping victory orbit around the slow-cruising car
      const orbitAngle =
        telemetry.heading + Math.PI * 0.15 + this.finishCelebrationTimer * 0.55;
      const dist = 7.2;
      const height = 2.35;
      this.desiredCamPos.set(
        telemetry.position.x + Math.sin(orbitAngle) * dist,
        telemetry.position.y + height,
        telemetry.position.z + Math.cos(orbitAngle) * dist
      );
      const posLerp = 1 - Math.exp(-3.4 * dt);
      this.camPosition.lerp(this.desiredCamPos, posLerp);

      this.desiredLookAt.set(
        telemetry.position.x,
        telemetry.position.y + 1.05,
        telemetry.position.z
      );
      const lookLerp = 1 - Math.exp(-5.0 * dt);
      this.camLookAt.lerp(this.desiredLookAt, lookLerp);

      this.camera.position.copy(this.camPosition);
      this.camera.lookAt(this.camLookAt);

      this.currentFov = THREE.MathUtils.lerp(this.currentFov, 56, 1 - Math.exp(-3.0 * dt));
      if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
        this.camera.fov = this.currentFov;
        this.camera.updateProjectionMatrix();
      }
      return;
    }

    const fwdX = -Math.sin(telemetry.heading);
    const fwdZ = -Math.cos(telemetry.heading);
    const speedRatio = THREE.MathUtils.clamp(telemetry.speedKmh / 240, 0, 1.3);

    this.shakeClock += dt * 54;
    const highSpeedShake =
      telemetry.speedKmh > 240
        ? ((telemetry.speedKmh - 240) / 100) * 0.035
        : 0;
    const totalShake =
      telemetry.wallImpactIntensity * 0.34 +
      (telemetry.isNitroActive ? 0.045 : 0) +
      highSpeedShake;
    const shakeX = totalShake > 0.004 ? Math.sin(this.shakeClock * 1.7) * totalShake : 0;
    const shakeY = totalShake > 0.004 ? Math.cos(this.shakeClock * 2.3) * totalShake * 0.65 : 0;

    if (mode === 'hood') {
      // Positioned just above windshield looking over the hood
      this.camera.position.set(
        telemetry.position.x + fwdX * 0.25 + shakeX * 0.55,
        telemetry.position.y + 1.46 + shakeY * 0.45,
        telemetry.position.z + fwdZ * 0.25
      );
      this.camera.lookAt(
        telemetry.position.x + fwdX * 26,
        telemetry.position.y + 1.25,
        telemetry.position.z + fwdZ * 26
      );
      this.camPosition.copy(this.camera.position);
    } else if (mode === 'bumper') {
      // Low front-bumper road-level view (player car mesh is hidden to prevent clipping)
      this.camera.position.set(
        telemetry.position.x + fwdX * 1.75 + shakeX * 0.45,
        telemetry.position.y + 0.62 + shakeY * 0.45,
        telemetry.position.z + fwdZ * 1.75
      );
      this.camera.lookAt(
        telemetry.position.x + fwdX * 28,
        telemetry.position.y + 0.72,
        telemetry.position.z + fwdZ * 28
      );
      this.camPosition.copy(this.camera.position);
    } else {
      const camHeading = telemetry.heading - telemetry.driftAngle * 0.4;
      const backX = Math.sin(camHeading);
      const backZ = Math.cos(camHeading);

      const distance = 7.7 + speedRatio * 1.15 + (telemetry.isNitroActive ? 0.55 : 0);
      const height = 3.15 + speedRatio * 0.25;

      this.camOffset.set(backX * distance, height, backZ * distance);
      this.desiredCamPos.copy(telemetry.position).add(this.camOffset);

      const posLerp = 1 - Math.exp(-8.5 * dt);
      this.camPosition.lerp(this.desiredCamPos, posLerp);

      this.desiredLookAt.set(
        telemetry.position.x + fwdX * 6.5,
        telemetry.position.y + 1.38,
        telemetry.position.z + fwdZ * 6.5
      );
      const lookLerp = 1 - Math.exp(-12.5 * dt);
      this.camLookAt.lerp(this.desiredLookAt, lookLerp);

      this.camera.position.set(
        this.camPosition.x + shakeX,
        this.camPosition.y + shakeY,
        this.camPosition.z
      );
      this.camera.lookAt(this.camLookAt);
    }

    const speedFovBonus = speedRatio * 3.5;
    const baseModeFov = mode === 'bumper' ? 68 : mode === 'hood' ? 64 : BASE_FOV;
    const targetFov = telemetry.isNitroActive
      ? mode === 'chase'
        ? NITRO_FOV
        : baseModeFov + 10
      : Math.min(baseModeFov + speedFovBonus, baseModeFov + 5);
    this.currentFov = THREE.MathUtils.lerp(
      this.currentFov,
      targetFov,
      1 - Math.exp(-(telemetry.isNitroActive ? 7.5 : 5.0) * dt)
    );
    if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
  }

  public dispose(): void {
    if (this.finishHapticTimer !== null) {
      window.clearTimeout(this.finishHapticTimer);
      this.finishHapticTimer = null;
    }
    this.effects.dispose();
    this.ghostManager.dispose();
    this.track.dispose();
    clearPropCache();
    this.playerVisual.dispose();
    this.steeringWheelOverlay.dispose();
    for (const ai of this.aiRacers) {
      ai.dispose();
    }
    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }
  }
}
