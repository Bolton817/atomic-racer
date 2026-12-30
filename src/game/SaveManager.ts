import { CAR_CATALOG, getCarById, INITIAL_UNLOCKED_CAR_IDS } from '../data/carCatalog';
import { getMilestoneById, MILESTONES } from '../data/milestones';
import { getTrackById, isValidTrackId, TRACK_CATALOG } from '../data/trackCatalog';
import {
  DEFAULT_UPGRADE_LEVELS,
  SAVE_STORAGE_KEY,
  type MilestoneDefinition,
  type MilestoneId,
  type SaveData,
  type TrackId,
  type UpgradeCategory,
  type UpgradeLevels,
} from '../types/game';
import { getUpgradeCost, MAX_UPGRADE_LEVEL } from './UpgradeSystem';

const STARTING_CASH = 1000;
const UNDERGLOW_PRICE = 750;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

type SaveListener = (save: SaveData) => void;
type MilestoneListener = (milestone: MilestoneDefinition) => void;

export class SaveManager {
  private data: SaveData;
  private readonly listeners = new Set<SaveListener>();
  private readonly milestoneListeners = new Set<MilestoneListener>();

  constructor() {
    this.data = this.load();
  }

  public subscribe(listener: SaveListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public subscribeMilestones(listener: MilestoneListener): () => void {
    this.milestoneListeners.add(listener);
    return () => this.milestoneListeners.delete(listener);
  }

  public getSave(): SaveData {
    return {
      cash: this.data.cash,
      selectedCarId: this.data.selectedCarId,
      ownedCarIds: [...this.data.ownedCarIds],
      carUpgrades: Object.fromEntries(
        Object.entries(this.data.carUpgrades).map(([k, v]) => [k, { ...v }])
      ),
      carPaints: { ...this.data.carPaints },
      carUnderglows: { ...this.data.carUnderglows },
      ownedUnderglowColors: [...this.data.ownedUnderglowColors],
      unlockedTrackIds: [...this.data.unlockedTrackIds],
      selectedTrackId: this.data.selectedTrackId,
      bestLapTimes: { ...this.data.bestLapTimes },
      completedMilestoneIds: [...this.data.completedMilestoneIds],
    };
  }

  public isMilestoneCompleted(id: MilestoneId): boolean {
    return this.data.completedMilestoneIds.includes(id);
  }

  public completeMilestone(id: MilestoneId): boolean {
    if (this.isMilestoneCompleted(id)) return false;
    const def = getMilestoneById(id);
    if (!def) return false;

    this.data.completedMilestoneIds.push(id);
    this.data.cash += def.reward;
    this.persistAndNotify();
    for (const listener of this.milestoneListeners) {
      listener(def);
    }
    return true;
  }

  public getUnderglowForCar(carId: string): string {
    return this.data.carUnderglows[carId] ?? 'none';
  }

  public isUnderglowOwned(hex: string): boolean {
    const lower = (hex || 'none').toLowerCase();
    return lower === 'none' || this.data.ownedUnderglowColors.includes(lower);
  }

  public setUnderglowForCar(carId: string, hexColor: string): SaveData {
    if (!this.isCarOwned(carId)) return this.getSave();
    const lower = (hexColor || 'none').trim().toLowerCase();
    if (lower !== 'none' && !this.isUnderglowOwned(lower)) return this.getSave();
    this.data.carUnderglows[carId] = lower === 'none' || HEX_COLOR_RE.test(lower) ? lower : 'none';
    this.persistAndNotify();
    return this.getSave();
  }

  public purchaseUnderglow(
    carId: string,
    hexColor: string,
    price = UNDERGLOW_PRICE
  ): { ok: boolean; save: SaveData } {
    if (!this.isCarOwned(carId)) return { ok: false, save: this.getSave() };
    const lower = (hexColor || 'none').trim().toLowerCase();
    if (lower === 'none' || !HEX_COLOR_RE.test(lower)) {
      this.data.carUnderglows[carId] = 'none';
      this.persistAndNotify();
      return { ok: true, save: this.getSave() };
    }
    if (this.isUnderglowOwned(lower)) {
      this.data.carUnderglows[carId] = lower;
      this.persistAndNotify();
      return { ok: true, save: this.getSave() };
    }
    if (this.data.cash < price) {
      return { ok: false, save: this.getSave() };
    }
    this.data.cash -= price;
    this.data.ownedUnderglowColors.push(lower);
    this.data.carUnderglows[carId] = lower;
    this.persistAndNotify();
    return { ok: true, save: this.getSave() };
  }

  public getSelectedTrackId(): TrackId {
    return this.data.selectedTrackId;
  }

  public isTrackUnlocked(trackId: string): boolean {
    return this.data.unlockedTrackIds.includes(trackId);
  }

  public selectTrack(trackId: TrackId): boolean {
    if (!this.isTrackUnlocked(trackId)) return false;
    if (this.data.selectedTrackId === trackId) return true;
    this.data.selectedTrackId = trackId;
    this.persistAndNotify();
    return true;
  }

  public purchaseTrack(trackId: TrackId): { ok: boolean; save: SaveData } {
    const track = getTrackById(trackId);
    if (track.id !== trackId) return { ok: false, save: this.getSave() };
    if (this.isTrackUnlocked(track.id)) {
      this.data.selectedTrackId = track.id;
      this.persistAndNotify();
      return { ok: true, save: this.getSave() };
    }
    if (this.data.cash < track.unlockCost) {
      return { ok: false, save: this.getSave() };
    }

    this.data.cash -= track.unlockCost;
    this.data.unlockedTrackIds.push(track.id);
    this.data.selectedTrackId = track.id;
    this.persistAndNotify();

    if (this.data.unlockedTrackIds.length >= TRACK_CATALOG.length) {
      this.completeMilestone('world_tour');
    }
    return { ok: true, save: this.getSave() };
  }

  public getCash(): number {
    return this.data.cash;
  }

  public getSelectedCarId(): string {
    return this.data.selectedCarId;
  }

  public isCarOwned(carId: string): boolean {
    return this.data.ownedCarIds.includes(carId);
  }

  public getBestLapTime(trackId: string): number | null {
    const val = this.data.bestLapTimes[trackId];
    return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : null;
  }

  public getUpgradesForCar(carId: string): UpgradeLevels {
    return { ...(this.data.carUpgrades[carId] ?? DEFAULT_UPGRADE_LEVELS) };
  }

  public getPaintForCar(carId: string): string {
    return this.data.carPaints[carId] ?? 'stock';
  }

  public setPaintForCar(carId: string, hexColor: string): SaveData {
    if (!this.isCarOwned(carId)) return this.getSave();
    const normalized =
      hexColor === 'stock' || HEX_COLOR_RE.test(hexColor) ? hexColor.toLowerCase() : 'stock';
    this.data.carPaints[carId] = normalized;
    this.persistAndNotify();
    return this.getSave();
  }

  public selectCar(carId: string): boolean {
    if (!this.isCarOwned(carId)) return false;
    if (this.data.selectedCarId === carId) return true;
    this.data.selectedCarId = carId;
    this.persistAndNotify();
    return true;
  }

  public purchaseCar(carId: string): { ok: boolean; save: SaveData } {
    const car = getCarById(carId);
    if (car.id !== carId) return { ok: false, save: this.getSave() };
    if (this.isCarOwned(car.id)) {
      this.data.selectedCarId = car.id;
      this.persistAndNotify();
      return { ok: true, save: this.getSave() };
    }
    if (this.data.cash < car.price) {
      return { ok: false, save: this.getSave() };
    }

    this.data.cash -= car.price;
    this.data.ownedCarIds.push(car.id);
    this.data.selectedCarId = car.id;
    if (!this.data.carUpgrades[car.id]) {
      this.data.carUpgrades[car.id] = { ...DEFAULT_UPGRADE_LEVELS };
    }
    this.persistAndNotify();
    return { ok: true, save: this.getSave() };
  }

  public purchaseUpgrade(
    carId: string,
    category: UpgradeCategory
  ): { ok: boolean; newLevel: number; save: SaveData } {
    if (!this.isCarOwned(carId)) {
      return { ok: false, newLevel: 0, save: this.getSave() };
    }

    const car = getCarById(carId);
    const currentLevels = this.getUpgradesForCar(carId);
    const currentLevel = currentLevels[category];
    if (currentLevel >= MAX_UPGRADE_LEVEL) {
      return { ok: false, newLevel: currentLevel, save: this.getSave() };
    }

    const cost = getUpgradeCost(car.tier, currentLevel);
    if (this.data.cash < cost) {
      return { ok: false, newLevel: currentLevel, save: this.getSave() };
    }

    this.data.cash -= cost;
    const nextLevel = currentLevel + 1;
    const nextLevels = {
      ...currentLevels,
      [category]: nextLevel,
    };
    this.data.carUpgrades[carId] = nextLevels;
    this.persistAndNotify();

    if (
      nextLevels.engine >= MAX_UPGRADE_LEVEL &&
      nextLevels.turbo >= MAX_UPGRADE_LEVEL &&
      nextLevels.tires >= MAX_UPGRADE_LEVEL &&
      nextLevels.brakes >= MAX_UPGRADE_LEVEL &&
      nextLevels.nitro >= MAX_UPGRADE_LEVEL
    ) {
      this.completeMilestone('maxed_out');
    }
    return { ok: true, newLevel: nextLevel, save: this.getSave() };
  }

  public recordRaceResult(
    trackId: string,
    cashEarned: number,
    bestLapTimeMs: number | null
  ): SaveData {
    const safeEarned = Math.max(0, Math.round(cashEarned));
    this.data.cash = Math.max(0, this.data.cash + safeEarned);

    if (bestLapTimeMs !== null && Number.isFinite(bestLapTimeMs) && bestLapTimeMs > 0) {
      const existing = this.data.bestLapTimes[trackId];
      if (existing === undefined || bestLapTimeMs < existing) {
        this.data.bestLapTimes[trackId] = Math.round(bestLapTimeMs);
      }
    }

    this.persistAndNotify();
    return this.getSave();
  }

  private createDefaultSave(): SaveData {
    const firstCarId = CAR_CATALOG[0].id;
    const carUpgrades: Record<string, UpgradeLevels> = {};
    for (const id of INITIAL_UNLOCKED_CAR_IDS) {
      carUpgrades[id] = { ...DEFAULT_UPGRADE_LEVELS };
    }
    return {
      cash: STARTING_CASH,
      selectedCarId: firstCarId,
      ownedCarIds: [...INITIAL_UNLOCKED_CAR_IDS],
      carUpgrades,
      carPaints: {},
      carUnderglows: {},
      ownedUnderglowColors: ['none'],
      unlockedTrackIds: [TRACK_CATALOG[0].id],
      selectedTrackId: TRACK_CATALOG[0].id,
      bestLapTimes: {},
      completedMilestoneIds: [],
    };
  }

  private load(): SaveData {
    try {
      const raw = localStorage.getItem(SAVE_STORAGE_KEY);
      if (!raw) {
        const fresh = this.createDefaultSave();
        this.data = fresh;
        this.persist();
        return fresh;
      }
      const parsed = JSON.parse(raw) as Partial<SaveData>;
      const migrated = this.sanitize(parsed);
      const missingInitialCar = INITIAL_UNLOCKED_CAR_IDS.some(
        (id) => !Array.isArray(parsed.ownedCarIds) || !parsed.ownedCarIds.includes(id)
      );
      // Persist immediately when migrating older saves
      if (
        missingInitialCar ||
        !parsed.carPaints ||
        typeof parsed.carPaints !== 'object' ||
        !Array.isArray(parsed.unlockedTrackIds) ||
        typeof parsed.selectedTrackId !== 'string' ||
        !parsed.carUnderglows ||
        !Array.isArray(parsed.ownedUnderglowColors) ||
        !Array.isArray(parsed.completedMilestoneIds)
      ) {
        this.data = migrated;
        this.persist();
      }
      return migrated;
    } catch {
      return this.createDefaultSave();
    }
  }

  private sanitize(candidate: Partial<SaveData>): SaveData {
    const defaults = this.createDefaultSave();

    const cash =
      typeof candidate.cash === 'number' && Number.isFinite(candidate.cash) && candidate.cash >= 0
        ? Math.round(candidate.cash)
        : defaults.cash;

    const validIds = new Set(CAR_CATALOG.map((c) => c.id));
    const ownedSet = new Set<string>(INITIAL_UNLOCKED_CAR_IDS);
    if (Array.isArray(candidate.ownedCarIds)) {
      for (const id of candidate.ownedCarIds) {
        if (typeof id === 'string' && validIds.has(id)) {
          ownedSet.add(id);
        }
      }
    }

    const selectedCarId =
      typeof candidate.selectedCarId === 'string' && ownedSet.has(candidate.selectedCarId)
        ? getCarById(candidate.selectedCarId).id
        : CAR_CATALOG[0].id;

    const carUpgrades: Record<string, UpgradeLevels> = {};
    if (candidate.carUpgrades && typeof candidate.carUpgrades === 'object') {
      for (const [carId, levels] of Object.entries(candidate.carUpgrades)) {
        if (!validIds.has(carId) || !levels || typeof levels !== 'object') continue;
        carUpgrades[carId] = {
          engine: clampLevel(levels.engine),
          turbo: clampLevel(levels.turbo),
          tires: clampLevel(levels.tires),
          brakes: clampLevel(levels.brakes),
          nitro: clampLevel(levels.nitro),
        };
      }
    }

    const carPaints: Record<string, string> = {};
    if (candidate.carPaints && typeof candidate.carPaints === 'object') {
      for (const [carId, paint] of Object.entries(candidate.carPaints)) {
        if (!validIds.has(carId) || typeof paint !== 'string') continue;
        const lower = paint.trim().toLowerCase();
        if (lower === 'stock' || HEX_COLOR_RE.test(lower)) {
          carPaints[carId] = lower;
        }
      }
    }

    const bestLapTimes: Record<string, number> = {};
    if (candidate.bestLapTimes && typeof candidate.bestLapTimes === 'object') {
      for (const [trackId, ms] of Object.entries(candidate.bestLapTimes)) {
        if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
          bestLapTimes[trackId] = Math.round(ms);
        }
      }
    }

    const unlockedTrackSet = new Set<string>([TRACK_CATALOG[0].id]);
    if (Array.isArray(candidate.unlockedTrackIds)) {
      for (const id of candidate.unlockedTrackIds) {
        if (typeof id === 'string' && isValidTrackId(id)) {
          unlockedTrackSet.add(id);
        }
      }
    }

    const selectedTrackId: TrackId =
      typeof candidate.selectedTrackId === 'string' &&
      isValidTrackId(candidate.selectedTrackId) &&
      unlockedTrackSet.has(candidate.selectedTrackId)
        ? candidate.selectedTrackId
        : TRACK_CATALOG[0].id;

    const ownedUnderglowSet = new Set<string>(['none']);
    if (Array.isArray(candidate.ownedUnderglowColors)) {
      for (const hex of candidate.ownedUnderglowColors) {
        if (typeof hex === 'string') {
          const lower = hex.trim().toLowerCase();
          if (lower === 'none' || HEX_COLOR_RE.test(lower)) ownedUnderglowSet.add(lower);
        }
      }
    }

    const carUnderglows: Record<string, string> = {};
    if (candidate.carUnderglows && typeof candidate.carUnderglows === 'object') {
      for (const [carId, hex] of Object.entries(candidate.carUnderglows)) {
        if (!validIds.has(carId) || typeof hex !== 'string') continue;
        const lower = hex.trim().toLowerCase();
        if (lower === 'none' || (HEX_COLOR_RE.test(lower) && ownedUnderglowSet.has(lower))) {
          carUnderglows[carId] = lower;
        }
      }
    }

    const validMilestones = new Set(MILESTONES.map((m) => m.id));
    const completedSet = new Set<string>();
    if (Array.isArray(candidate.completedMilestoneIds)) {
      for (const id of candidate.completedMilestoneIds) {
        if (typeof id === 'string' && validMilestones.has(id as MilestoneId)) {
          completedSet.add(id);
        }
      }
    }

    return {
      cash,
      selectedCarId,
      ownedCarIds: Array.from(ownedSet),
      carUpgrades,
      carPaints,
      carUnderglows,
      ownedUnderglowColors: Array.from(ownedUnderglowSet),
      unlockedTrackIds: Array.from(unlockedTrackSet),
      selectedTrackId,
      bestLapTimes,
      completedMilestoneIds: Array.from(completedSet),
    };
  }

  private persist(): void {
    try {
      localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // Storage unavailable (private mode or quota)
    }
  }

  private persistAndNotify(): void {
    this.persist();
    const snapshot = this.getSave();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}

function clampLevel(val: unknown): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(MAX_UPGRADE_LEVEL, Math.round(val)));
}
