import type { RaceState, VehicleTelemetry } from '../types/game';

export class SoundManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Engine synth
  private engineOscA: OscillatorNode | null = null;
  private engineOscB: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  // Turbo spool whine
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;

  // Tire drift screech
  private driftFilter: BiquadFilterNode | null = null;
  private driftGain: GainNode | null = null;

  // Nitro whoosh + sub-bass rumble
  private nitroFilter: BiquadFilterNode | null = null;
  private nitroNoiseGain: GainNode | null = null;
  private nitroSubOsc: OscillatorNode | null = null;
  private nitroSubGain: GainNode | null = null;

  private soundEnabled = true;
  private masterVolume = 0.7;
  private appBackgrounded = false;
  private initialized = false;

  private lastGear = 1;
  private lastThrottleHigh = false;
  private lastCollisionMs = 0;

  public configure(soundEnabled: boolean, masterVolume: number): void {
    this.soundEnabled = soundEnabled;
    this.masterVolume = Math.max(0, Math.min(1, masterVolume));
    this.syncMasterGain();
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
        this.buildAudioGraph(this.ctx);
        this.initialized = true;
      } catch {
        return;
      }
    }

    if (this.ctx.state === 'suspended' && !this.appBackgrounded) {
      void this.ctx.resume().catch(() => {});
    }
    this.syncMasterGain();
  }

  public setBackgrounded(backgrounded: boolean): void {
    this.appBackgrounded = backgrounded;
    if (!this.ctx) return;
    if (backgrounded) {
      this.silenceContinuous();
      void this.ctx.suspend().catch(() => {});
    } else if (this.soundEnabled && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    this.syncMasterGain();
  }

  public silenceContinuous(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.engineGain?.gain.setTargetAtTime(0, now, 0.04);
    this.turboGain?.gain.setTargetAtTime(0, now, 0.04);
    this.driftGain?.gain.setTargetAtTime(0, now, 0.04);
    this.nitroNoiseGain?.gain.setTargetAtTime(0, now, 0.04);
    this.nitroSubGain?.gain.setTargetAtTime(0, now, 0.04);
  }

  public updateRaceAudio(
    telemetry: VehicleTelemetry,
    raceState: RaceState,
    paused: boolean,
    turboLevel: number,
    throttleActive: boolean,
    dt: number
  ): void {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
    if (!this.soundEnabled || paused || this.appBackgrounded || raceState === 'FINISHED') {
      this.silenceContinuous();
      return;
    }

    const now = this.ctx.currentTime;
    const rpm = Math.max(0.1, Math.min(1.0, telemetry.rpmNormalized));
    const speedRatio = Math.max(0, Math.min(1.3, telemetry.speedKmh / 240));
    const isCountdown = raceState === 'COUNTDOWN';

    // Dual-oscillator engine synth
    const baseFreq = isCountdown
      ? 68 + (throttleActive ? 28 : 0)
      : 54 + telemetry.gear * 14 + rpm * 128;

    this.engineOscA?.frequency.setTargetAtTime(baseFreq, now, 0.035);
    this.engineOscB?.frequency.setTargetAtTime(baseFreq * 1.995, now, 0.035);
    this.engineFilter?.frequency.setTargetAtTime(260 + rpm * 1400 + speedRatio * 500, now, 0.045);

    const engVol = isCountdown ? 0.055 : 0.075 + rpm * 0.085 + (throttleActive ? 0.025 : 0);
    this.engineGain?.gain.setTargetAtTime(engVol, now, 0.05);

    // Subtle turbo spool whine & blow-off hiss on gear shift or throttle lift-off
    const turboStrength = 0.3 + Math.max(0, Math.min(5, turboLevel)) * 0.14;
    const turboFreq = 1850 + rpm * 2200 + telemetry.speedKmh * 4;
    const turboVol = throttleActive && !isCountdown ? 0.012 * turboStrength * rpm : 0.001;
    this.turboOsc?.frequency.setTargetAtTime(turboFreq, now, 0.06);
    this.turboGain?.gain.setTargetAtTime(turboVol, now, 0.08);

    const gearShiftedUp = telemetry.gear > this.lastGear && telemetry.speedKmh > 35;
    const liftedOff = this.lastThrottleHigh && !throttleActive && telemetry.speedKmh > 65;
    if (!isCountdown && (gearShiftedUp || liftedOff) && dt > 0) {
      this.playBlowOffValve(turboStrength * (gearShiftedUp ? 1.0 : 0.72));
    }
    this.lastGear = telemetry.gear;
    this.lastThrottleHigh = throttleActive && rpm > 0.55;

    // Tire drift screech (modulated by slip angle above 60 km/h)
    const driftIntensity =
      telemetry.isDrifting && telemetry.speedKmh > 60
        ? Math.min(1, Math.abs(telemetry.driftAngle) * 3.1)
        : 0;
    this.driftFilter?.frequency.setTargetAtTime(1450 + driftIntensity * 550, now, 0.04);
    this.driftGain?.gain.setTargetAtTime(driftIntensity * 0.095, now, 0.045);

    // Nitro whoosh + sub-bass rumble
    const nitroVol = telemetry.isNitroActive ? 0.15 : 0;
    const nitroSub = telemetry.isNitroActive ? 0.14 : 0;
    this.nitroFilter?.frequency.setTargetAtTime(telemetry.isNitroActive ? 780 : 240, now, 0.06);
    this.nitroNoiseGain?.gain.setTargetAtTime(nitroVol, now, 0.05);
    this.nitroSubOsc?.frequency.setTargetAtTime(telemetry.isNitroActive ? 58 + rpm * 16 : 48, now, 0.06);
    this.nitroSubGain?.gain.setTargetAtTime(nitroSub, now, 0.05);
  }

  public playCountdownBeep(isGo: boolean): void {
    if (!this.canPlayOneShot()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isGo ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isGo ? 880 : 440, now);
    if (isGo) {
      osc.frequency.exponentialRampToValueAtTime(1174, now + 0.14);
    }

    const dur = isGo ? 0.36 : 0.16;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isGo ? 0.24 : 0.18, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  public playCollisionThud(intensity: number): void {
    if (!this.canPlayOneShot()) return;
    const nowMs = performance.now();
    if (nowMs - this.lastCollisionMs < 140) return;
    this.lastCollisionMs = nowMs;

    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const mag = Math.max(0.2, Math.min(1.0, intensity));

    // Low impact thump
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(125 + mag * 35, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.15);
    oscGain.gain.setValueAtTime(0.28 * mag, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(oscGain);
    oscGain.connect(this.masterGain!);
    osc.start(now);
    osc.stop(now + 0.2);

    // Filtered crunch burst
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 620;
      filter.Q.value = 1.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.14 * mag, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      src.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain!);
      src.start(now);
      src.stop(now + 0.12);
    }
  }

  public playPurchaseChime(): void {
    if (!this.canPlayOneShot()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const notes = [587.33, 880, 1174.66]; // D5 -> A5 -> D6 crisp cash chime

    notes.forEach((freq, idx) => {
      const start = now + idx * 0.065;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.16, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.24);
      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  }

  public dispose(): void {
    this.silenceContinuous();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.initialized = false;
  }

  private playBlowOffValve(strength: number): void {
    if (!this.canPlayOneShot() || !this.noiseBuffer) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(2600, now);
    filter.frequency.exponentialRampToValueAtTime(1400, now + 0.18);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.045 * strength, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain!);
    src.start(now);
    src.stop(now + 0.2);
  }

  private canPlayOneShot(): boolean {
    return (
      this.initialized &&
      this.ctx !== null &&
      this.masterGain !== null &&
      this.soundEnabled &&
      !this.appBackgrounded &&
      this.ctx.state === 'running'
    );
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.soundEnabled && !this.appBackgrounded ? this.masterVolume : 0;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.03);
  }

  private buildAudioGraph(ctx: AudioContext): void {
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.soundEnabled ? this.masterVolume : 0;
    this.masterGain.connect(ctx.destination);

    // Reusable 2-second white noise buffer
    const len = ctx.sampleRate * 2;
    this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    // Engine dual oscillators -> dynamic low-pass -> gain
    this.engineOscA = ctx.createOscillator();
    this.engineOscA.type = 'sawtooth';
    this.engineOscA.frequency.value = 68;

    this.engineOscB = ctx.createOscillator();
    this.engineOscB.type = 'triangle';
    this.engineOscB.frequency.value = 136;

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 340;
    this.engineFilter.Q.value = 2.4;

    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;

    this.engineOscA.connect(this.engineFilter);
    this.engineOscB.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.masterGain);
    this.engineOscA.start();
    this.engineOscB.start();

    // Turbo spool whine
    this.turboOsc = ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboOsc.frequency.value = 2000;
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0;
    this.turboOsc.connect(this.turboGain);
    this.turboGain.connect(this.masterGain);
    this.turboOsc.start();

    // Drift screech noise loop
    const driftNoise = ctx.createBufferSource();
    driftNoise.buffer = this.noiseBuffer;
    driftNoise.loop = true;
    this.driftFilter = ctx.createBiquadFilter();
    this.driftFilter.type = 'bandpass';
    this.driftFilter.frequency.value = 1550;
    this.driftFilter.Q.value = 6.5;
    this.driftGain = ctx.createGain();
    this.driftGain.gain.value = 0;
    driftNoise.connect(this.driftFilter);
    this.driftFilter.connect(this.driftGain);
    this.driftGain.connect(this.masterGain);
    driftNoise.start();

    // Nitro whoosh noise loop + sub-bass rumble
    const nitroNoise = ctx.createBufferSource();
    nitroNoise.buffer = this.noiseBuffer;
    nitroNoise.loop = true;
    this.nitroFilter = ctx.createBiquadFilter();
    this.nitroFilter.type = 'lowpass';
    this.nitroFilter.frequency.value = 650;
    this.nitroNoiseGain = ctx.createGain();
    this.nitroNoiseGain.gain.value = 0;
    nitroNoise.connect(this.nitroFilter);
    this.nitroFilter.connect(this.nitroNoiseGain);
    this.nitroNoiseGain.connect(this.masterGain);
    nitroNoise.start();

    this.nitroSubOsc = ctx.createOscillator();
    this.nitroSubOsc.type = 'sine';
    this.nitroSubOsc.frequency.value = 58;
    this.nitroSubGain = ctx.createGain();
    this.nitroSubGain.gain.value = 0;
    this.nitroSubOsc.connect(this.nitroSubGain);
    this.nitroSubGain.connect(this.masterGain);
    this.nitroSubOsc.start();
  }
}
