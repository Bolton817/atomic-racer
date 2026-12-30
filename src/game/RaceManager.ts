import type {
  MinimapOpponent,
  RaceMode,
  RaceResult,
  RaceSnapshot,
  RaceState,
  TrackConfig,
  VehicleTelemetry,
} from '../types/game';
import type { AIRacer } from './AIRacer';
import type { SaveManager } from './SaveManager';

const TOTAL_LAPS = 3;
const COUNTDOWN_DURATION_SEC = 3.0;
const GO_BANNER_DURATION_SEC = 0.9;
const FINAL_LAP_BANNER_SEC = 2.2;
const PODIUM_REWARDS = [2500, 1500, 900, 600, 500, 420, 350, 300, 250];
const TIME_TRIAL_BASE_REWARD = 1200;
const NEW_RECORD_BONUS = 800;
const DRIFT_BONUS_PER_SEC = 50;

interface RacerProgressState {
  id: string;
  isPlayer: boolean;
  completedLaps: number;
  checkpointStage: number; // 0 -> 1(0.25) -> 2(0.50) -> 3(0.75) -> wrap(1.0)
  prevT: number;
  lapProgress: number;
  hasStarted: boolean;
  finished: boolean;
  finishTimeMs: number | null;
  totalProgress: number;
}

export interface LapCompleteInfo {
  lapTimeMs: number;
  previousBestLapMs: number | null;
  isNewBest: boolean;
}

export class RaceManager {
  private trackConfig: TrackConfig;
  private raceMode: RaceMode = 'race';
  private readonly saveManager: SaveManager;
  private readonly totalLaps = TOTAL_LAPS;

  private state: RaceState = 'COUNTDOWN';
  private countdownTimer = COUNTDOWN_DURATION_SEC;
  private goBannerTimer = 0;
  private finalLapBannerTimer = 0;
  private finalLapShown = false;

  private totalRaceTimeMs = 0;
  private currentLapTimeMs = 0;
  private bestLapTimeMs: number | null = null;
  private priorTrackBestMs: number | null = null;
  private totalDriftSeconds = 0;
  private playerPosition = 9;
  private lapHadCollision = false;
  private beatSavedGhostThisRun = false;
  private isNewRecordThisRun = false;
  private hasGhost = false;
  private splitDeltaSec: number | null = null;
  private result: RaceResult | null = null;
  private finishElapsedSec = 0;

  private onLapCompleted: ((info: LapCompleteInfo) => void) | null = null;
  private racers = new Map<string, RacerProgressState>();
  private readonly standingsScratch: RacerProgressState[] = [];
  private readonly minimapOpponentsScratch: MinimapOpponent[] = [];
  private lastSnapshot: RaceSnapshot;

  constructor(trackConfig: TrackConfig, saveManager: SaveManager) {
    this.trackConfig = trackConfig;
    this.saveManager = saveManager;
    this.lastSnapshot = this.buildSnapshot([]);
  }

  public setTrack(trackConfig: TrackConfig): void {
    this.trackConfig = trackConfig;
  }

  public setRaceMode(mode: RaceMode): void {
    this.raceMode = mode;
  }

  public getRaceMode(): RaceMode {
    return this.raceMode;
  }

  public setLapCompleteListener(listener: ((info: LapCompleteInfo) => void) | null): void {
    this.onLapCompleted = listener;
  }

  public markPlayerCollision(): void {
    if (this.state === 'RACING') {
      this.lapHadCollision = true;
    }
  }

  public setGhostFeedback(hasGhost: boolean, splitDeltaSec: number | null): void {
    this.hasGhost = hasGhost;
    this.splitDeltaSec = splitDeltaSec;
  }

