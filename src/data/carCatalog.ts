import { STARTER_CAR_SPECS, type CarDefinition } from '../types/game';

export const INITIAL_UNLOCKED_CAR_IDS: readonly string[] = ['hatchback', 'jeep'];

export const CAR_CATALOG: readonly CarDefinition[] = [
  // Tier 1 — Starter & Street Utility
  {
    id: 'hatchback',
    name: 'Hatchback',
    modelPath: '/models/cars/Car Hatchback by Kay Lousberg - BG0KAhmGDt.glb',
    tier: 1,
    price: 0,
    rotationOffsetY: Math.PI,
    specs: { ...STARTER_CAR_SPECS },
  },
  {
    id: 'jeep',
    name: 'Jeep',
    modelPath: '/models/cars/Jeep by Zsky - AcSdGGrgYP.glb',
    tier: 1,
    price: 0,
    rotationOffsetY: Math.PI,
    specs: {
      maxSpeed: 216,
      acceleration: 14.8,
      gripFactor: 1.06,
      brakingForce: 27,
      nitroBoost: 1.34,
      nitroCapacity: 4.8,
    },
  },
  {
    id: 'buggy',
    name: 'Buggy',
    modelPath: '/models/cars/Buggy by Nick Slough - eZ_13w7qZh7.glb',
    tier: 1,
    price: 20000,
    rotationOffsetY: -Math.PI / 2,
    specs: {
      maxSpeed: 214,
      acceleration: 15.2,
      gripFactor: 1.04,
      brakingForce: 26.5,
      nitroBoost: 1.35,
      nitroCapacity: 4.6,
    },
  },
  {
    id: 'truck',
    name: 'Truck',
    modelPath: '/models/cars/Truck by sugamo - fbDxapxkwY9.glb',
    tier: 1,
    price: 35000,
    rotationOffsetY: 1.269,
    specs: {
      maxSpeed: 218,
      acceleration: 14.4,
      gripFactor: 0.98,
      brakingForce: 25.5,
      nitroBoost: 1.36,
      nitroCapacity: 5.0,
    },
  },

  // Tier 2 — Interceptor & Heavy Touring
  {
    id: 'police_interceptor',
    name: 'Police Car',
    modelPath: '/models/cars/Police Car by Quaternius - BwwnUrWGmV.glb',
    tier: 2,
    price: 48000,
    rotationOffsetY: Math.PI,
    specs: {
      maxSpeed: 230,
      acceleration: 16.0,
      gripFactor: 1.08,
      brakingForce: 28,
      nitroBoost: 1.36,
      nitroCapacity: 4.8,
    },
  },
  {
    id: 'humvee',
    name: 'Humvee',
    modelPath: '/models/cars/Humvee by madtrollstudio - Ebryot9iKM.glb',
    tier: 2,
    price: 62000,
    rotationOffsetY: -Math.PI / 2,
    specs: {
      maxSpeed: 226,
      acceleration: 15.6,
      gripFactor: 1.12,
      brakingForce: 29,
      nitroBoost: 1.35,
      nitroCapacity: 5.1,
    },
  },
  {
    id: 'range_rover',
    name: 'Range Rover',
    modelPath: '/models/cars/Range Rover by IvOfficial - 8zk4o6nALW.glb',
    tier: 2,
    price: 78000,
    rotationOffsetY: Math.PI,
    specs: {
      maxSpeed: 234,
      acceleration: 16.2,
      gripFactor: 1.1,
      brakingForce: 28.5,
      nitroBoost: 1.36,
      nitroCapacity: 5.0,
    },
  },

  // Tier 3 — Performance & Grand Touring
  {
    id: 'mazda_rx7',
    name: 'Mazda RX-7',
    modelPath: '/models/cars/Mazda RX-7 by IvOfficial - SnIoWlh7S2.glb',
    tier: 3,
    price: 95000,
    rotationOffsetY: Math.PI,
    specs: {
      maxSpeed: 252,
      acceleration: 17.6,
      gripFactor: 1.18,
      brakingForce: 30,
      nitroBoost: 1.38,
      nitroCapacity: 5.2,
    },
  },
  {
    id: 'camaro_zl1',
    name: 'Chevrolet Camaro ZL1 2017',
    modelPath: '/models/cars/Camaro ZL1 2017 by Kris Tong - 7bF7UVAoYRG.glb',
    tier: 3,
    price: 115000,
    rotationOffsetY: 1.134,
    specs: {
      maxSpeed: 258,
      acceleration: 18.0,
      gripFactor: 1.14,
      brakingForce: 30.5,
      nitroBoost: 1.38,
      nitroCapacity: 5.2,
    },
  },
  {
    id: 'range_rover_svr',
    name: 'Range Rover Sport SVR',
    modelPath: '/models/cars/Range Rover by IvOfficial - 8zk4o6nALW.glb',
    tier: 3,
    price: 135000,
    rotationOffsetY: Math.PI,
    specs: {
      maxSpeed: 254,
      acceleration: 17.8,
      gripFactor: 1.15,
      brakingForce: 30.5,
      nitroBoost: 1.37,
      nitroCapacity: 5.4,
    },
  },
  {
    id: 'rolls_royce',
    name: 'Rolls-Royce Phantom',
    modelPath: '/models/cars/Rolls Royce by David Sirera - 3DtJTlxgO_U.glb',
    tier: 3,
    price: 165000,
    rotationOffsetY: Math.PI,
    specs: {
      maxSpeed: 260,
      acceleration: 17.4,
      gripFactor: 1.16,
      brakingForce: 31,
      nitroBoost: 1.38,
      nitroCapacity: 5.5,
    },
  },

  // Tier 4 — Hyper & Legends
  {
    id: 'dominus_v2',
    name: 'Dominus',
    modelPath: '/models/cars/Dominus Body v2 by Max M83 - 1Gvsbc72Alm.glb',
    tier: 4,
    price: 195000,
    rotationOffsetY: 2.5569,
    proceduralWheels: {
      frontZ: -0.94,
      rearZ: 1.4,
      frontHalfTrack: 0.93,
      rearHalfTrack: 0.94,
      frontRadius: 0.33,
      rearRadius: 0.35,
      frontWidth: 0.27,
      rearWidth: 0.31,
      bodyLiftY: 0.13,
    },
    specs: {
      maxSpeed: 274,
      acceleration: 19.2,
      gripFactor: 1.24,
      brakingForce: 32.5,
      nitroBoost: 1.4,
      nitroCapacity: 5.6,
    },
  },
  {
    id: 'giga_pig',
    name: 'Giga Pig Ultimate',
    modelPath: '/models/cars/Giga Pig Ultimate by Nick Slough - 7gKBDgP5jDR.glb',
    tier: 4,
    price: 220000,
    rotationOffsetY: Math.PI,
    stripMeshesMaxYBelow: -0.62,
    wheelMeshNames: [
      'group951975016',
      'group1410390311',
      'group102458130',
      'group1382686687',
      'mesh951975016',
      'mesh1410390311',
      'mesh102458130',
      'mesh1382686687',
    ],
    specs: {
      maxSpeed: 278,
      acceleration: 19.6,
      gripFactor: 1.22,
      brakingForce: 32.5,
      nitroBoost: 1.41,
      nitroCapacity: 5.8,
    },
  },
  {
    id: 'aventador',
    name: 'Lamborghini Aventador',
    modelPath: '/models/cars/CAR Model by Ignition Labs - 5zUWP5UsLg-.glb',
    tier: 4,
    price: 250000,
    rotationOffsetY: Math.PI,
    specs: {
      maxSpeed: 292,
      acceleration: 21.0,
      gripFactor: 1.28,
      brakingForce: 34,
      nitroBoost: 1.42,
      nitroCapacity: 6.0,
    },
  },
];

