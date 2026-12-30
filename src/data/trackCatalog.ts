import type { TrackConfig, TrackId } from '../types/game';

export const TRACK_CATALOG: readonly TrackConfig[] = [
  {
    id: 'nairobi',
    name: 'Nairobi',
    subtitle: 'Expressway — Thika Rd Loop',
    styleTag: 'Expressway, Bypass & CBD',
    difficulty: 'EASY',
    unlockCost: 0,
    payoutMultiplier: 1.0,
    roadWidth: 16.0,
    drivableHalfWidth: 6.8,
    controlPoints: [
      [-50, 11.5, 225],   // Start/Finish: Nairobi Expressway (Lusaka Rd junction)
      [70, 11.5, 265],    // Expressway straight ESE toward Cabanas
      [185, 8.5, 300],    // Cabanas interchange descending to Eastern Bypass
      [310, 3.0, 245],    // Eastern Bypass (Utawala)
      [395, 2.2, 115],    // Eastern Bypass arc north
      [410, 2.0, -55],    // Eastern Bypass (Kamakis)
      [350, 2.2, -235],   // Eastern Bypass approaching Ruiru
      [245, 3.0, -375],   // Ruiru junction
      [120, 4.5, -405],   // Ruiru - Thika Superhighway interchange
      [15, 3.2, -295],    // Thika Superhighway (Kasarani)
      [-75, 2.8, -175],   // Thika Superhighway (Garden City / Muthaiga)
      [-165, 3.2, -65],   // Thika Rd approaching Pangani / Globe
      [-235, 3.8, 35],    // Globe Roundabout bend
      [-250, 5.0, 130],   // University Way heading south past CBD
      [-185, 9.0, 180],   // Uhuru Hwy / Expressway entry ramp
      [-110, 11.5, 205],  // Straightening onto Expressway toward Lusaka Rd
    ],
    theme: {
      skyTop: '#1d3557',
      skyMid: '#e07a5f',
      skyHorizon: '#f6b462',
      skyBottom: '#5a3928',
      sunDirection: [-0.68, 0.24, -0.69],
      sunColor: [1.0, 0.86, 0.62],
      sunIntensity: 1.15,
      showStars: false,
      fogColor: '#e09963',
      fogNear: 240,
      fogFar: 1280,
      backgroundColor: '#d98a55',
      hemiSky: '#ffd8a8',
      hemiGround: '#3c3028',
      hemiIntensity: 0.95,
      keyLightColor: '#ffba70',
      keyLightIntensity: 2.25,
      rimLightColor: '#7dd3fc',
      rimLightIntensity: 0.55,
      exposure: 1.08,
      asphaltBase: '#20242c',
      asphaltRoughness: 0.78,
      asphaltMetalness: 0.08,
      laneColor: 'rgba(241, 245, 249, 0.88)',
      shoulderColor: '#e6b422',
      barrierColor: '#a8adb4',
      groundColor: '#4e4430',
      groundPatchA: 'rgba(98, 86, 48, 0.28)',
      groundPatchB: 'rgba(116, 72, 46, 0.22)',
      lampEmissiveColor: '#ffd58a',
      bannerAccentA: '#f59e0b',
      bannerAccentB: '#38bdf8',
      landmarkType: 'kicc',
      buildingTint: '#d8c8b6',
      buildingEmissive: '#332211',
      buildingEmissiveIntensity: 0.08,
      buildingHeightScale: 1.0,
      buildingMinClearance: 36,
      includeAcacias: true,
      includeCrane: true,
    },
  },
  {
    id: 'tokyo',
    name: 'Tokyo',
    subtitle: 'Shibuya District Streets',
    styleTag: 'Dense City Streets',
    difficulty: 'MEDIUM',
    unlockCost: 5000,
    payoutMultiplier: 1.35,
    roadWidth: 15.4,
    drivableHalfWidth: 6.6,
    controlPoints: [
      [0, 0, 0],
      [0, 0, -170],
      [-60, 0, -280],
      [-210, 0, -310],
      [-350, 0, -245],
      [-380, 0, -100],
      [-255, 0, -15],
      [-235, 0, 115],
      [-370, 0, 225],
      [-290, 0, 360],
      [-120, 0, 385],
      [55, 0, 345],
      [165, 0, 245],
      [120, 0, 135],
      [0, 0, 105],
      [0, 0, 50],
    ],
    theme: {
      skyTop: '#0b0d12',
      skyMid: '#181a22',
      skyHorizon: '#2a2b34',
      skyBottom: '#0b0c10',
      sunDirection: [0.35, 0.28, -0.89],
      sunColor: [0.95, 0.92, 0.85],
      sunIntensity: 0.35,
      showStars: true,
      fogColor: '#191b22',
      fogNear: 210,
      fogFar: 1050,
      backgroundColor: '#111318',
      hemiSky: '#d4d4d8',
      hemiGround: '#27272a',
      hemiIntensity: 1.05,
      keyLightColor: '#f5f5f4',
      keyLightIntensity: 1.65,
      rimLightColor: '#fef08a',
      rimLightIntensity: 0.45,
      exposure: 1.1,
      asphaltBase: '#22252b',
      asphaltRoughness: 0.78,
      asphaltMetalness: 0.06,
      roadStyle: 'city_street',
      laneColor: 'rgba(241, 245, 249, 0.88)',
      shoulderColor: '#e2e8f0',
      barrierColor: '#475569',
      groundColor: '#1f2126',
      groundPatchA: 'rgba(46, 49, 56, 0.32)',
      groundPatchB: 'rgba(30, 32, 38, 0.32)',
      lampEmissiveColor: '#ffefc2',
      bannerAccentA: '#f59e0b',
      bannerAccentB: '#ef4444',
      landmarkType: 'tokyo_tower',
      buildingTint: '',
      buildingEmissive: '#000000',
      buildingEmissiveIntensity: 0,
      buildingHeightScale: 1.05,
      buildingMinClearance: 24,
      includeAcacias: false,
      includeCrane: false,
    },
  },
  {
    id: 'monaco',
    name: 'Monaco',
    subtitle: 'Circuit de Monaco GP',
    styleTag: 'F1 Street Circuit & Tunnel',
    difficulty: 'HARD',
    unlockCost: 10000,
    payoutMultiplier: 1.75,
    roadWidth: 14.8,
    drivableHalfWidth: 6.2,
    controlPoints: [
      [-160, 2.0, 20],     // Start/Finish (Boulevard Albert 1er, heading North -Z)
      [-160, 2.0, -75],    // Approaching Sainte Devote
      [-155, 2.5, -145],   // Sainte Devote Turn 1
      [-75, 7.5, -195],    // Beau Rivage uphill climb
      [35, 13.5, -245],    // Beau Rivage crest
      [145, 17.5, -290],   // Massenet
      [255, 18.0, -295],   // Casino Square hilltop
      [335, 15.5, -235],   // Descending toward Mirabeau Haute
      [310, 12.0, -160],   // Mirabeau Haute
      [215, 9.0, -135],    // Fairmont Hairpin entry
      [190, 7.2, -75],     // Fairmont Hairpin apex
      [290, 4.5, -55],     // Mirabeau Bas
      [375, 2.2, -10],     // Portier entering Tunnel
      [380, 2.0, 85],      // Tunnel Louis II
      [310, 2.0, 165],     // Tunnel exit
      [205, 2.0, 190],     // Braking zone for Nouvelle Chicane
      [145, 2.0, 162],     // Nouvelle Chicane
      [85, 2.0, 202],      // Waterfront straight toward Tabac
      [5, 2.0, 222],       // Tabac
      [-45, 2.0, 275],     // Swimming Pool entry
      [-115, 2.0, 255],    // Swimming Pool exit
      [-195, 2.0, 275],    // La Rascasse hairpin
      [-220, 2.0, 195],    // Anthony Noghes
      [-160, 2.0, 120],    // Joining Start/Finish straight
      [-160, 2.0, 65],     // Straight for 9-car F1 starting grid
    ],
    theme: {
      skyTop: '#0369a1',
      skyMid: '#38bdf8',
      skyHorizon: '#bae6fd',
      skyBottom: '#0c4a6e',
      sunDirection: [-0.42, 0.78, 0.46],
      sunColor: [1.0, 0.98, 0.9],
      sunIntensity: 0.95,
      showStars: false,
      fogColor: '#a6daf8',
      fogNear: 300,
      fogFar: 1450,
      backgroundColor: '#7dd3fc',
      hemiSky: '#e0f2fe',
      hemiGround: '#5c6b73',
      hemiIntensity: 1.25,
      keyLightColor: '#fffbeb',
      keyLightIntensity: 2.35,
      rimLightColor: '#38bdf8',
      rimLightIntensity: 0.55,
      exposure: 1.02,
      asphaltBase: '#282c34',
      asphaltRoughness: 0.82,
      asphaltMetalness: 0.05,
      roadStyle: 'f1_street',
      laneColor: 'rgba(255, 255, 255, 0.92)',
      shoulderColor: '#f8fafc',
      barrierColor: '#cbd5e1',
      groundColor: '#c2b28f',
      groundPatchA: 'rgba(134, 168, 120, 0.35)',
      groundPatchB: 'rgba(202, 185, 146, 0.35)',
      groundIsHarbor: true,
      lampEmissiveColor: '#fef3c7',
      bannerAccentA: '#ef4444',
      bannerAccentB: '#f8fafc',
      landmarkType: 'monaco_harbor',
      buildingTint: '#efe4d4',
      buildingEmissive: '#000000',
      buildingEmissiveIntensity: 0,
      buildingHeightScale: 1.05,
      buildingMinClearance: 36,
      includeAcacias: false,
      includeCrane: false,
    },
  },
  {
    id: 'dubai',
    name: 'Dubai',
    subtitle: 'Sheikh Zayed Grand Boulevard',
    styleTag: 'Burj Skyline & Jumeirah Coast',
    difficulty: 'EXPERT',
    unlockCost: 18000,
    payoutMultiplier: 2.25,
    roadWidth: 19.0,
    drivableHalfWidth: 8.1,
    controlPoints: [
      [0, 3.0, 40],         // Start/Finish on Sheikh Zayed Road (heading North -Z)
      [0, 3.0, -220],       // Mega Sheikh Zayed Rd nitro straight
      [0, 3.0, -520],       // Passing Downtown Dubai / Burj Khalifa on right
      [-30, 3.2, -715],     // Northern interchange sweep (Dubai Frame ahead)
      [-175, 3.0, -775],    // Fast sweeping west bend toward coast
      [-345, 2.4, -685],    // Joining Jumeirah Beach Road
      [-405, 2.0, -490],    // Coastal high-speed straight (Arabian Gulf on right)
      [-380, 2.0, -260],    // Jumeirah sweeping S-curve (Burj Al Arab offshore west)
      [-415, 2.0, -40],     // Coastal sweep south toward Palm / Marina
      [-370, 2.2, 165],     // Palm Jumeirah Gateway turn
      [-245, 3.0, 295],     // Dubai Marina sweeping east
      [-85, 3.2, 325],      // Marina Canal bridge bend
      [55, 3.0, 255],       // Marina exit slingshot
      [0, 3.0, 155],        // Rejoining Sheikh Zayed Road straight
      [0, 3.0, 95],         // Straight approach for 9-car starting grid
    ],
    theme: {
      skyTop: '#161b33',
      skyMid: '#9a4c4b',
      skyHorizon: '#f6bd60',
      skyBottom: '#8c5a32',
      sunDirection: [-0.78, 0.14, -0.61],
      sunColor: [1.0, 0.82, 0.48],
      sunIntensity: 1.3,
      showStars: false,
      fogColor: '#dfb078',
      fogNear: 300,
      fogFar: 1550,
      backgroundColor: '#d9a46c',
      hemiSky: '#fde68a',
      hemiGround: '#6b4d32',
      hemiIntensity: 1.05,
      keyLightColor: '#fcd34d',
      keyLightIntensity: 2.35,
      rimLightColor: '#38bdf8',
      rimLightIntensity: 0.55,
      exposure: 1.06,
      asphaltBase: '#1e2026',
      asphaltRoughness: 0.68,
      asphaltMetalness: 0.14,
      roadStyle: 'dubai_boulevard',
      laneColor: 'rgba(255, 251, 235, 0.92)',
      shoulderColor: '#f59e0b',
      barrierColor: '#e2d6c3',
      neonBarrierColors: ['#f59e0b', '#fbbf24'],
      groundColor: '#c9a679',
      groundPatchA: 'rgba(218, 184, 136, 0.36)',
      groundPatchB: 'rgba(176, 134, 88, 0.32)',
      lampEmissiveColor: '#fde68a',
      bannerAccentA: '#f59e0b',
      bannerAccentB: '#fef08a',
      landmarkType: 'dubai_spire',
      buildingTint: '#f1e7d8',
      buildingEmissive: '#fbbf24',
      buildingEmissiveIntensity: 0.14,
      buildingHeightScale: 1.65,
      buildingMinClearance: 42,
      includeAcacias: false,
      includeCrane: true,
    },
  },
];