  public reset(playerProgress: number, aiRacers: readonly AIRacer[], hasGhost = false): void {
    this.state = 'COUNTDOWN';
    this.countdownTimer = COUNTDOWN_DURATION_SEC;
    this.goBannerTimer = 0;
    this.finalLapBannerTimer = 0;
    this.finalLapShown = false;

    this.totalRaceTimeMs = 0;
    this.currentLapTimeMs = 0;
    this.bestLapTimeMs = null;
    this.priorTrackBestMs = this.saveManager.getBestLapTime(this.trackConfig.id);
    this.totalDriftSeconds = 0;
    this.lapHadCollision = false;
    this.beatSavedGhostThisRun = false;
    this.isNewRecordThisRun = false;
    this.hasGhost = hasGhost;
    this.splitDeltaSec = null;
    this.playerPosition = this.raceMode === 'time_trial' ? 1 : 1 + aiRacers.length;
    this.result = null;
    this.finishElapsedSec = 0;

    this.racers.clear();
    this.racers.set('player', this.createInitialRacerState('player', true, playerProgress));
    if (this.raceMode === 'race') {
      for (const ai of aiRacers) {
        this.racers.set(ai.id, this.createInitialRacerState(ai.id, false, ai.trackProgress));
      }
    }

    this.recomputeStandings();
    this.lastSnapshot = this.buildSnapshot(aiRacers);
  }

  public isMovementLocked(): boolean {
    return this.state === 'COUNTDOWN';
  }

  public isFinished(): boolean {
    return this.state === 'FINISHED';
  }

  public isPlayerOnActiveLap(): boolean {
    if (this.state !== 'RACING') return false;
    return this.racers.get('player')?.hasStarted ?? false;
  }

  public getCurrentLapTimeMs(): number {
    return this.currentLapTimeMs;
  }

  public getTotalProgress(racerId: string): number {
    return this.racers.get(racerId)?.totalProgress ?? 0;
  }

  public getSnapshot(): RaceSnapshot {
    return this.lastSnapshot;
  }

