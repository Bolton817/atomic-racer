import { Motion } from '@capacitor/motion';
import type { PluginListenerHandle } from '@capacitor/core';
import {
  DEFAULT_CONTROL_SETTINGS,
  SETTINGS_STORAGE_KEY,
  type ControlSettings,
  type InputState,
} from '../types/game';

type PauseCallback = () => void;
type CycleCameraCallback = () => void;
type SettingsListener = (settings: ControlSettings) => void;

const ARROW_RAMP_SECONDS = 0.15;
const TILT_DEADZONE_DEG = 4.0;
const TILT_MAX_ANGLE_DEG = 26.0;

export class InputManager {
  private settings: ControlSettings;
  private onPause: PauseCallback | null = null;
  private onCycleCamera: CycleCameraCallback | null = null;
  private settingsListeners: Set<SettingsListener> = new Set();

  // Touch / UI states
  private wheelSteerTarget = 0;
  private arrowLeftDown = false;
  private arrowRightDown = false;
  private arrowSteerCurrent = 0;
  private pedalThrottleDown = false;
  private pedalBrakeDown = false;
  private pedalNitroDown = false;

  // Desktop keyboard fallback
  private keys: Set<string> = new Set();
  private keySteerCurrent = 0;

  // Tilt state
  private rawTiltDeg = 0;
  private tiltZeroOffsetDeg = 0;
  private tiltSmoothed = 0;
  private tiltActive = false;
  private motionHandle: PluginListenerHandle | null = null;
  private domOrientationBound: ((e: DeviceOrientationEvent) => void) | null = null;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onWindowBlurBound: () => void;

  constructor(onPause?: PauseCallback, onCycleCamera?: CycleCameraCallback) {
    this.onPause = onPause ?? null;
    this.onCycleCamera = onCycleCamera ?? null;
    this.settings = this.loadSettings();

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onWindowBlurBound = this.clearAllActiveInputs.bind(this);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onWindowBlurBound);

