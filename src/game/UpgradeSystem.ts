import type {
  CarDefinition,
  CarSpecs,
  CarTier,
  UpgradeCategory,
  UpgradeLevels,
} from '../types/game';

export const MAX_UPGRADE_LEVEL = 5;

export interface UpgradeCategoryMeta {
  id: UpgradeCategory;
  label: string;
  statLabel: string;
  perLevelSummary: string;
}

export const UPGRADE_CATEGORIES: readonly UpgradeCategoryMeta[] = [
  {
    id: 'engine',
    label: 'Engine',
    statLabel: 'TOP SPEED',
    perLevelSummary: '+5% Top Speed / Lvl',
  },
  {
    id: 'turbo',
    label: 'Turbo',
    statLabel: 'ACCEL',
    perLevelSummary: '+7% Acceleration / Lvl',
  },
  {
    id: 'tires',
    label: 'Tires',
    statLabel: 'HANDLING',
    perLevelSummary: '+6% Grip / Lvl',
  },
  {
    id: 'brakes',
    label: 'Brakes',
    statLabel: 'BRAKING',
    perLevelSummary: '+7% Braking / Lvl',
  },
  {
    id: 'nitro',
    label: 'Nitro',
    statLabel: 'NITRO',
    perLevelSummary: '+3% Boost, +12% Cap / Lvl',
  },
];

// Global ceilings based on a fully maxed Tier 4 hypercar so stat bars stay comparable across all 14 cars
const STAT_CEILINGS = {
  maxSpeed: 365,       // ~292 * 1.25
  acceleration: 28.5,  // ~21 * 1.35
  gripFactor: 1.68,    // ~1.28 * 1.30
  brakingForce: 46,    // ~34 * 1.35
  nitroPower: 15.6,    // nitroBoost * nitroCapacity ceiling
};

export interface NormalizedStatBars {
  topSpeed: number;
  accel: number;
  handling: number;
  braking: number;
  nitro: number;
}

export function getUpgradeCost(tier: CarTier, currentLevel: number): number {
  const safeLevel = Math.max(0, Math.floor(currentLevel));
  if (safeLevel >= MAX_UPGRADE_LEVEL) return 0;
  const nextLevel = safeLevel + 1;
  return 350 * tier * nextLevel;
}

export function getEffectiveSpecs(car: CarDefinition, upgrades: UpgradeLevels): CarSpecs {
  const engine = clampLevel(upgrades.engine);
  const turbo = clampLevel(upgrades.turbo);
  const tires = clampLevel(upgrades.tires);
  const brakes = clampLevel(upgrades.brakes);
  const nitro = clampLevel(upgrades.nitro);

  return {
    maxSpeed: car.specs.maxSpeed * (1 + 0.05 * engine),
    acceleration: car.specs.acceleration * (1 + 0.07 * turbo),
    gripFactor: car.specs.gripFactor * (1 + 0.06 * tires),
    brakingForce: car.specs.brakingForce * (1 + 0.07 * brakes),
    nitroBoost: car.specs.nitroBoost * (1 + 0.03 * nitro),
    nitroCapacity: car.specs.nitroCapacity * (1 + 0.12 * nitro),
  };
}

export function getNextUpgradeSpecs(car: CarDefinition, upgrades: UpgradeLevels): CarSpecs {
  const nextUpgrades: UpgradeLevels = {
    engine: Math.min(MAX_UPGRADE_LEVEL, clampLevel(upgrades.engine) + 1),
    turbo: Math.min(MAX_UPGRADE_LEVEL, clampLevel(upgrades.turbo) + 1),
    tires: Math.min(MAX_UPGRADE_LEVEL, clampLevel(upgrades.tires) + 1),
    brakes: Math.min(MAX_UPGRADE_LEVEL, clampLevel(upgrades.brakes) + 1),
    nitro: Math.min(MAX_UPGRADE_LEVEL, clampLevel(upgrades.nitro) + 1),
  };
  return getEffectiveSpecs(car, nextUpgrades);
}

export function getNormalizedStatBars(specs: CarSpecs): NormalizedStatBars {
  const nitroScore = specs.nitroBoost * specs.nitroCapacity;
  return {
    topSpeed: toPercent(specs.maxSpeed / STAT_CEILINGS.maxSpeed),
    accel: toPercent(specs.acceleration / STAT_CEILINGS.acceleration),
    handling: toPercent(specs.gripFactor / STAT_CEILINGS.gripFactor),
    braking: toPercent(specs.brakingForce / STAT_CEILINGS.brakingForce),
    nitro: toPercent(nitroScore / STAT_CEILINGS.nitroPower),
  };
}

function clampLevel(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(MAX_UPGRADE_LEVEL, Math.round(val)));
}

function toPercent(ratio: number): number {
  return Math.max(6, Math.min(100, Math.round(ratio * 100)));
}