export function getCarById(id: string): CarDefinition {
  return CAR_CATALOG.find((car) => car.id === id) ?? CAR_CATALOG[0];
}

export interface OpponentSelection {
  car: CarDefinition;
  tintHex?: string;
}

const FALLBACK_TINTS = ['#38bdf8', '#f59e0b', '#a855f7'];

export function selectOpponentCars(playerCarId: string, count: number): OpponentSelection[] {
  const playerCar = getCarById(playerCarId);
  const others = CAR_CATALOG.filter((car) => car.id !== playerCar.id);

  // Pick recognizable distinct cars sorted near the player's tier for visual variety
  const sorted = [...others].sort((a, b) => {
    const tierDiffA = Math.abs(a.tier - playerCar.tier);
    const tierDiffB = Math.abs(b.tier - playerCar.tier);
    if (tierDiffA !== tierDiffB) return tierDiffA - tierDiffB;
    return a.price - b.price;
  });

  // Curated showcase order when player uses starter car so pack looks varied & exciting
  const preferredStarterIds = ['mazda_rx7', 'police_interceptor', 'camaro_zl1'];
  const preferredList: CarDefinition[] = [];
  if (playerCar.id === CAR_CATALOG[0].id) {
    for (const pid of preferredStarterIds) {
      const found = sorted.find((c) => c.id === pid);
      if (found) preferredList.push(found);
    }
  }

  const orderedPool: CarDefinition[] = [
    ...preferredList,
    ...sorted.filter((c) => !preferredList.some((p) => p.id === c.id)),
  ];

  const selections: OpponentSelection[] = [];
  for (let i = 0; i < count; i++) {
    if (i < orderedPool.length) {
      selections.push({ car: orderedPool[i] });
    } else {
      const wrapped = CAR_CATALOG[i % CAR_CATALOG.length];
      selections.push({
        car: wrapped,
        tintHex: FALLBACK_TINTS[i % FALLBACK_TINTS.length],
      });
    }
  }

  return selections;
}
