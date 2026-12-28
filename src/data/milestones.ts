import type { MilestoneDefinition, MilestoneId } from '../types/game';

export const MILESTONES: readonly MilestoneDefinition[] = [
  {
    id: 'first_victory',
    title: 'First Victory',
    description: 'Win 1st place in any race.',
    reward: 1000,
  },
  {
    id: 'clean_lap',
    title: 'Clean Lap',
    description: 'Complete a lap without hitting a guardrail or another car.',
    reward: 1200,
  },
  {
    id: 'drift_king',
    title: 'Drift King',
    description: 'Accumulate 10+ seconds of drifting in a single race.',
    reward: 1500,
  },
  {
    id: 'speed_250',
    title: '250 km/h Club',
    description: 'Reach 250 km/h in any race.',
    reward: 1500,
  },
  {
    id: 'speed_300',
    title: '300 km/h Club',
    description: 'Reach 300 km/h in any race.',
    reward: 2500,
  },
  {
    id: 'ghost_buster',
    title: 'Ghost Buster',
    description: 'Beat your own saved Ghost Car in Time Trial.',
    reward: 2000,
  },
  {
    id: 'world_tour',
    title: 'World Tour',
    description: 'Unlock all 4 city circuits.',
    reward: 3000,
  },
  {
    id: 'maxed_out',
    title: 'Maxed Out',
    description: 'Upgrade all 5 specs to Level 5 on any car.',
    reward: 3500,
  },
];

export function getMilestoneById(id: MilestoneId): MilestoneDefinition | undefined {
  return MILESTONES.find((m) => m.id === id);
}
