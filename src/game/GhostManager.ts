import * as THREE from 'three';
import type { CarDefinition, GhostKeyframe, GhostRecording } from '../types/game';
import { createGhostCarRig, disposeGhostCarRig } from './CarLoader';

const SAMPLE_INTERVAL_MS = 100; // 10 Hz
const MAX_KEYFRAMES = 3000;
const GHOST_STORAGE_PREFIX = 'atomicracer_ghost_';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export class GhostManager {
  private readonly scene: THREE.Scene;
  private trackId = '';
  private playback: GhostRecording | null = null;
  private recordingFrames: GhostKeyframe[] = [];
  private nextSampleTimeMs = 0;

  private ghostMesh: THREE.Group | null = null;
  private ghostLoadToken = 0;
  private splitCursor = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public hasGhost(): boolean {
    return this.playback !== null && this.playback.frames.length >= 2;
  }

  public getSavedGhostLapMs(): number | null {
    return this.playback ? this.playback.lapTimeMs : null;
  }

  public async prepareForRun(trackId: string, playerCar: CarDefinition, active: boolean): Promise<void> {
    this.trackId = trackId;
    this.recordingFrames = [];
    this.nextSampleTimeMs = 0;
    this.splitCursor = 0;
    this.clearMesh();

    if (!active) {
      this.playback = null;
      return;
    }

    this.playback = this.loadRecording(trackId);
    if (!this.hasGhost()) return;

    const token = ++this.ghostLoadToken;
    const rig = await createGhostCarRig(playerCar);
    if (token !== this.ghostLoadToken || !rig) {
      if (rig) this.disposeRig(rig);
      return;
    }
    rig.visible = false;
    this.ghostMesh = rig;
    this.scene.add(rig);
  }

  public resetLapRecording(): void {
    this.recordingFrames = [];
    this.nextSampleTimeMs = 0;
    this.splitCursor = 0;
  }

  public recordSample(
    lapTimeMs: number,
    progress: number,
    pos: THREE.Vector3,
    yaw: number,
    pitch: number,
    roll: number
  ): void {
    if (lapTimeMs < this.nextSampleTimeMs || this.recordingFrames.length >= MAX_KEYFRAMES) {
      return;
    }
    this.nextSampleTimeMs = lapTimeMs + SAMPLE_INTERVAL_MS;
    this.recordingFrames.push([
      Math.round(lapTimeMs),
      round2(progress),
      round2(pos.x),
      round2(pos.y),
      round2(pos.z),
      round2(yaw),
      round2(pitch),
      round2(roll),
    ]);
  }

  public commitLapIfBest(
    carId: string,
    completedLapMs: number,
    previousBestMs: number | null
  ): boolean {
    const hasFrames = this.recordingFrames.length >= 3;
    const isFaster = previousBestMs === null || completedLapMs < previousBestMs;

    if (hasFrames && isFaster && this.trackId) {
      const recording: GhostRecording = {
        trackId: this.trackId,
        carId,
        lapTimeMs: Math.round(completedLapMs),
        frames: [...this.recordingFrames],
      };
      this.playback = recording;
      this.saveRecording(this.trackId, recording);
      this.resetLapRecording();
      return true;
    }

    this.resetLapRecording();
    return false;
  }

  public updatePlayback(currentLapTimeMs: number, visible: boolean): void {
    if (!this.ghostMesh || !this.playback || this.playback.frames.length < 2 || !visible) {
      if (this.ghostMesh) this.ghostMesh.visible = false;
      return;
    }

    const frames = this.playback.frames;
    const lastFrame = frames[frames.length - 1];
    if (currentLapTimeMs > lastFrame[0] + 600) {
      this.ghostMesh.visible = false;
      return;
    }

    const tMs = Math.max(0, Math.min(currentLapTimeMs, lastFrame[0]));
    let idx = 0;
    // Binary search for bracketing keyframes
    let lo = 0;
    let hi = frames.length - 2;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid][0] <= tMs) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    const a = frames[idx];
    const b = frames[Math.min(idx + 1, frames.length - 1)];
    const span = Math.max(1, b[0] - a[0]);
    const alpha = Math.max(0, Math.min(1, (tMs - a[0]) / span));

    this.ghostMesh.visible = true;
    this.ghostMesh.position.set(
      a[2] + (b[2] - a[2]) * alpha,
      a[3] + (b[3] - a[3]) * alpha,
      a[4] + (b[4] - a[4]) * alpha
    );
    this.ghostMesh.rotation.set(
      lerpAngle(a[6], b[6], alpha),
      lerpAngle(a[5], b[5], alpha),
      lerpAngle(a[7], b[7], alpha)
    );
  }

  public computeSplitDeltaSec(currentLapTimeMs: number, playerProgress: number): number | null {
    if (!this.playback || this.playback.frames.length < 2) return null;
    if (playerProgress < 0.02 || playerProgress > 0.99) return null;

    const frames = this.playback.frames;
    const maxIdx = frames.length - 2;
    if (this.splitCursor > maxIdx || this.splitCursor < 0) {
      this.splitCursor = 0;
    }

    // If progress moved behind the cached cursor, binary-search or reset cursor
    if (frames[this.splitCursor][1] > playerProgress) {
      if (playerProgress < frames[0][1]) {
        return null;
      }
      let lo = 0;
      let hi = this.splitCursor;
      let found = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (frames[mid][1] <= playerProgress) {
          found = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      this.splitCursor = found;
    }

    // Monotonic advance skipping wrap-around jumps
    while (this.splitCursor < maxIdx) {
      const p0 = frames[this.splitCursor][1];
      const p1 = frames[this.splitCursor + 1][1];
      if (p1 < p0 || p1 - p0 > 0.25) {
        this.splitCursor++;
        continue;
      }
      if (playerProgress > p1) {
        this.splitCursor++;
      } else {
        break;
      }
    }

    const p0 = frames[this.splitCursor][1];
    const p1 = frames[this.splitCursor + 1][1];
    if (p1 < p0 || p1 - p0 > 0.25 || playerProgress < p0 || playerProgress > p1) {
      return null;
    }

    const span = Math.max(0.0001, p1 - p0);
    const alpha = (playerProgress - p0) / span;
    const ghostTimeMs =
      frames[this.splitCursor][0] + (frames[this.splitCursor + 1][0] - frames[this.splitCursor][0]) * alpha;
    return (currentLapTimeMs - ghostTimeMs) / 1000;
  }

  public clearMesh(): void {
    this.ghostLoadToken++;
    if (this.ghostMesh) {
      this.scene.remove(this.ghostMesh);
      this.disposeRig(this.ghostMesh);
      this.ghostMesh = null;
    }
  }

  public dispose(): void {
    this.clearMesh();
    this.playback = null;
    this.recordingFrames = [];
  }

  private disposeRig(rig: THREE.Group): void {
    disposeGhostCarRig(rig);
  }

  private loadRecording(trackId: string): GhostRecording | null {
    try {
      const raw = localStorage.getItem(GHOST_STORAGE_PREFIX + trackId);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<GhostRecording>;
      if (
        !parsed ||
        !Array.isArray(parsed.frames) ||
        parsed.frames.length < 2 ||
        typeof parsed.lapTimeMs !== 'number'
      ) {
        return null;
      }
      return parsed as GhostRecording;
    } catch {
      return null;
    }
  }

  private saveRecording(trackId: string, recording: GhostRecording): void {
    try {
      localStorage.setItem(GHOST_STORAGE_PREFIX + trackId, JSON.stringify(recording));
    } catch {
      // Ignore quota errors
    }
  }
}