  public update(
    dt: number,
    playerTelemetry: VehicleTelemetry,
    aiRacers: readonly AIRacer[]
  ): RaceSnapshot {
    if (this.state === 'COUNTDOWN') {
      this.countdownTimer = Math.max(0, this.countdownTimer - dt);
      if (this.countdownTimer <= 0) {
        this.state = 'RACING';
        this.goBannerTimer = GO_BANNER_DURATION_SEC;
      }
      this.lastSnapshot = this.buildSnapshot(aiRacers);
      return this.lastSnapshot;
    }

    if (this.goBannerTimer > 0) {
      this.goBannerTimer = Math.max(0, this.goBannerTimer - dt);
    }
    if (this.finalLapBannerTimer > 0) {
      this.finalLapBannerTimer = Math.max(0, this.finalLapBannerTimer - dt);
    }

    if (this.state === 'FINISHED') {
      this.finishElapsedSec += dt;
      this.lastSnapshot = this.buildSnapshot(aiRacers);
      return this.lastSnapshot;
    }

    const playerRacer = this.racers.get('player');
    if (playerRacer && !playerRacer.finished) {
      this.totalRaceTimeMs += dt * 1000;
      this.currentLapTimeMs += dt * 1000;

      if (playerTelemetry.isDrifting) {
        this.totalDriftSeconds += dt;
        if (this.totalDriftSeconds >= 10) {
          this.saveManager.completeMilestone('drift_king');
        }
      }

      if (playerTelemetry.wallImpactIntensity > 0.14) {
        this.lapHadCollision = true;
      }

      const completedLap = this.advanceRacerProgress(playerRacer, playerTelemetry.trackProgress);
      if (completedLap) {
        const lapMs = this.currentLapTimeMs;
        const prevSessionBest = this.bestLapTimeMs;
        const effectivePriorBest =
          prevSessionBest === null
            ? this.priorTrackBestMs
            : this.priorTrackBestMs === null
              ? prevSessionBest
              : Math.min(prevSessionBest, this.priorTrackBestMs);

        const isNewBest = effectivePriorBest === null || lapMs < effectivePriorBest;

        if (this.bestLapTimeMs === null || lapMs < this.bestLapTimeMs) {
          this.bestLapTimeMs = lapMs;
        }
        if (this.priorTrackBestMs !== null && lapMs < this.priorTrackBestMs) {
          this.isNewRecordThisRun = true;
          if (this.raceMode === 'time_trial' && this.hasGhost) {
            this.beatSavedGhostThisRun = true;
          }
        } else if (this.priorTrackBestMs === null && this.raceMode === 'time_trial') {
          this.isNewRecordThisRun = true;
        }

        if (!this.lapHadCollision) {
          this.saveManager.completeMilestone('clean_lap');
        }
        this.lapHadCollision = false;

        this.onLapCompleted?.({
          lapTimeMs: lapMs,
          previousBestLapMs: effectivePriorBest,
          isNewBest,
        });

        this.currentLapTimeMs = 0;

        if (playerRacer.completedLaps === this.totalLaps - 1 && !this.finalLapShown) {
          this.finalLapShown = true;
          this.finalLapBannerTimer = FINAL_LAP_BANNER_SEC;
        }

        if (playerRacer.completedLaps >= this.totalLaps) {
          playerRacer.finished = true;
          playerRacer.finishTimeMs = this.totalRaceTimeMs;
        }
      }
    }

    if (this.raceMode === 'race') {
      for (const ai of aiRacers) {
        const aiRacer = this.racers.get(ai.id);
        if (!aiRacer || aiRacer.finished) continue;
        const completed = this.advanceRacerProgress(aiRacer, ai.trackProgress);
        if (completed && aiRacer.completedLaps >= this.totalLaps) {
          aiRacer.finished = true;
          aiRacer.finishTimeMs = this.totalRaceTimeMs;
        }
      }
    }

    this.recomputeStandings();

    if (playerRacer && playerRacer.finished && this.state === 'RACING') {
      this.state = 'FINISHED';
      const mult = this.trackConfig.payoutMultiplier;
      const posIndex = Math.max(0, Math.min(PODIUM_REWARDS.length - 1, this.playerPosition - 1));
      const podiumReward =
        this.raceMode === 'time_trial'
          ? Math.round(TIME_TRIAL_BASE_REWARD * mult)
          : Math.round(PODIUM_REWARDS[posIndex] * mult);
      const driftBonus = Math.round(Math.floor(this.totalDriftSeconds) * DRIFT_BONUS_PER_SEC * mult);
      const newRecordBonus =
        this.raceMode === 'time_trial' && this.isNewRecordThisRun ? NEW_RECORD_BONUS : 0;
      const totalEarned = podiumReward + driftBonus + newRecordBonus;

      if (this.raceMode === 'race' && this.playerPosition === 1) {
        this.saveManager.completeMilestone('first_victory');
      }
      if (this.beatSavedGhostThisRun) {
        this.saveManager.completeMilestone('ghost_buster');
      }

      const updatedSave = this.saveManager.recordRaceResult(
        this.trackConfig.id,
        totalEarned,
        this.bestLapTimeMs
      );

      this.result = {
        raceMode: this.raceMode,
        trackName: this.trackConfig.name,
        payoutMultiplier: mult,
        finalPosition: this.playerPosition,
        totalRaceTimeMs: this.totalRaceTimeMs,
        bestLapTimeMs: this.bestLapTimeMs,
        driftSeconds: this.totalDriftSeconds,
        podiumReward,
        driftBonus,
        newRecordBonus,
        isNewRecord: this.isNewRecordThisRun,
        totalEarned,
        newTotalCash: updatedSave.cash,
      };
    }

    this.lastSnapshot = this.buildSnapshot(aiRacers);
    return this.lastSnapshot;
  }

  private createInitialRacerState(
    id: string,
    isPlayer: boolean,
    initialT: number
  ): RacerProgressState {
    const behindStart = initialT > 0.75;
    const lapProgress = behindStart ? initialT - 1.0 : initialT;
    return {
      id,
      isPlayer,
      completedLaps: 0,
      checkpointStage: 0,
      prevT: initialT,
      lapProgress,
      hasStarted: !behindStart,
      finished: false,
      finishTimeMs: null,
      totalProgress: lapProgress,
    };
  }

