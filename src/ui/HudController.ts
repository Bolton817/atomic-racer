import type {
  ArrowLayout,
  ControlSettings,
  GraphicsQuality,
  MinimapData,
  RaceResult,
  RaceSnapshot,
  SteeringMode,
  VehicleTelemetry,
  WheelSide,
} from '../types/game';
import type { InputManager } from '../game/InputManager';
import type { WheelOverlayState, WheelViewportRect } from '../game/SteeringWheelOverlay';

const MAX_WHEEL_ANGLE_DEG = 135;
const TELEMETRY_UPDATE_INTERVAL = 1 / 15;
const MINIMAP_UPDATE_INTERVAL = 0.08;

export interface HudCallbacks {
  onTogglePause: () => void;
  onRestart: () => void;
  onReturnToGarage: () => void;
  onCycleCamera: () => void;
}

export class HudController {
  private readonly root: HTMLElement;
  private readonly input: InputManager;
  private minimapData: MinimapData;
  private readonly callbacks: HudCallbacks;

  private trackTitleEl!: HTMLElement;
  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private minimapStaticCanvas: HTMLCanvasElement;

  private positionWrapEl!: HTMLElement;
  private timeTrialBadgeEl!: HTMLElement;
  private splitDeltaEl!: HTMLElement;
  private speedLinesEl!: HTMLElement;
  private camBtnLabelEl!: HTMLElement;
  private positionEl!: HTMLElement;
  private totalRacersEl!: HTMLElement;
  private lapCounterEl!: HTMLElement;
  private totalLapsEl!: HTMLElement;
  private lapTimeEl!: HTMLElement;
  private bestLapEl!: HTMLElement;
  private speedEl!: HTMLElement;
  private gearEl!: HTMLElement;
  private rpmBarEl!: HTMLElement;
  private nitroBarEl!: HTMLElement;
  private nitroWrapEl!: HTMLElement;
  private driftBadgeEl!: HTMLElement;

  private countdownEl!: HTMLElement;
  private finalLapBannerEl!: HTMLElement;
  private finishBannerEl!: HTMLElement;
  private finishBannerTitleEl!: HTMLElement;
  private finishBannerSubEl!: HTMLElement;
  private bottomAreaEl!: HTMLElement;
  private controlsLayerEl!: HTMLElement;
  private wheelButtonEl: HTMLElement | null = null;
  private wheelViewportRect: WheelViewportRect | null = null;
  private readonly wheelOverlayState: WheelOverlayState = {
    visible: false,
    angleDeg: 0,
    viewport: null,
  };
  private pauseModalEl!: HTMLElement;
  private resultsModalEl!: HTMLElement;
  private resultsBodyEl!: HTMLElement;

  // Steering wheel drag state
  private wheelPointerId: number | null = null;
  private wheelAngleDeg = 0;
  private wheelTargetDeg = 0;
  private wheelDragging = false;
  private wheelStartAngle = 0;
  private wheelBaseOffset = 0;

  private isPaused = false;
  private cachedSettings: ControlSettings;
  private lastCountdownText = '';
  private resultsShownForFinish = false;
  private recalibrateFlashTimer: number | null = null;
  private unsubscribeSettings: (() => void) | null = null;

  // Dirty-checking & throttling state
  private telemetryTimer = TELEMETRY_UPDATE_INTERVAL;
  private minimapTimer = MINIMAP_UPDATE_INTERVAL;
  private lastIsTT: boolean | null = null;
  private lastPos = -1;
  private lastTotalRacers = -1;
  private lastLap = -1;
  private lastTotalLaps = -1;
  private lastBestLapMs: number | null | undefined = undefined;
  private lastCamMode = '';
  private lastSpeedLinesOpacity = '';
  private lastSpeedRounded = -1;
  private lastGear = -1;
  private lastRpmScale = '';
  private lastRpmHigh: boolean | null = null;
  private lastNitroScale = '';
  private lastNitroActive: boolean | null = null;
  private lastShowDrift: boolean | null = null;
  private lastShowFinalLap: boolean | null = null;
  private lastIsFinished: boolean | null = null;
  private lastFinishBannerShown: boolean | null = null;
  private lastSplitVisible: boolean | null = null;
  private lastSplitText = '';
  private lastSplitAhead: boolean | null = null;
  private lastLapTimeText = '';
  private readonly minimapPt: [number, number] = [0, 0];

  constructor(
    root: HTMLElement,
    input: InputManager,
    minimapData: MinimapData,
    callbacks: HudCallbacks
  ) {
    this.root = root;
    this.input = input;
    this.minimapData = minimapData;
    this.callbacks = callbacks;
    this.cachedSettings = this.input.getSettings();

    this.minimapStaticCanvas = this.prerenderMinimapTrack();
    this.buildShell();
    this.renderControlLayout(this.cachedSettings);
    this.renderModalContent(this.cachedSettings);

    this.unsubscribeSettings = this.input.subscribeSettings((settings) => {
      this.cachedSettings = settings;
      this.renderControlLayout(settings);
      this.renderModalContent(settings);
    });
  }

  private resetDiffState(): void {
    this.telemetryTimer = TELEMETRY_UPDATE_INTERVAL;
    this.minimapTimer = MINIMAP_UPDATE_INTERVAL;
    this.lastIsTT = null;
    this.lastPos = -1;
    this.lastTotalRacers = -1;
    this.lastLap = -1;
    this.lastTotalLaps = -1;
    this.lastBestLapMs = undefined;
    this.lastCamMode = '';
    this.lastSpeedLinesOpacity = '';
    this.lastSpeedRounded = -1;
    this.lastGear = -1;
    this.lastRpmScale = '';
    this.lastRpmHigh = null;
    this.lastNitroScale = '';
    this.lastNitroActive = null;
    this.lastShowDrift = null;
    this.lastShowFinalLap = null;
    this.lastIsFinished = null;
    this.lastFinishBannerShown = null;
    this.lastSplitVisible = null;
    this.lastSplitText = '';
    this.lastSplitAhead = null;
    this.lastLapTimeText = '';
  }

  public invalidateWheelRect(): void {
    this.wheelViewportRect = null;
  }

  public getWheelOverlayState(): WheelOverlayState {
    const visible =
      !this.root.classList.contains('hidden') &&
      !this.isPaused &&
      !this.lastIsFinished &&
      !this.resultsShownForFinish &&
      this.cachedSettings.steeringMode === 'wheel' &&
      this.wheelButtonEl !== null;

    if (visible && !this.wheelViewportRect && this.wheelButtonEl) {
      const rect = this.wheelButtonEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        this.wheelViewportRect = {
          x: rect.left,
          y: window.innerHeight - rect.bottom,
          width: rect.width,
          height: rect.height,
        };
      }
    }