    if (this.settings.steeringMode === 'tilt') {
      void this.enableTiltListener();
    }
  }

  public getSettings(): ControlSettings {
    return { ...this.settings };
  }

  public subscribeSettings(listener: SettingsListener): () => void {
    this.settingsListeners.add(listener);
    return () => this.settingsListeners.delete(listener);
  }

  public updateSettings(partial: Partial<ControlSettings>): ControlSettings {
    const prevMode = this.settings.steeringMode;
    this.settings = this.sanitizeSettings({ ...this.settings, ...partial });
    this.saveSettings();

    if (this.settings.steeringMode !== prevMode) {
      this.wheelSteerTarget = 0;
      this.arrowLeftDown = false;
      this.arrowRightDown = false;
      this.arrowSteerCurrent = 0;

      if (this.settings.steeringMode === 'tilt') {
        void this.enableTiltListener();
      } else {
        void this.disableTiltListener();
      }
    }

    const snapshot = this.getSettings();
    for (const listener of this.settingsListeners) {
      listener(snapshot);
    }
    return snapshot;
  }

  public recalibrateTilt(): void {
    this.tiltZeroOffsetDeg = this.rawTiltDeg;
    this.tiltSmoothed = 0;
  }

  public async requestMotionPermissionIfNeeded(): Promise<void> {
    const maybeIosOrientation = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof maybeIosOrientation?.requestPermission === 'function') {
      try {
        await maybeIosOrientation.requestPermission();
      } catch {
        // Silently ignore if denied or unsupported
      }
    }
  }

  public setWheelSteer(normalized: number): void {
    this.wheelSteerTarget = clamp(normalized, -1, 1);
  }

  public setArrowState(direction: 'left' | 'right', pressed: boolean): void {
    if (direction === 'left') {
      this.arrowLeftDown = pressed;
    } else {
      this.arrowRightDown = pressed;
    }
  }

  public setPedalState(pedal: 'throttle' | 'brake' | 'nitro', pressed: boolean): void {
    if (pedal === 'throttle') {
      this.pedalThrottleDown = pressed;
    } else if (pedal === 'brake') {
      this.pedalBrakeDown = pressed;
    } else {
      this.pedalNitroDown = pressed;
    }
  }

  public update(dt: number): InputState {
    // 1. Always-active keyboard fallback
    const kLeft = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const kRight = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    const kTarget = (kRight ? 1 : 0) - (kLeft ? 1 : 0);
    const kRate = kTarget !== 0 ? 1 / ARROW_RAMP_SECONDS : 1 / 0.1;
    this.keySteerCurrent = moveTowards(this.keySteerCurrent, kTarget, kRate * dt);

    const kThrottle = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const kBrake = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const kNitro = this.keys.has('Space');

    // 2. Active steering mode
    let modeSteer = 0;
    if (this.settings.steeringMode === 'wheel') {
      modeSteer = this.wheelSteerTarget;
    } else if (this.settings.steeringMode === 'arrows') {
      const aTarget = (this.arrowRightDown ? 1 : 0) - (this.arrowLeftDown ? 1 : 0);
      const aRate = aTarget !== 0 ? 1 / ARROW_RAMP_SECONDS : 1 / 0.09;
      this.arrowSteerCurrent = moveTowards(this.arrowSteerCurrent, aTarget, aRate * dt);
      modeSteer = this.arrowSteerCurrent;
    } else if (this.settings.steeringMode === 'tilt') {
      const delta = this.rawTiltDeg - this.tiltZeroOffsetDeg;
      const absDelta = Math.abs(delta);
      let rawNorm = 0;
      if (absDelta > TILT_DEADZONE_DEG) {
        const effective = absDelta - TILT_DEADZONE_DEG;
        const scaled = (effective / (TILT_MAX_ANGLE_DEG - TILT_DEADZONE_DEG)) * this.settings.tiltSensitivity;
        rawNorm = Math.sign(delta) * clamp(scaled, 0, 1);
      }
      const alpha = 1 - Math.exp(-12 * dt);
      this.tiltSmoothed = this.tiltSmoothed + (rawNorm - this.tiltSmoothed) * alpha;
      modeSteer = this.tiltSmoothed;
    }

    // Keyboard overrides cleanly when pressed so desktop testing always works
    const steer = Math.abs(this.keySteerCurrent) > 0.02 ? this.keySteerCurrent : modeSteer;

    const brake = this.pedalBrakeDown || kBrake ? 1 : 0;
    const nitro = this.pedalNitroDown || kNitro;

    let throttle = 0;
    if (this.settings.autoAccelerate) {
      // Auto-accelerate pulls smoothly unless braking without steering (stopping)
      throttle = brake > 0 && Math.abs(steer) < 0.2 ? 0 : 1;
    } else {
      throttle = this.pedalThrottleDown || kThrottle ? 1 : 0;
    }

    return {
      steer: clamp(steer, -1, 1),
      throttle,
      brake,
      nitro,
    };
  }

  public clearAllActiveInputs(): void {
    this.keys.clear();
    this.keySteerCurrent = 0;
    this.wheelSteerTarget = 0;
    this.arrowLeftDown = false;
    this.arrowRightDown = false;
    this.arrowSteerCurrent = 0;
    this.pedalThrottleDown = false;
    this.pedalBrakeDown = false;
    this.pedalNitroDown = false;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onWindowBlurBound);
    void this.disableTiltListener();
    this.settingsListeners.clear();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.code === 'Escape' && !e.repeat) {
      this.onPause?.();
      return;
    }
    if (e.code === 'KeyC' && !e.repeat) {
      this.onCycleCamera?.();
      return;
    }
    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'Space'
    ) {
      e.preventDefault();
    }
    this.keys.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private getLandscapeAngle(): number {
    if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
      return screen.orientation.angle;
    }
    const legacy = (window as unknown as { orientation?: number }).orientation;
    return typeof legacy === 'number' ? legacy : 90;
  }

  private handleOrientationReading(beta: number | null, gamma: number | null): void {
    if (beta === null && gamma === null) return;
    const b = beta ?? 0;
    const g = gamma ?? 0;
    const angle = ((this.getLandscapeAngle() % 360) + 360) % 360;

    // Landscape steering axis:
    // At 90° (home button right), tilting right/left changes beta positively/negatively.
    // At 270° (home button left), the sign flips.
    let tiltDeg = 0;
    if (angle === 270) {
      tiltDeg = -b;
    } else if (angle === 90) {
      tiltDeg = b;
    } else if (angle === 180) {
      tiltDeg = -g;
    } else {
      tiltDeg = g;
    }

    this.rawTiltDeg = tiltDeg;
  }

  private async enableTiltListener(): Promise<void> {
    if (this.tiltActive) return;
    this.tiltActive = true;

    await this.requestMotionPermissionIfNeeded();

    try {
      this.motionHandle = await Motion.addListener('orientation', (event) => {
        this.handleOrientationReading(event.beta, event.gamma);
      });
    } catch {
      // Fall back to standard browser DeviceOrientationEvent if Capacitor plugin is unavailable
      this.attachDomOrientationFallback();
    }

    // Also attach DOM listener in web environments where Capacitor Motion web shim may be silent
    if (!this.motionHandle) {
      this.attachDomOrientationFallback();
    }
  }

  private attachDomOrientationFallback(): void {
    if (this.domOrientationBound) return;
    this.domOrientationBound = (e: DeviceOrientationEvent) => {
      this.handleOrientationReading(e.beta, e.gamma);
    };
    window.addEventListener('deviceorientation', this.domOrientationBound);
  }

  private async disableTiltListener(): Promise<void> {
    this.tiltActive = false;
    this.tiltSmoothed = 0;

    if (this.motionHandle) {
      const handle = this.motionHandle;
      this.motionHandle = null;
      try {
        await handle.remove();
      } catch {
        // Ignore teardown errors
      }
    }

    if (this.domOrientationBound) {
      window.removeEventListener('deviceorientation', this.domOrientationBound);
      this.domOrientationBound = null;
    }
  }

  private loadSettings(): ControlSettings {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return { ...DEFAULT_CONTROL_SETTINGS };
      const parsed = JSON.parse(raw) as Partial<ControlSettings>;
      return this.sanitizeSettings({ ...DEFAULT_CONTROL_SETTINGS, ...parsed });
    } catch {
      return { ...DEFAULT_CONTROL_SETTINGS };
    }
  }

  private saveSettings(): void {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // Storage unavailable (private mode or quota)
    }
  }

  private sanitizeSettings(candidate: ControlSettings): ControlSettings {
    const steeringMode =
      candidate.steeringMode === 'wheel' ||
      candidate.steeringMode === 'arrows' ||
      candidate.steeringMode === 'tilt'
        ? candidate.steeringMode
        : DEFAULT_CONTROL_SETTINGS.steeringMode;

    const wheelSide =
      candidate.wheelSide === 'left' || candidate.wheelSide === 'right'
        ? candidate.wheelSide
        : DEFAULT_CONTROL_SETTINGS.wheelSide;

    const arrowLayout =
      candidate.arrowLayout === 'grouped' || candidate.arrowLayout === 'split'
        ? candidate.arrowLayout
        : DEFAULT_CONTROL_SETTINGS.arrowLayout;

    const tiltSensitivity =
      typeof candidate.tiltSensitivity === 'number' && Number.isFinite(candidate.tiltSensitivity)
        ? clamp(Math.round(candidate.tiltSensitivity * 20) / 20, 0.5, 2.0)
        : DEFAULT_CONTROL_SETTINGS.tiltSensitivity;

    const autoAccelerate =
      typeof candidate.autoAccelerate === 'boolean'
        ? candidate.autoAccelerate
        : DEFAULT_CONTROL_SETTINGS.autoAccelerate;

    const soundEnabled =
      typeof candidate.soundEnabled === 'boolean'
        ? candidate.soundEnabled
        : DEFAULT_CONTROL_SETTINGS.soundEnabled;

    const masterVolume =
      typeof candidate.masterVolume === 'number' && Number.isFinite(candidate.masterVolume)
        ? clamp(Math.round(candidate.masterVolume * 20) / 20, 0, 1)
        : DEFAULT_CONTROL_SETTINGS.masterVolume;

    const cameraMode =
      candidate.cameraMode === 'chase' ||
      candidate.cameraMode === 'hood' ||
      candidate.cameraMode === 'bumper'
        ? candidate.cameraMode
        : DEFAULT_CONTROL_SETTINGS.cameraMode;

    const graphicsQuality =
      candidate.graphicsQuality === 'low' ||
      candidate.graphicsQuality === 'medium' ||
      candidate.graphicsQuality === 'high'
        ? candidate.graphicsQuality
        : DEFAULT_CONTROL_SETTINGS.graphicsQuality;

    const hapticsEnabled =
      typeof candidate.hapticsEnabled === 'boolean'
        ? candidate.hapticsEnabled
        : DEFAULT_CONTROL_SETTINGS.hapticsEnabled;

    return {
      steeringMode,
      wheelSide,
      arrowLayout,
      tiltSensitivity,
      autoAccelerate,
      soundEnabled,
      masterVolume,
      cameraMode,
      graphicsQuality,
      hapticsEnabled,
    };
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function moveTowards(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) return target;
  return current + Math.sign(target - current) * maxDelta;
}