  private advanceRacerProgress(racer: RacerProgressState, currentT: number): boolean {
    const prevT = racer.prevT;
    racer.prevT = currentT;

    if (!racer.hasStarted) {
      if (prevT > 0.75 && currentT < 0.25) {
        racer.hasStarted = true;
        racer.checkpointStage = 0;
        racer.lapProgress = currentT;
      } else {
        racer.lapProgress = currentT > 0.75 ? currentT - 1.0 : currentT;
      }
      racer.totalProgress = racer.completedLaps + racer.lapProgress;
      return false;
    }

    if (racer.checkpointStage === 0 && currentT >= 0.25 && currentT < 0.6) {
      racer.checkpointStage = 1;
    } else if (racer.checkpointStage === 1 && currentT >= 0.5 && currentT < 0.85) {
      racer.checkpointStage = 2;
    } else if (racer.checkpointStage === 2 && currentT >= 0.75) {
      racer.checkpointStage = 3;
    }

    let completedLap = false;
    if (racer.checkpointStage === 3 && prevT > 0.8 && currentT < 0.2) {
      racer.completedLaps += 1;
      racer.checkpointStage = 0;
      completedLap = true;
    }

    racer.lapProgress = racer.checkpointStage === 0 && currentT > 0.85 ? 0 : currentT;
    racer.totalProgress = racer.completedLaps + racer.lapProgress;
    return completedLap;
  }

  private recomputeStandings(): void {
    if (this.raceMode === 'time_trial') {
      this.playerPosition = 1;
      return;
    }
    this.standingsScratch.length = 0;
    for (const racer of this.racers.values()) {
      this.standingsScratch.push(racer);
    }
    this.standingsScratch.sort((a, b) => {
      if (a.finished && b.finished) {
        return (a.finishTimeMs ?? 0) - (b.finishTimeMs ?? 0);
      }
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.totalProgress - a.totalProgress;
    });

    let foundPos = this.standingsScratch.length;
    for (let i = 0; i < this.standingsScratch.length; i++) {
      if (this.standingsScratch[i].isPlayer) {
        foundPos = i + 1;
        break;
      }
    }
    this.playerPosition = foundPos;
  }

  private buildSnapshot(aiRacers: readonly AIRacer[]): RaceSnapshot {
    const player = this.racers.get('player');
    const currentLap = player
      ? Math.min(this.totalLaps, player.completedLaps + 1)
      : 1;

    if (this.raceMode === 'time_trial') {
      this.minimapOpponentsScratch.length = 0;
    } else {
      while (this.minimapOpponentsScratch.length < aiRacers.length) {
        this.minimapOpponentsScratch.push({
          id: '',
          x: 0,
          z: 0,
          heading: 0,
          color: '',
        });
      }
      this.minimapOpponentsScratch.length = aiRacers.length;
      for (let i = 0; i < aiRacers.length; i++) {
        const ai = aiRacers[i];
        const opp = this.minimapOpponentsScratch[i];
        opp.id = ai.id;
        opp.x = ai.position.x;
        opp.z = ai.position.z;
        opp.heading = ai.heading;
        opp.color = ai.minimapColor;
      }
    }

    return {
      raceMode: this.raceMode,
      hasGhost: this.hasGhost,
      splitDeltaSec: this.splitDeltaSec,
      trackName: this.trackConfig.name,
      state: this.state,
      countdownValue: this.state === 'COUNTDOWN' ? Math.ceil(this.countdownTimer) : 0,
      showGoBanner: this.goBannerTimer > 0,
      showFinalLapBanner: this.finalLapBannerTimer > 0,
      playerPosition: this.playerPosition,
      totalRacers: this.raceMode === 'time_trial' ? 1 : 1 + aiRacers.length,
      currentLap,
      totalLaps: this.totalLaps,
      totalRaceTimeMs: this.totalRaceTimeMs,
      currentLapTimeMs: this.currentLapTimeMs,
      bestLapTimeMs: this.bestLapTimeMs,
      totalDriftSeconds: this.totalDriftSeconds,
      cash: this.saveManager.getCash(),
      opponents: this.minimapOpponentsScratch,
      result: this.result,
      finishElapsedSec: this.finishElapsedSec,
    };
  }
}