    this.wheelOverlayState.visible = visible && this.wheelViewportRect !== null;
    this.wheelOverlayState.angleDeg = this.wheelAngleDeg;
    this.wheelOverlayState.viewport = this.wheelOverlayState.visible ? this.wheelViewportRect : null;
    return this.wheelOverlayState;
  }

  public setTrackData(minimapData: MinimapData, trackTitle: string): void {
    this.minimapData = minimapData;
    this.minimapStaticCanvas = this.prerenderMinimapTrack();
    this.trackTitleEl.textContent = trackTitle;
    this.resetDiffState();
  }

  public setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
    if (!visible) {
      this.setPaused(false);
      this.resultsModalEl.classList.add('hidden');
      this.resultsModalEl.classList.remove('flex');
      this.finishBannerEl.classList.add('hidden');
      this.finishBannerEl.classList.remove('flex');
      this.resultsShownForFinish = false;
      this.lastCountdownText = '';
    } else {
      this.resetDiffState();
      this.invalidateWheelRect();
    }
  }

  public setPaused(paused: boolean): void {
    this.isPaused = paused;
    this.pauseModalEl.classList.toggle('hidden', !paused);
    this.pauseModalEl.classList.toggle('flex', paused);
    this.releaseWheelVisual();
    if (paused) {
      this.renderModalContent(this.cachedSettings);
    }
  }

  public update(telemetry: VehicleTelemetry, race: RaceSnapshot, dt: number): void {
    if (this.isPaused) return;

    this.telemetryTimer += dt;
    this.minimapTimer += dt;

    // Immediate dirty-checked discrete state updates
    const isTT = race.raceMode === 'time_trial';
    if (isTT !== this.lastIsTT) {
      this.lastIsTT = isTT;
      this.positionWrapEl.classList.toggle('hidden', isTT);
      this.timeTrialBadgeEl.classList.toggle('hidden', !isTT);
    }

    if (race.playerPosition !== this.lastPos) {
      this.lastPos = race.playerPosition;
      this.positionEl.textContent = formatOrdinal(race.playerPosition);
    }
    if (race.totalRacers !== this.lastTotalRacers) {
      this.lastTotalRacers = race.totalRacers;
      this.totalRacersEl.textContent = String(race.totalRacers);
    }
    if (race.currentLap !== this.lastLap) {
      this.lastLap = race.currentLap;
      this.lapCounterEl.textContent = String(race.currentLap);
    }
    if (race.totalLaps !== this.lastTotalLaps) {
      this.lastTotalLaps = race.totalLaps;
      this.totalLapsEl.textContent = String(race.totalLaps);
    }

    const camMode = this.cachedSettings.cameraMode;
    if (camMode !== this.lastCamMode) {
      this.lastCamMode = camMode;
      this.camBtnLabelEl.textContent =
        camMode === 'chase' ? 'CHASE' : camMode === 'hood' ? 'HOOD' : 'BMPR';
    }

    if (race.bestLapTimeMs !== this.lastBestLapMs) {
      this.lastBestLapMs = race.bestLapTimeMs;
      this.bestLapEl.textContent =
        race.bestLapTimeMs !== null ? formatLapTime(race.bestLapTimeMs) : '--:--.---';
    }

    if (telemetry.gear !== this.lastGear) {
      this.lastGear = telemetry.gear;
      this.gearEl.textContent = String(telemetry.gear);
    }

    if (telemetry.isNitroActive !== this.lastNitroActive) {
      this.lastNitroActive = telemetry.isNitroActive;
      this.nitroWrapEl.classList.toggle('nitro-active-bar', telemetry.isNitroActive);
    }

    const showDrift = telemetry.isDrifting && race.state === 'RACING';
    if (showDrift !== this.lastShowDrift) {
      this.lastShowDrift = showDrift;
      this.driftBadgeEl.classList.toggle('opacity-0', !showDrift);
      this.driftBadgeEl.classList.toggle('opacity-100', showDrift);
    }

    // Countdown (3 - 2 - 1 - GO!)
    let cdText = '';
    if (race.state === 'COUNTDOWN' && race.countdownValue > 0) {
      cdText = String(race.countdownValue);
    } else if (race.showGoBanner) {
      cdText = 'GO!';
    }
    if (cdText !== this.lastCountdownText) {
      this.lastCountdownText = cdText;
      if (cdText) {
        this.countdownEl.textContent = cdText;
        this.countdownEl.classList.remove('hidden', 'countdown-pop', 'text-emerald-400', 'text-amber-400');
        // Restart CSS animation on each beat
        void this.countdownEl.offsetWidth;
        this.countdownEl.classList.add(
          'countdown-pop',
          cdText === 'GO!' ? 'text-emerald-400' : 'text-amber-400'
        );
      } else {
        this.countdownEl.classList.add('hidden');
        this.countdownEl.textContent = '';
      }
    }

    if (race.showFinalLapBanner !== this.lastShowFinalLap) {
      this.lastShowFinalLap = race.showFinalLapBanner;
      this.finalLapBannerEl.classList.toggle('hidden', !race.showFinalLapBanner);
    }

    // Post-race Celebration Banner (0 - 2.8s) -> Results modal (>= 2.8s)
    const isFinished = race.state === 'FINISHED' && race.result !== null;
    if (isFinished !== this.lastIsFinished) {
      this.lastIsFinished = isFinished;
      this.bottomAreaEl.classList.toggle('hidden', isFinished);
      if (isFinished) {
        this.releaseWheelVisual();
      }
    }

    const showFinishBanner = isFinished && race.finishElapsedSec < 2.8;
    if (showFinishBanner !== this.lastFinishBannerShown) {
      this.lastFinishBannerShown = showFinishBanner;
      if (showFinishBanner && race.result) {
        const res = race.result;
        const posLabel = formatOrdinal(res.finalPosition);
        let title = `${posLabel} PLACE`;
        let subtitle = `${res.trackName} // Race Complete`;
        let accentClass = 'text-sky-300 border-sky-400/70';

        if (res.raceMode === 'time_trial') {
          if (res.isNewRecord) {
            title = 'NEW RECORD';
            subtitle = res.bestLapTimeMs !== null ? `Best Lap ${formatLapTime(res.bestLapTimeMs)}` : `${res.trackName} // Time Trial`;
            accentClass = 'text-emerald-300 border-emerald-400/80';
          } else {
            title = 'RUN COMPLETE';
            subtitle = `${res.trackName} // Time Trial`;
          }
        } else if (res.finalPosition === 1) {
          title = 'VICTORY // 1ST';
          subtitle = 'Champion Finish';
          accentClass = 'text-amber-300 border-amber-400/85';
        } else if (res.finalPosition <= 3) {
          title = `PODIUM // ${posLabel}`;
          subtitle = `${res.trackName} // Great Race`;
          accentClass = 'text-amber-200 border-amber-300/75';
        } else {
          title = 'RACE COMPLETE';
          subtitle = `Finished ${posLabel} of ${race.totalRacers}`;
        }

        this.finishBannerEl.className = `hud-panel rounded-2xl border-2 px-7 py-4 flex flex-col items-center gap-1 shadow-2xl countdown-pop ${accentClass}`;
        this.finishBannerTitleEl.textContent = title;
        this.finishBannerSubEl.textContent = subtitle;
      } else {
        this.finishBannerEl.classList.add('hidden');
        this.finishBannerEl.classList.remove('flex');
      }
    }

    const showResultsModal = isFinished && race.finishElapsedSec >= 2.8;
    if (showResultsModal && !this.resultsShownForFinish && race.result) {
      this.resultsShownForFinish = true;
      this.releaseWheelVisual();
      this.renderResultsModal(race.result);
      this.resultsModalEl.classList.remove('hidden');
      this.resultsModalEl.classList.add('flex');
    } else if (!isFinished && this.resultsShownForFinish) {
      this.resultsShownForFinish = false;
      this.resultsModalEl.classList.add('hidden');
      this.resultsModalEl.classList.remove('flex');
    }

    // 15 Hz throttled numeric/bar readouts
    if (this.telemetryTimer >= TELEMETRY_UPDATE_INTERVAL) {
      this.telemetryTimer = 0;

      const speedRounded = Math.round(telemetry.speedKmh);
      if (speedRounded !== this.lastSpeedRounded) {
        this.lastSpeedRounded = speedRounded;
        this.speedEl.textContent = String(speedRounded);
      }

      const lapTimeText = formatLapTime(race.currentLapTimeMs);
      if (lapTimeText !== this.lastLapTimeText) {
        this.lastLapTimeText = lapTimeText;
        this.lapTimeEl.textContent = lapTimeText;
      }

      // Live Time Trial ghost split delta
      const showSplit = isTT && race.hasGhost && race.splitDeltaSec !== null && race.state === 'RACING';
      if (showSplit !== this.lastSplitVisible) {
        this.lastSplitVisible = showSplit;
        this.splitDeltaEl.classList.toggle('hidden', !showSplit);
      }
      if (showSplit && race.splitDeltaSec !== null) {
        const isAhead = race.splitDeltaSec <= 0;
        const sign = isAhead ? '-' : '+';
        const splitText = `${sign}${Math.abs(race.splitDeltaSec).toFixed(2)}s`;
        if (splitText !== this.lastSplitText) {
          this.lastSplitText = splitText;
          this.splitDeltaEl.textContent = splitText;
        }
        if (isAhead !== this.lastSplitAhead) {
          this.lastSplitAhead = isAhead;
          this.splitDeltaEl.classList.toggle('text-emerald-300', isAhead);
          this.splitDeltaEl.classList.toggle('border-emerald-400/50', isAhead);
          this.splitDeltaEl.classList.toggle('text-rose-300', !isAhead);
          this.splitDeltaEl.classList.toggle('border-rose-400/50', !isAhead);
        }
      }

      const rpmScale = telemetry.rpmNormalized.toFixed(2);
      if (rpmScale !== this.lastRpmScale) {
        this.lastRpmScale = rpmScale;
        this.rpmBarEl.style.transform = `scaleX(${rpmScale})`;
      }
      const isRpmHigh = telemetry.rpmNormalized > 0.86;
      if (isRpmHigh !== this.lastRpmHigh) {
        this.lastRpmHigh = isRpmHigh;
        this.rpmBarEl.classList.toggle('rpm-bar-redline', isRpmHigh);
        this.rpmBarEl.classList.toggle('rpm-bar-normal', !isRpmHigh);
      }

      const nitroScale = telemetry.nitroNormalized.toFixed(2);
      if (nitroScale !== this.lastNitroScale) {
        this.lastNitroScale = nitroScale;
        this.nitroBarEl.style.transform = `scaleX(${nitroScale})`;
      }

      const speedLineOpacity =
        race.state === 'RACING' && (telemetry.isNitroActive || telemetry.speedKmh > 240)
          ? telemetry.isNitroActive
            ? 0.55
            : Math.min(0.45, ((telemetry.speedKmh - 240) / 80) * 0.45)
          : 0;
      const opacityStr = speedLineOpacity.toFixed(2);
      if (opacityStr !== this.lastSpeedLinesOpacity) {
        this.lastSpeedLinesOpacity = opacityStr;
        this.speedLinesEl.style.opacity = opacityStr;
      }
    }

    // Smooth 3D steering wheel rotation (touch drag or keyboard steering)
    if (!this.wheelDragging) {
      const targetDeg =
        this.cachedSettings.steeringMode === 'wheel' && Math.abs(telemetry.steerAngle) > 0.005
          ? Math.max(
              -MAX_WHEEL_ANGLE_DEG,
              Math.min(MAX_WHEEL_ANGLE_DEG, (telemetry.steerAngle / 0.44) * MAX_WHEEL_ANGLE_DEG)
            )
          : this.wheelTargetDeg;
      this.wheelAngleDeg += (targetDeg - this.wheelAngleDeg) * (1 - Math.exp(-14 * dt));
      if (Math.abs(this.wheelAngleDeg) < 0.2 && Math.abs(targetDeg) < 0.2) {
        this.wheelAngleDeg = 0;
      }
    } else {
      this.wheelAngleDeg = this.wheelTargetDeg;
    }

    // 12.5 Hz throttled minimap redraw
    if (this.minimapTimer >= MINIMAP_UPDATE_INTERVAL) {
      this.minimapTimer = 0;
      this.drawMinimap(telemetry, race);
    }
  }

  public dispose(): void {
    this.unsubscribeSettings?.();
    if (this.recalibrateFlashTimer !== null) {
      window.clearTimeout(this.recalibrateFlashTimer);
    }
    this.root.innerHTML = '';
  }

  private buildShell(): void {
    this.root.innerHTML = `
      <div id="hud-speed-lines" class="speed-lines-overlay"></div>
      <div class="relative w-full h-full flex flex-col justify-between">
        <!-- Top Row: Minimap + Position/Lap (Left) & LapTimer/Speed/Cam/Pause (Right) -->
        <div class="flex items-start justify-between gap-3">
          <div class="flex flex-col gap-1.5">
            <!-- Position & Lap strip -->
            <div class="flex items-center gap-2">
              <div id="hud-pos-wrap" class="hud-panel rounded-xl px-3 py-1.5 flex items-baseline gap-1 shadow-lg">
                <span id="hud-pos" class="text-lg font-black italic text-amber-400 tabular-nums leading-none">4TH</span>
                <span class="text-[11px] font-bold text-slate-300">/ <span id="hud-total-racers">4</span></span>
              </div>
              <div id="hud-tt-badge" class="hidden hud-panel rounded-xl px-2.5 py-1.5 text-[10px] font-black tracking-[0.16em] text-sky-300 uppercase shadow-lg">
                Time Trial
              </div>
              <div class="hud-panel rounded-xl px-3 py-1.5 flex items-baseline gap-1.5 shadow-lg">
                <span class="text-[10px] font-bold tracking-[0.18em] text-slate-300 uppercase">LAP</span>
                <span id="hud-lap-num" class="text-lg font-black text-white tabular-nums leading-none">1</span>
                <span class="text-[11px] font-bold text-slate-300">/ <span id="hud-total-laps">3</span></span>
              </div>
              <div id="hud-split-delta" class="hidden hud-panel rounded-xl px-2.5 py-1.5 border text-xs font-black tabular-nums shadow-lg"></div>
            </div>

            <!-- Minimap card -->
            <div class="hud-panel rounded-xl p-1.5 shadow-lg w-fit">
              <div class="flex items-center justify-between px-1 mb-0.5">
                <span id="hud-track-title" class="text-[8px] font-bold tracking-[0.2em] text-amber-400 uppercase">Nairobi Expressway</span>
              </div>
              <canvas id="hud-minimap" width="144" height="100" class="block rounded-lg bg-slate-950/55"></canvas>
            </div>
          </div>

          <div class="flex items-start gap-2">
            <!-- Lap timer block -->
            <div class="hud-panel rounded-xl px-3.5 py-2 text-right shadow-lg">
              <div class="text-[9px] font-bold tracking-[0.18em] text-slate-300 uppercase leading-none mb-0.5">Lap Time</div>
              <div id="hud-lap-time" class="text-base sm:text-lg font-extrabold tracking-tight text-white tabular-nums leading-tight">
                00:00.000
              </div>
              <div class="text-[10px] text-slate-300/85 tabular-nums mt-0.5">
                BEST <span id="hud-best-lap" class="text-sky-300 font-semibold">--:--.---</span>
              </div>
            </div>

            <!-- Speed & gear block -->
            <div class="hud-panel rounded-lg px-2.5 py-1.5 flex items-center gap-2 shadow-lg">
              <div class="text-right min-w-[46px]">
                <div id="hud-speed" class="text-lg sm:text-xl font-black italic tracking-tight text-white tabular-nums leading-none">0</div>
                <div class="text-[7px] font-bold tracking-[0.2em] text-slate-300 uppercase mt-0.5">KM/H</div>
                <div class="w-full h-1 rounded-full bg-slate-700/80 overflow-hidden mt-0.5">
                  <div id="hud-rpm-bar" class="w-full h-full rounded-full origin-left rpm-bar-normal" style="transform: scaleX(0.12);"></div>
                </div>
              </div>
              <div class="w-7 h-8 rounded-md bg-slate-950/75 border border-white/15 flex flex-col items-center justify-center">
                <span class="text-[7px] font-bold tracking-widest text-slate-400 uppercase leading-none">G</span>
                <span id="hud-gear" class="text-sm font-black text-amber-400 tabular-nums leading-none">1</span>
              </div>
            </div>

            <!-- Camera cycle button -->
            <button
              id="hud-cam-btn"
              type="button"
              aria-label="Cycle camera view"
              class="hud-interactive hud-panel w-12 h-12 rounded-xl flex flex-col items-center justify-center text-white hover:border-sky-400/70 active:scale-95 transition"
            >
              <svg class="w-4 h-4 text-sky-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M23 7l-7 5 7 5V7z"/>
                <rect x="1" y="5" width="15" height="14" rx="2"/>
              </svg>
              <span id="hud-cam-label" class="text-[7px] font-black tracking-wider text-slate-200 uppercase mt-0.5">CHASE</span>
            </button>

            <!-- Pause / Settings button -->
            <button
              id="hud-pause-btn"
              type="button"
              aria-label="Pause and controls settings"
              class="hud-interactive hud-panel w-12 h-12 rounded-xl flex items-center justify-center text-white hover:border-amber-400/70 active:scale-95 transition"
            >
              <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <rect x="6" y="4" width="4" height="16" rx="1" />
                <rect x="14" y="4" width="4" height="16" rx="1" />
              </svg>
            </button>
          </div>
        </div>

        <!-- Center Overlay: Countdown, Final Lap, Drift Badge -->
        <div class="fixed inset-0 pointer-events-none flex flex-col items-center justify-center gap-3">
          <div
            id="hud-countdown"
            class="hidden text-7xl sm:text-8xl font-black italic tracking-tight text-amber-400 drop-shadow-[0_6px_24px_rgba(0,0,0,0.8)]"
          ></div>
          <div
            id="hud-final-lap"
            class="hidden px-6 py-2 rounded-xl bg-amber-500/90 border-2 border-white text-slate-950 text-xl sm:text-2xl font-black italic tracking-[0.22em] uppercase shadow-2xl"
          >
            FINAL LAP
          </div>
          <div
            id="hud-finish-banner"
            class="hidden hud-panel rounded-2xl border-2 border-amber-400/80 px-7 py-4 flex-col items-center gap-1 shadow-2xl"
          >
            <svg class="w-8 h-8 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/>
              <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/>
              <path d="M4 22h16"/>
              <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/>
              <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/>
              <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>
            </svg>
            <div id="hud-finish-title" class="text-3xl sm:text-4xl font-black italic tracking-[0.14em] uppercase leading-none"></div>
            <div id="hud-finish-sub" class="text-[11px] font-bold tracking-[0.22em] text-slate-200 uppercase"></div>
          </div>
          <div
            id="hud-drift-badge"
            class="opacity-0 transition-opacity duration-150 px-3 py-1 rounded-full bg-sky-500/20 border border-sky-300/60 text-sky-200 text-[10px] font-black tracking-[0.26em] uppercase mt-2"
          >
            DRIFT +$50/S +NITRO
          </div>
        </div>

        <!-- Bottom Area: Nitro Meter Bar & Dynamic Controls Overlay -->
        <div id="hud-bottom-area" class="relative w-full h-36 sm:h-44">
          <div id="hud-controls-layer" class="absolute inset-0"></div>

          <!-- Sleek Center Nitro Bar -->
          <div class="absolute bottom-1 left-1/2 -translate-x-1/2 w-[min(260px,36vw)] pointer-events-none">
            <div class="flex items-center justify-between px-1 mb-0.5">
              <span class="text-[9px] font-black tracking-[0.24em] text-sky-300 uppercase">NITRO</span>
              <span class="text-[9px] font-bold tracking-wider text-slate-300/80 uppercase">N2O</span>
            </div>
            <div
              id="hud-nitro-wrap"
              class="w-full h-2.5 rounded-full bg-slate-950/75 border border-sky-300/35 p-0.5 overflow-hidden"
            >
              <div
                id="hud-nitro-bar"
                class="w-full h-full rounded-full origin-left transition-transform duration-75"
                style="transform: scaleX(1); background: linear-gradient(90deg, #0284c7, #38bdf8, #e0f2fe);"
              ></div>
            </div>
          </div>
        </div>
      </div>

      <!-- Pause / Controls Settings Modal -->
      <div
        id="hud-pause-modal"
        class="hud-interactive hidden fixed inset-0 z-50 items-center justify-center bg-slate-950/86 p-4"
      >
        <div class="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl bg-slate-900/95 border border-white/15 shadow-2xl p-4 sm:p-5">
          <div class="flex items-center justify-between border-b border-white/10 pb-3 mb-4">
            <div>
              <h2 class="text-lg font-black tracking-wide text-white uppercase">Paused // Controls</h2>
              <p class="text-[11px] text-slate-400">Changes apply immediately without resetting your race</p>
            </div>
            <div class="flex items-center gap-2">
              <button
                id="modal-garage-btn"
                type="button"
                class="px-3 py-2 rounded-lg text-xs font-bold uppercase tracking-wider bg-slate-800 border border-white/15 text-slate-200 hover:bg-slate-700 active:scale-95 transition flex items-center gap-1.5"
              >
                <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M3 10.5L12 4l9 6.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9.5z"/>
                </svg>
                <span>Garage</span>
              </button>
              <button
                id="modal-restart-btn"
                type="button"
                class="px-3 py-2 rounded-lg text-xs font-bold uppercase tracking-wider bg-slate-800 border border-white/15 text-slate-200 hover:bg-slate-700 active:scale-95 transition"
              >
                Restart
              </button>
              <button
                id="modal-resume-btn"
                type="button"
                class="px-4 py-2 rounded-lg text-xs font-black uppercase tracking-wider bg-amber-500 text-slate-950 hover:bg-amber-400 active:scale-95 transition"
              >
                Resume
              </button>
            </div>
          </div>

          <div id="modal-settings-body" class="space-y-3.5"></div>
        </div>
      </div>

      <!-- Post-Race Results Modal -->
      <div
        id="hud-results-modal"
        class="hud-interactive hidden fixed inset-0 z-50 items-center justify-center bg-slate-950/86 p-4"
      >
        <div class="w-full max-w-xl rounded-2xl bg-slate-900/95 border border-white/15 shadow-2xl p-5">
          <div id="hud-results-body"></div>
        </div>
      </div>
    `;

    this.trackTitleEl = this.root.querySelector('#hud-track-title') as HTMLElement;
    this.minimapCanvas = this.root.querySelector('#hud-minimap') as HTMLCanvasElement;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.positionWrapEl = this.root.querySelector('#hud-pos-wrap') as HTMLElement;
    this.timeTrialBadgeEl = this.root.querySelector('#hud-tt-badge') as HTMLElement;
    this.splitDeltaEl = this.root.querySelector('#hud-split-delta') as HTMLElement;
    this.speedLinesEl = this.root.querySelector('#hud-speed-lines') as HTMLElement;
    this.camBtnLabelEl = this.root.querySelector('#hud-cam-label') as HTMLElement;
    this.positionEl = this.root.querySelector('#hud-pos') as HTMLElement;
    this.totalRacersEl = this.root.querySelector('#hud-total-racers') as HTMLElement;
    this.lapCounterEl = this.root.querySelector('#hud-lap-num') as HTMLElement;
    this.totalLapsEl = this.root.querySelector('#hud-total-laps') as HTMLElement;
    this.lapTimeEl = this.root.querySelector('#hud-lap-time') as HTMLElement;
    this.bestLapEl = this.root.querySelector('#hud-best-lap') as HTMLElement;
    this.speedEl = this.root.querySelector('#hud-speed') as HTMLElement;
    this.gearEl = this.root.querySelector('#hud-gear') as HTMLElement;
    this.rpmBarEl = this.root.querySelector('#hud-rpm-bar') as HTMLElement;
    this.nitroBarEl = this.root.querySelector('#hud-nitro-bar') as HTMLElement;
    this.nitroWrapEl = this.root.querySelector('#hud-nitro-wrap') as HTMLElement;
    this.driftBadgeEl = this.root.querySelector('#hud-drift-badge') as HTMLElement;
    this.countdownEl = this.root.querySelector('#hud-countdown') as HTMLElement;
    this.finalLapBannerEl = this.root.querySelector('#hud-final-lap') as HTMLElement;
    this.finishBannerEl = this.root.querySelector('#hud-finish-banner') as HTMLElement;
    this.finishBannerTitleEl = this.root.querySelector('#hud-finish-title') as HTMLElement;
    this.finishBannerSubEl = this.root.querySelector('#hud-finish-sub') as HTMLElement;
    this.bottomAreaEl = this.root.querySelector('#hud-bottom-area') as HTMLElement;
    this.controlsLayerEl = this.root.querySelector('#hud-controls-layer') as HTMLElement;
    this.pauseModalEl = this.root.querySelector('#hud-pause-modal') as HTMLElement;
    this.resultsModalEl = this.root.querySelector('#hud-results-modal') as HTMLElement;
    this.resultsBodyEl = this.root.querySelector('#hud-results-body') as HTMLElement;

    const camBtn = this.root.querySelector('#hud-cam-btn') as HTMLButtonElement;
    camBtn.addEventListener('click', () => this.callbacks.onCycleCamera());

    const pauseBtn = this.root.querySelector('#hud-pause-btn') as HTMLButtonElement;
    pauseBtn.addEventListener('click', () => this.callbacks.onTogglePause());

    const resumeBtn = this.root.querySelector('#modal-resume-btn') as HTMLButtonElement;
    resumeBtn.addEventListener('click', () => {
      if (this.isPaused) this.callbacks.onTogglePause();
    });

    const garagePauseBtn = this.root.querySelector('#modal-garage-btn') as HTMLButtonElement;
    garagePauseBtn.addEventListener('click', () => {
      this.callbacks.onReturnToGarage();
    });

    const restartBtn = this.root.querySelector('#modal-restart-btn') as HTMLButtonElement;
    restartBtn.addEventListener('click', () => {
      this.callbacks.onRestart();
    });
  }

  private renderResultsModal(result: RaceResult): void {
    const posLabel = formatOrdinal(result.finalPosition);
    const posAccent =
      result.finalPosition === 1
        ? 'text-amber-400'
        : result.finalPosition === 2
          ? 'text-slate-200'
          : result.finalPosition === 3
            ? 'text-orange-400'
            : 'text-sky-300';

    const isTT = result.raceMode === 'time_trial';
    const headingText = isTT
      ? result.isNewRecord
        ? 'NEW RECORD'
        : 'RUN COMPLETE'
      : `${posLabel} PLACE`;
    const headerAccent = isTT ? (result.isNewRecord ? 'text-emerald-400' : 'text-sky-300') : posAccent;

    this.resultsBodyEl.innerHTML = `
      <div class="flex items-center justify-between border-b border-white/10 pb-3 mb-4">
        <div>
          <div class="text-[10px] font-bold tracking-[0.24em] text-amber-400 uppercase">${result.trackName} (${result.payoutMultiplier}x) // ${isTT ? 'Time Trial' : 'Race Complete'}</div>
          <h2 class="text-3xl font-black italic tracking-tight ${headerAccent} mt-0.5">${headingText}</h2>
        </div>
        <div class="text-right">
          <div class="text-[10px] font-bold tracking-[0.18em] text-slate-400 uppercase">Total Cash</div>
          <div class="text-2xl font-black text-emerald-300 tabular-nums">${formatCash(result.newTotalCash)}</div>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2.5 mb-4">
        <div class="rounded-xl bg-slate-800/65 border border-white/10 p-3">
          <div class="text-[10px] font-bold tracking-[0.16em] text-slate-400 uppercase">Total Time</div>
          <div class="text-lg font-extrabold text-white tabular-nums mt-0.5">${formatLapTime(result.totalRaceTimeMs)}</div>
        </div>
        <div class="rounded-xl bg-slate-800/65 border border-white/10 p-3">
          <div class="text-[10px] font-bold tracking-[0.16em] text-slate-400 uppercase">Best Lap</div>
          <div class="text-lg font-extrabold text-sky-300 tabular-nums mt-0.5">${
            result.bestLapTimeMs !== null ? formatLapTime(result.bestLapTimeMs) : '--:--.---'
          }</div>
        </div>
      </div>

      <div class="rounded-xl bg-slate-800/50 border border-white/10 p-3.5 space-y-2 mb-5">
        <div class="flex items-center justify-between text-sm">
          <span class="text-slate-300">${isTT ? 'Time Trial Completion' : `Podium Reward (${posLabel})`}</span>
          <span class="font-bold text-white tabular-nums">+${formatCash(result.podiumReward)}</span>
        </div>
        <div class="flex items-center justify-between text-sm">
          <span class="text-slate-300">Drift Bonus (${Math.floor(result.driftSeconds)}s x $50)</span>
          <span class="font-bold text-sky-300 tabular-nums">+${formatCash(result.driftBonus)}</span>
        </div>
        ${
          result.newRecordBonus > 0
            ? `<div class="flex items-center justify-between text-sm">
                 <span class="text-emerald-300 font-semibold">New Record Bonus</span>
                 <span class="font-black text-emerald-300 tabular-nums">+${formatCash(result.newRecordBonus)}</span>
               </div>`
            : ''
        }
        <div class="flex items-center justify-between pt-2 border-t border-white/10 text-base">
          <span class="font-black uppercase tracking-wider text-white">Total Earned</span>
          <span class="font-black text-emerald-400 tabular-nums">+${formatCash(result.totalEarned)}</span>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <button
          id="results-garage-btn"
          type="button"
          class="py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/20 text-white text-xs font-black uppercase tracking-wider active:scale-95 transition flex items-center justify-center gap-2"
        >
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 10.5L12 4l9 6.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9.5z"/>
          </svg>
          <span>Garage</span>
        </button>
        <button
          id="results-race-again-btn"
          type="button"
          class="py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black uppercase tracking-wider active:scale-95 transition flex items-center justify-center gap-2"
        >
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8"/>
            <path d="M3 3v5h5"/>
          </svg>
          <span>Race Again</span>
        </button>
      </div>
    `;

    const garageBtn = this.resultsBodyEl.querySelector('#results-garage-btn') as HTMLButtonElement;
    garageBtn.addEventListener('click', () => {
      this.callbacks.onReturnToGarage();
    });

    const againBtn = this.resultsBodyEl.querySelector('#results-race-again-btn') as HTMLButtonElement;
    againBtn.addEventListener('click', () => {
      this.callbacks.onRestart();
    });
  }

  private renderControlLayout(settings: ControlSettings): void {
    this.releaseWheelVisual();
    this.wheelButtonEl = null;
    this.wheelViewportRect = null;
    this.controlsLayerEl.innerHTML = '';

    if (settings.steeringMode === 'wheel') {
      const wheelOnRight = settings.wheelSide === 'right';
      const wheelEl = this.createSteeringWheelElement();
      wheelEl.className = `absolute bottom-1 ${wheelOnRight ? 'right-1' : 'left-1'}`;
      this.controlsLayerEl.appendChild(wheelEl);

      const pedalGroup = this.createPedalCluster(settings.autoAccelerate, wheelOnRight ? 'left' : 'right');
      pedalGroup.className = `absolute bottom-2 ${wheelOnRight ? 'left-1' : 'right-1'} flex items-end gap-2`;
      this.controlsLayerEl.appendChild(pedalGroup);
      return;
    }

    if (settings.steeringMode === 'arrows') {
      if (settings.arrowLayout === 'grouped') {
        const arrowCluster = document.createElement('div');
        arrowCluster.className = 'absolute bottom-2 left-1 flex items-center gap-2.5';
        arrowCluster.appendChild(this.createArrowButton('left'));
        arrowCluster.appendChild(this.createArrowButton('right'));
        this.controlsLayerEl.appendChild(arrowCluster);

        const pedalGroup = this.createPedalCluster(settings.autoAccelerate, 'right');
        pedalGroup.className = 'absolute bottom-2 right-1 flex items-end gap-2';
        this.controlsLayerEl.appendChild(pedalGroup);
      } else {
        const leftStack = document.createElement('div');
        leftStack.className = 'absolute bottom-2 left-1 flex items-end gap-2';
        leftStack.appendChild(this.createArrowButton('left'));
        leftStack.appendChild(this.createBrakeButton(true));
        this.controlsLayerEl.appendChild(leftStack);

        const rightStack = document.createElement('div');
        rightStack.className = 'absolute bottom-2 right-1 flex items-end gap-2';
        const rightPedals = document.createElement('div');
        rightPedals.className = 'flex items-end gap-2';
        if (!settings.autoAccelerate) {
          rightPedals.appendChild(this.createGasButton(true));
        }
        rightPedals.appendChild(this.createNitroButton(true));
        rightStack.appendChild(rightPedals);
        rightStack.appendChild(this.createArrowButton('right'));
        this.controlsLayerEl.appendChild(rightStack);
      }
      return;
    }

    // Tilt mode: clean viewport
    const leftPedals = document.createElement('div');
    leftPedals.className = 'absolute bottom-2 left-1 flex items-end gap-2';
    leftPedals.appendChild(this.createBrakeButton(false));
    this.controlsLayerEl.appendChild(leftPedals);

    const rightPedals = document.createElement('div');
    rightPedals.className = 'absolute bottom-2 right-1 flex items-end gap-2';
    if (!settings.autoAccelerate) {
      rightPedals.appendChild(this.createGasButton(false));
    }
    rightPedals.appendChild(this.createNitroButton(false));
    this.controlsLayerEl.appendChild(rightPedals);
  }

  private createPedalCluster(autoAccelerate: boolean, side: 'left' | 'right'): HTMLElement {
    const cluster = document.createElement('div');
    const brake = this.createBrakeButton(false);
    const nitro = this.createNitroButton(false);

    if (side === 'left') {
      cluster.appendChild(nitro);
      cluster.appendChild(brake);
      if (!autoAccelerate) cluster.appendChild(this.createGasButton(false));
    } else {
      cluster.appendChild(brake);
      if (!autoAccelerate) cluster.appendChild(this.createGasButton(false));
      cluster.appendChild(nitro);
    }
    return cluster;
  }

  private createSteeringWheelElement(): HTMLElement {
    const wrapper = document.createElement('div');
    const btn = document.createElement('div');
    btn.className =
      'hud-interactive relative w-32 h-32 sm:w-36 sm:h-36 rounded-full border border-white/15 bg-transparent flex items-center justify-center cursor-grab active:cursor-grabbing';

    wrapper.appendChild(btn);
    this.wheelButtonEl = btn;
    this.wheelViewportRect = null;

    const getPointerAngle = (clientX: number, clientY: number): number => {
      const rect = btn.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      return (Math.atan2(clientY - cy, clientX - cx) * 180) / Math.PI;
    };

    const normalizeDelta = (deg: number): number => {
      let d = deg;
      while (d > 180) d -= 360;
      while (d < -180) d += 360;
      return d;
    };

    btn.addEventListener('pointerdown', (e) => {
      if (this.wheelPointerId !== null) return;
      e.preventDefault();
      this.wheelPointerId = e.pointerId;
      btn.setPointerCapture(e.pointerId);
      this.wheelDragging = true;
      this.wheelStartAngle = getPointerAngle(e.clientX, e.clientY);
      this.wheelBaseOffset = this.wheelAngleDeg;
    });

    btn.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.wheelPointerId) return;
      e.preventDefault();
      const current = getPointerAngle(e.clientX, e.clientY);
      const delta = normalizeDelta(current - this.wheelStartAngle);
      const clamped = Math.max(
        -MAX_WHEEL_ANGLE_DEG,
        Math.min(MAX_WHEEL_ANGLE_DEG, this.wheelBaseOffset + delta)
      );
      this.wheelTargetDeg = clamped;
      this.input.setWheelSteer(clamped / MAX_WHEEL_ANGLE_DEG);
    });

    const endDrag = (e: PointerEvent) => {
      if (e.pointerId !== this.wheelPointerId) return;
      this.wheelPointerId = null;
      this.wheelDragging = false;
      this.wheelTargetDeg = 0;
      this.input.setWheelSteer(0);
    };

    btn.addEventListener('pointerup', endDrag);
    btn.addEventListener('pointercancel', endDrag);
    btn.addEventListener('lostpointercapture', endDrag);

    return wrapper;
  }

  private releaseWheelVisual(): void {
    this.wheelPointerId = null;
    this.wheelDragging = false;
    this.wheelTargetDeg = 0;
    this.wheelAngleDeg = 0;
    this.input.setWheelSteer(0);
  }

  private createArrowButton(dir: 'left' | 'right'): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', dir === 'left' ? 'Steer left' : 'Steer right');
    btn.className =
      'hud-interactive hud-control-btn w-20 h-20 sm:w-22 sm:h-22 rounded-2xl flex items-center justify-center text-white shadow-lg';
    btn.innerHTML =
      dir === 'left'
        ? `<svg class="w-10 h-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>`
        : `<svg class="w-10 h-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>`;

    this.bindHoldButton(btn, (pressed) => this.input.setArrowState(dir, pressed));
    return btn;
  }

  private createBrakeButton(compact: boolean): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Brake and drift');
    btn.className = `hud-interactive hud-control-btn is-brake ${
      compact ? 'w-12 h-12 rounded-xl' : 'w-13 h-17 sm:w-14 sm:h-18 rounded-xl'
    } flex flex-col items-center justify-center text-red-100 shadow-lg`;
    btn.innerHTML = `
      <svg class="w-4 h-4 mb-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
        <rect x="4" y="4" width="16" height="16" rx="3"/>
        <path d="M8 10h8M8 14h8"/>
      </svg>
      <span class="text-[8px] font-black tracking-widest uppercase">BRK</span>
    `;
    this.bindHoldButton(btn, (pressed) => this.input.setPedalState('brake', pressed));
    return btn;
  }

  private createGasButton(compact: boolean): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Accelerate');
    btn.className = `hud-interactive hud-control-btn is-gas ${
      compact ? 'w-12 h-15 rounded-xl' : 'w-13 h-18 sm:w-14 sm:h-20 rounded-xl'
    } flex flex-col items-center justify-center text-emerald-100 shadow-lg`;
    btn.innerHTML = `
      <svg class="w-4 h-4 mb-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 19V5"/>
        <path d="M6 11l6-6 6 6"/>
      </svg>
      <span class="text-[8px] font-black tracking-widest uppercase">GAS</span>
    `;
    this.bindHoldButton(btn, (pressed) => this.input.setPedalState('throttle', pressed));
    return btn;
  }

  private createNitroButton(compact: boolean): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Activate nitro');
    btn.className = `hud-interactive hud-control-btn is-nitro ${
      compact ? 'w-12 h-12 rounded-full' : 'w-14 h-14 sm:w-15 sm:h-15 rounded-full'
    } flex flex-col items-center justify-center text-sky-100 shadow-lg`;
    btn.innerHTML = `
      <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
        <path d="M13 2L4 14h7l-1 8 10-12h-7l0-8z"/>
      </svg>
      <span class="text-[8px] font-black tracking-widest uppercase mt-0.5">N2O</span>
    `;
    this.bindHoldButton(btn, (pressed) => this.input.setPedalState('nitro', pressed));
    return btn;
  }

  private bindHoldButton(btn: HTMLButtonElement, onChange: (pressed: boolean) => void): void {
    const activePointers = new Set<number>();

    const sync = () => {
      const pressed = activePointers.size > 0;
      btn.classList.toggle('is-active', pressed);
      onChange(pressed);
    };

    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      activePointers.add(e.pointerId);
      btn.setPointerCapture(e.pointerId);
      sync();
    });

    const release = (e: PointerEvent) => {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.delete(e.pointerId);
      sync();
    };

    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
  }

  private renderModalContent(settings: ControlSettings): void {
    const body = this.root.querySelector('#modal-settings-body') as HTMLElement;
    if (!body) return;

    const pillClass = (active: boolean) =>
      active
        ? 'bg-sky-500/25 border-sky-400 text-white font-bold'
        : 'bg-slate-800/80 border-white/10 text-slate-300 hover:border-white/30';

    body.innerHTML = `
      <div>
        <div class="text-[11px] font-bold tracking-[0.18em] text-slate-400 uppercase mb-2">Steering Mode</div>
        <div class="grid grid-cols-3 gap-2">
          ${(['wheel', 'arrows', 'tilt'] as SteeringMode[])
            .map(
              (mode) => `
            <button
              type="button"
              data-steering-mode="${mode}"
              class="py-2.5 px-3 rounded-xl border text-xs uppercase tracking-wider transition active:scale-95 ${pillClass(
                settings.steeringMode === mode
              )}"
            >
              ${mode === 'wheel' ? 'Steering Wheel' : mode === 'arrows' ? 'Left / Right' : 'Tilt-to-Steer'}
            </button>
          `
            )
            .join('')}
        </div>
      </div>

      ${
        settings.steeringMode === 'wheel'
          ? `
        <div>
          <div class="text-[11px] font-bold tracking-[0.18em] text-slate-400 uppercase mb-2">Wheel Position (Mirrors HUD)</div>
          <div class="grid grid-cols-2 gap-2">
            ${(['left', 'right'] as WheelSide[])
              .map(
                (side) => `
              <button
                type="button"
                data-wheel-side="${side}"
                class="py-2 px-3 rounded-xl border text-xs uppercase tracking-wider transition ${pillClass(
                  settings.wheelSide === side
                )}"
              >
                ${side === 'left' ? 'Bottom Left' : 'Bottom Right'}
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      `
          : ''
      }

      ${
        settings.steeringMode === 'arrows'
          ? `
        <div>
          <div class="text-[11px] font-bold tracking-[0.18em] text-slate-400 uppercase mb-2">Arrow Button Layout</div>
          <div class="grid grid-cols-2 gap-2">
            ${(['grouped', 'split'] as ArrowLayout[])
              .map(
                (layout) => `
              <button
                type="button"
                data-arrow-layout="${layout}"
                class="py-2 px-3 rounded-xl border text-xs uppercase tracking-wider transition ${pillClass(
                  settings.arrowLayout === layout
                )}"
              >
                ${layout === 'grouped' ? 'Grouped (Left)' : 'Split (Left & Right)'}
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      `
          : ''
      }

      ${
        settings.steeringMode === 'tilt'
          ? `
        <div class="rounded-xl bg-slate-800/55 border border-white/10 p-3 space-y-3">
          <div>
            <div class="flex items-center justify-between mb-1.5">
              <span class="text-[11px] font-bold tracking-[0.18em] text-slate-300 uppercase">Tilt Sensitivity</span>
              <span id="modal-tilt-val" class="text-xs font-black text-sky-300 tabular-nums">${settings.tiltSensitivity.toFixed(2)}x</span>
            </div>
            <input
              id="modal-tilt-slider"
              type="range"
              min="0.5"
              max="2.0"
              step="0.05"
              value="${settings.tiltSensitivity}"
              class="atomic-slider"
            />
          </div>
          <div class="flex items-center justify-between gap-3">
            <span class="text-[11px] text-slate-400">Hold device comfortably in landscape, then recalibrate zero (±4° deadzone).</span>
            <button
              id="modal-recalibrate-btn"
              type="button"
              class="shrink-0 px-3 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 border border-white/15 text-[11px] font-bold uppercase tracking-wider text-white transition active:scale-95"
            >
              Recalibrate Center
            </button>
          </div>
        </div>
      `
          : ''
      }

      <div class="flex items-center justify-between rounded-xl bg-slate-800/55 border border-white/10 px-3.5 py-2.5">
        <div>
          <div class="text-xs font-bold uppercase tracking-wider text-white">Auto-Accelerate</div>
          <div class="text-[11px] text-slate-400">Turn off to display a manual Gas pedal next to Brake</div>
        </div>
        <button
          id="modal-auto-accel-btn"
          type="button"
          class="relative w-12 h-7 rounded-full border transition ${
            settings.autoAccelerate
              ? 'bg-emerald-500/80 border-emerald-300'
              : 'bg-slate-700 border-white/20'
          }"
          aria-pressed="${settings.autoAccelerate}"
        >
          <span
            class="block w-5 h-5 rounded-full bg-white shadow transition-transform ${
              settings.autoAccelerate ? 'translate-x-6' : 'translate-x-1'
            }"
          ></span>
        </button>
      </div>

      <div class="rounded-xl bg-slate-800/55 border border-white/10 px-3.5 py-2.5 space-y-2.5">
        <div class="flex items-center justify-between">
          <div>
            <div class="text-xs font-bold uppercase tracking-wider text-white">Sound Effects</div>
            <div class="text-[11px] text-slate-400">Synthesized engine, turbo, drift, nitro & SFX</div>
          </div>
          <button
            id="modal-sound-btn"
            type="button"
            class="relative w-12 h-7 rounded-full border transition ${
              settings.soundEnabled
                ? 'bg-sky-500/80 border-sky-300'
                : 'bg-slate-700 border-white/20'
            }"
            aria-pressed="${settings.soundEnabled}"
          >
            <span
              class="block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                settings.soundEnabled ? 'translate-x-6' : 'translate-x-1'
              }"
            ></span>
          </button>
        </div>
        <div>
          <div class="flex items-center justify-between mb-1">
            <span class="text-[10px] font-bold tracking-[0.16em] text-slate-300 uppercase">Master Volume</span>
            <span id="modal-vol-val" class="text-[11px] font-black text-sky-300 tabular-nums">${Math.round(settings.masterVolume * 100)}%</span>
          </div>
          <input
            id="modal-vol-slider"
            type="range"
            min="0"
            max="1"
            step="0.05"
            value="${settings.masterVolume}"
            class="atomic-slider"
          />
        </div>
      </div>

      <div class="rounded-xl bg-slate-800/55 border border-white/10 px-3.5 py-2.5 space-y-2.5">
        <div>
          <div class="text-[11px] font-bold tracking-[0.18em] text-slate-300 uppercase mb-1.5">Graphics Quality</div>
          <div class="grid grid-cols-3 gap-2">
            ${(['low', 'medium', 'high'] as GraphicsQuality[])
              .map(
                (q) => `
              <button
                type="button"
                data-graphics-quality="${q}"
                class="py-2 rounded-lg border text-[11px] font-black uppercase tracking-wider transition ${pillClass(
                  settings.graphicsQuality === q
                )}"
              >
                ${q.toUpperCase()}
              </button>
            `
              )
              .join('')}
          </div>
        </div>
        <div class="flex items-center justify-between pt-1">
          <div>
            <div class="text-xs font-bold uppercase tracking-wider text-white">Haptic Feedback</div>
            <div class="text-[11px] text-slate-400">Native Android vibration on shifts, nitro & impacts</div>
          </div>
          <button
            id="modal-haptics-btn"
            type="button"
            class="relative w-12 h-7 rounded-full border transition ${
              settings.hapticsEnabled
                ? 'bg-emerald-500/80 border-emerald-300'
                : 'bg-slate-700 border-white/20'
            }"
            aria-pressed="${settings.hapticsEnabled}"
          >
            <span
              class="block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                settings.hapticsEnabled ? 'translate-x-6' : 'translate-x-1'
              }"
            ></span>
          </button>
        </div>
      </div>

      <div class="text-[10px] text-slate-400/90 flex flex-wrap gap-x-4 gap-y-1 pt-1">
        <span>Keyboard: <strong class="text-slate-200">A/D or Arrows</strong> Steer</span>
        <span><strong class="text-slate-200">W/Up</strong> Gas</span>
        <span><strong class="text-slate-200">S/Down</strong> Brake / Drift</span>
        <span><strong class="text-slate-200">Space</strong> Nitro</span>
        <span><strong class="text-slate-200">Esc</strong> Pause</span>
      </div>
    `;

    body.querySelectorAll('[data-steering-mode]').forEach((el) => {
      el.addEventListener('click', () => {
        const mode = el.getAttribute('data-steering-mode') as SteeringMode;
        this.input.updateSettings({ steeringMode: mode });
      });
    });

    body.querySelectorAll('[data-wheel-side]').forEach((el) => {
      el.addEventListener('click', () => {
        const wheelSide = el.getAttribute('data-wheel-side') as WheelSide;
        this.input.updateSettings({ wheelSide });
      });
    });

    body.querySelectorAll('[data-arrow-layout]').forEach((el) => {
      el.addEventListener('click', () => {
        const arrowLayout = el.getAttribute('data-arrow-layout') as ArrowLayout;
        this.input.updateSettings({ arrowLayout });
      });
    });

    const tiltSlider = body.querySelector('#modal-tilt-slider') as HTMLInputElement | null;
    const tiltVal = body.querySelector('#modal-tilt-val') as HTMLElement | null;
    if (tiltSlider && tiltVal) {
      tiltSlider.addEventListener('input', () => {
        const val = parseFloat(tiltSlider.value);
        tiltVal.textContent = `${val.toFixed(2)}x`;
        this.input.updateSettings({ tiltSensitivity: val });
      });
    }

    const recalBtn = body.querySelector('#modal-recalibrate-btn') as HTMLButtonElement | null;
    if (recalBtn) {
      recalBtn.addEventListener('click', () => {
        this.input.recalibrateTilt();
        recalBtn.textContent = 'Calibrated';
        if (this.recalibrateFlashTimer !== null) {
          window.clearTimeout(this.recalibrateFlashTimer);
        }
        this.recalibrateFlashTimer = window.setTimeout(() => {
          recalBtn.textContent = 'Recalibrate Center';
          this.recalibrateFlashTimer = null;
        }, 1200);
      });
    }

    const autoBtn = body.querySelector('#modal-auto-accel-btn') as HTMLButtonElement | null;
    if (autoBtn) {
      autoBtn.addEventListener('click', () => {
        this.input.updateSettings({ autoAccelerate: !this.input.getSettings().autoAccelerate });
      });
    }

    const soundBtn = body.querySelector('#modal-sound-btn') as HTMLButtonElement | null;
    if (soundBtn) {
      soundBtn.addEventListener('click', () => {
        this.input.updateSettings({ soundEnabled: !this.input.getSettings().soundEnabled });
      });
    }

    const volSlider = body.querySelector('#modal-vol-slider') as HTMLInputElement | null;
    const volVal = body.querySelector('#modal-vol-val') as HTMLElement | null;
    if (volSlider && volVal) {
      volSlider.addEventListener('input', () => {
        const val = parseFloat(volSlider.value);
        volVal.textContent = `${Math.round(val * 100)}%`;
        this.input.updateSettings({ masterVolume: val });
      });
    }

    body.querySelectorAll('[data-graphics-quality]').forEach((el) => {
      el.addEventListener('click', () => {
        const q = el.getAttribute('data-graphics-quality') as GraphicsQuality;
        this.input.updateSettings({ graphicsQuality: q });
      });
    });

    const hapticsBtn = body.querySelector('#modal-haptics-btn') as HTMLButtonElement | null;
    if (hapticsBtn) {
      hapticsBtn.addEventListener('click', () => {
        this.input.updateSettings({ hapticsEnabled: !this.input.getSettings().hapticsEnabled });
      });
    }
  }

  private mapToMinimap(x: number, z: number, width: number, height: number): [number, number] {
    const pad = 12;
    const { minX, maxX, minZ, maxZ } = this.minimapData.bounds;
    const spanX = Math.max(maxX - minX, 1);
    const spanZ = Math.max(maxZ - minZ, 1);
    const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanZ);
    const offsetX = (width - spanX * scale) * 0.5;
    const offsetY = (height - spanZ * scale) * 0.5;
    this.minimapPt[0] = offsetX + (x - minX) * scale;
    this.minimapPt[1] = offsetY + (z - minZ) * scale;
    return this.minimapPt;
  }

  private prerenderMinimapTrack(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = 144;
    canvas.height = 100;
    const ctx = canvas.getContext('2d')!;
    const pts = this.minimapData.points;
    if (pts.length === 0) return canvas;

    ctx.beginPath();
    pts.forEach((p, idx) => {
      const [mx, my] = this.mapToMinimap(p.x, p.z, canvas.width, canvas.height);
      if (idx === 0) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    });
    ctx.closePath();

    ctx.strokeStyle = 'rgba(248, 250, 252, 0.28)';
    ctx.lineWidth = 7;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.strokeStyle = 'rgba(241, 245, 249, 0.9)';
    ctx.lineWidth = 3;
    ctx.stroke();

    const sp = this.minimapData.startPoint;
    const [sx, sy] = this.mapToMinimap(sp.x, sp.z, canvas.width, canvas.height);
    const nx = -sp.dz;
    const ny = sp.dx;
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(sx - nx * 6, sy - ny * 6);
    ctx.lineTo(sx + nx * 6, sy + ny * 6);
    ctx.stroke();

    return canvas;
  }

  private drawMinimap(telemetry: VehicleTelemetry, race: RaceSnapshot): void {
    const ctx = this.minimapCtx;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(this.minimapStaticCanvas, 0, 0);

    // Draw AI opponent colored dots
    for (const opp of race.opponents) {
      const [ox, oy] = this.mapToMinimap(opp.x, opp.z, w, h);
      ctx.beginPath();
      ctx.arc(ox, oy, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = opp.color;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
    }

    // Draw player directional arrow on top
    const [px, py] = this.mapToMinimap(telemetry.position.x, telemetry.position.z, w, h);
    const angle = Math.atan2(-Math.cos(telemetry.heading), -Math.sin(telemetry.heading));

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);

    ctx.fillStyle = telemetry.isNitroActive ? '#38bdf8' : '#ef4444';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(7, 0);
    ctx.lineTo(-5, -4.5);
    ctx.lineTo(-2.8, 0);
    ctx.lineTo(-5, 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function formatLapTime(ms: number): string {
  const totalMs = Math.max(0, Math.floor(ms));
  const minutes = Math.floor(totalMs / 60000);
  const seconds = Math.floor((totalMs % 60000) / 1000);
  const millis = totalMs % 1000;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

function formatOrdinal(pos: number): string {
  if (pos === 1) return '1ST';
  if (pos === 2) return '2ND';
  if (pos === 3) return '3RD';
  return `${pos}TH`;
}

function formatCash(amount: number): string {
  return `$${Math.round(amount).toLocaleString('en-US')}`;
}
