import * as THREE from 'three';
import type { GraphicsQuality } from '../types/game';

export interface GraphicsPreset {
  quality: GraphicsQuality;
  label: string;
  maxPixelRatio: number;
  shadowsEnabled: boolean;
  shadowType: THREE.ShadowMapType;
  shadowMapSize: number;
  cameraFar: number;
  fogNearScale: number;
  fogFarScale: number;
  smokeEnabled: boolean;
  underglowLightEnabled: boolean;
}

export const GRAPHICS_PRESETS: Record<GraphicsQuality, GraphicsPreset> = {
  low: {
    quality: 'low',
    label: 'LOW',
    maxPixelRatio: 1.0,
    shadowsEnabled: false,
    shadowType: THREE.BasicShadowMap,
    shadowMapSize: 512,
    cameraFar: 1100,
    fogNearScale: 0.65,
    fogFarScale: 0.62,
    smokeEnabled: false,
    underglowLightEnabled: false,
  },
  medium: {
    quality: 'medium',
    label: 'MEDIUM',
    maxPixelRatio: 1.25,
    shadowsEnabled: true,
    shadowType: THREE.PCFShadowMap,
    shadowMapSize: 1024,
    cameraFar: 2200,
    fogNearScale: 1.0,
    fogFarScale: 1.0,
    smokeEnabled: true,
    underglowLightEnabled: true,
  },
  high: {
    quality: 'high',
    label: 'HIGH',
    maxPixelRatio: 2.0,
    shadowsEnabled: true,
    shadowType: THREE.PCFSoftShadowMap,
    shadowMapSize: 2048,
    cameraFar: 2800,
    fogNearScale: 1.15,
    fogFarScale: 1.25,
    smokeEnabled: true,
    underglowLightEnabled: true,
  },
};

export function getGraphicsPreset(quality: GraphicsQuality): GraphicsPreset {
  return GRAPHICS_PRESETS[quality] ?? GRAPHICS_PRESETS.medium;
}

export function applyRendererGraphics(
  renderer: THREE.WebGLRenderer,
  preset: GraphicsPreset,
  width: number,
  height: number
): void {
  const dpr = Math.min(window.devicePixelRatio || 1, preset.maxPixelRatio);
  renderer.setPixelRatio(dpr);
  renderer.setSize(width, Math.max(height, 1), false);
  renderer.shadowMap.enabled = preset.shadowsEnabled;
  if (renderer.shadowMap.type !== preset.shadowType) {
    renderer.shadowMap.type = preset.shadowType;
  }
  renderer.shadowMap.needsUpdate = true;
}

export function applyDirectionalShadowQuality(
  light: THREE.DirectionalLight,
  preset: GraphicsPreset
): void {
  light.castShadow = preset.shadowsEnabled;
  if (
    light.shadow.mapSize.x !== preset.shadowMapSize ||
    light.shadow.mapSize.y !== preset.shadowMapSize
  ) {
    light.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
    if (light.shadow.map) {
      light.shadow.map.dispose();
      light.shadow.map = null;
    }
  }
}