export function getTrackById(id: string): TrackConfig {
  return TRACK_CATALOG.find((t) => t.id === id) ?? TRACK_CATALOG[0];
}

export function isValidTrackId(id: string): id is TrackId {
  return TRACK_CATALOG.some((t) => t.id === id);
}

export interface CreditEntry {
  category: 'Cars' | 'Props' | 'Buildings';
  asset: string;
  creator: string;
}

export const POLY_PIZZA_CREDITS: readonly CreditEntry[] = [
  // Cars
  { category: 'Cars', asset: 'Buggy', creator: 'Nick Slough' },
  { category: 'Cars', asset: 'Camaro ZL1 2017', creator: 'Kris Tong' },
  { category: 'Cars', asset: 'Car Hatchback', creator: 'Kay Lousberg' },
  { category: 'Cars', asset: 'CAR Model (Aventador)', creator: 'Ignition Labs' },
  { category: 'Cars', asset: 'Dominus Body v2', creator: 'Max M83' },
  { category: 'Cars', asset: 'Giga Pig Ultimate', creator: 'Nick Slough' },
  { category: 'Cars', asset: 'Humvee', creator: 'madtrollstudio' },
  { category: 'Cars', asset: 'Jeep', creator: 'Zsky' },
  { category: 'Cars', asset: 'Mazda RX-7', creator: 'IvOfficial' },
  { category: 'Cars', asset: 'Police Car', creator: 'Quaternius' },
  { category: 'Cars', asset: 'Range Rover', creator: 'IvOfficial' },
  { category: 'Cars', asset: 'Rolls Royce', creator: 'David Sirera' },
  { category: 'Cars', asset: 'Truck', creator: 'sugamo' },
  // Props
  { category: 'Props', asset: 'Cone', creator: 'J-Toastie' },
  { category: 'Props', asset: 'Lamp post', creator: 'Poly by Google' },
  { category: 'Props', asset: 'Low Poly Sports Stands', creator: 'Cole Brenner' },
  { category: 'Props', asset: 'Steering wheel', creator: 'Poly by Google' },
  { category: 'Props', asset: 'Stop sign', creator: 'Poly by Google' },
  { category: 'Props', asset: 'Street barrier', creator: 'Boogaard53' },
  { category: 'Props', asset: 'Streetlight', creator: 'Kay Lousberg' },
  { category: 'Props', asset: 'Three way traffic light', creator: 'Poly by Google' },
  { category: 'Props', asset: 'Tree', creator: 'Marc Solà' },
  { category: 'Props', asset: 'Tree', creator: 'Quaternius' },
  { category: 'Props', asset: 'Tree (2 models)', creator: 'Zsky' },
  // Buildings
  { category: 'Buildings', asset: 'Apartment building', creator: 'Poly by Google' },
  { category: 'Buildings', asset: 'Building', creator: 'Kay Lousberg' },
  { category: 'Buildings', asset: 'Building', creator: 'Poly by Google' },
  { category: 'Buildings', asset: 'Building construction crane', creator: 'Kieran Farr' },
  { category: 'Buildings', asset: 'City Building with Roof Garden', creator: 'Anonymous' },
  { category: 'Buildings', asset: 'Skyscraper', creator: 'Jarlan Perez' },
  { category: 'Buildings', asset: 'Skyscraper (2 models)', creator: 'Kenney' },
  { category: 'Buildings', asset: 'Skyscraper', creator: 'Poly by Google' },
  { category: 'Buildings', asset: 'Skyscraper', creator: 'burunduk' },
  { category: 'Buildings', asset: 'Small Building', creator: 'Kenney' },
];
