import './style.css';
import * as THREE from 'three';
import { clearCarCache } from './game/CarLoader';
import { GameEngine } from './game/GameEngine';
import { GarageScene } from './game/GarageScene';
import { HapticsManager } from './game/HapticsManager';
import { InputManager } from './game/InputManager';
import { SaveManager } from './game/SaveManager';
import { SoundManager } from './game/SoundManager';
import type {
  AppMode,
  CameraMode,
  GraphicsQuality,
  MilestoneDefinition,
  RaceMode,
} from './types/game';
import { GarageController } from './ui/GarageController';
import { HudController } from './ui/HudController';

const CAMERA_ORDER: readonly CameraMode[] = ['chase', 'hood', 'bumper'];

function showMilestoneToast(root: HTMLElement, milestone: MilestoneDefinition): void {
  const el = document.createElement('div');
  el.className =
    'milestone-toast hud-panel rounded-xl border border-amber-400/80 px-4 py-2 shadow-2xl flex items-center gap-2.5';
  el.innerHTML = `
    <svg class="w-4 h-4 text-amber-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/>
      <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/>
      <path d="M4 22h16"/>
      <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>
    </svg>
    <div class="text-xs font-black tracking-wider uppercase text-white">
      Milestone Unlocked: <span class="text-amber-300">${milestone.title}</span>
      <span class="text-emerald-300 ml-1.5 tabular-nums">(+$${milestone.reward.toLocaleString('en-US')})</span>
    </div>
  `;
  root.appendChild(el);
  window.setTimeout(() => {
    el.remove();
  }, 3700);
}

function dismissBootLoader(): void {
  const loader = document.getElementById('boot-loader');
  if (!loader || loader.classList.contains('is-hidden')) return;
  loader.classList.add('is-hidden');
  window.setTimeout(() => loader.remove(), 480);
}

function bootstrap(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const garageRoot = document.getElementById('garage-root');
  const hudRoot = document.getElementById('hud-root');
  const toastRoot = document.getElementById('toast-root');

  if (!canvas || !garageRoot || !hudRoot || !toastRoot) {
    throw new Error('AtomicRacer bootstrap failed: missing required DOM root elements.');
  }

  const isMobileOrHighDpi =
    (window.devicePixelRatio || 1) >= 2 ||
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    Boolean(window.matchMedia?.('(pointer: coarse)').matches);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: !isMobileOrHighDpi,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const saveManager = new SaveManager();
  const soundManager = new SoundManager();
  const hapticsManager = new HapticsManager();

  const unsubMilestones = saveManager.subscribeMilestones((milestone) => {
    soundManager.playPurchaseChime();
    hapticsManager.impactMedium();
    showMilestoneToast(toastRoot, milestone);
  });

  let mode: AppMode = 'GARAGE';
  let engine: GameEngine | null = null;
  let hud: HudController | null = null;

  const togglePause = () => {
    if (mode !== 'RACE' || !engine || !hud) return;
    if (engine.getRaceSnapshot().state === 'FINISHED') return;
    const nextPaused = !engine.isPaused();
    engine.setPaused(nextPaused);
    hud.setPaused(nextPaused);
  };

  const input = new InputManager(togglePause, () => {
    if (mode !== 'RACE') return;
    cycleCamera();
  });

  const cycleCamera = () => {
    const current = input.getSettings().cameraMode;
    const nextIdx = (CAMERA_ORDER.indexOf(current) + 1) % CAMERA_ORDER.length;
    input.updateSettings({ cameraMode: CAMERA_ORDER[nextIdx] });
  };

  const garageScene = new GarageScene(renderer);
  let lastGraphicsQuality: GraphicsQuality = input.getSettings().graphicsQuality;

  const applyRuntimeSettings = () => {
    const s = input.getSettings();
    soundManager.configure(s.soundEnabled, s.masterVolume);
    hapticsManager.setEnabled(s.hapticsEnabled);
    if (s.graphicsQuality !== lastGraphicsQuality) {
      lastGraphicsQuality = s.graphicsQuality;
      garageScene.applyGraphicsQuality(s.graphicsQuality);
      engine?.applyGraphicsQuality(s.graphicsQuality);
    }
  };

  // Apply initial settings immediately
  soundManager.configure(input.getSettings().soundEnabled, input.getSettings().masterVolume);
  hapticsManager.setEnabled(input.getSettings().hapticsEnabled);
  garageScene.applyGraphicsQuality(lastGraphicsQuality);

  const unsubSettings = input.subscribeSettings(() => {
    applyRuntimeSettings();
  });

  const unlockAudioOnce = () => {
    soundManager.unlock();
  };
  window.addEventListener('pointerdown', unlockAudioOnce, { passive: true });
  window.addEventListener('touchstart', unlockAudioOnce, { passive: true });
  window.addEventListener('keydown', unlockAudioOnce, { passive: true });

  const switchToGarage = () => {
    mode = 'GARAGE';
    soundManager.silenceContinuous();
    if (engine) engine.setPaused(true);
    if (hud) hud.setVisible(false);
    input.clearAllActiveInputs();

    garageScene.activate();
    garageScene.applyGraphicsQuality(input.getSettings().graphicsQuality);
    garageController.setVisible(true);
    garageScene.resize(window.innerWidth, window.innerHeight);
  };

  const switchToRace = (raceMode: RaceMode) => {
    soundManager.unlock();
    mode = 'RACE';
    garageController.setVisible(false);
    garageScene.releaseCarVisual();

    if (!engine || !hud) {
      engine = new GameEngine(renderer, input, saveManager, soundManager, hapticsManager);
      hud = new HudController(hudRoot, input, engine.getMinimapData(), {
        onTogglePause: togglePause,
        onRestart: () => {
          if (!engine || !hud) return;
          engine.setPaused(false);
          hud.setPaused(false);
          engine.restartRace();
        },
        onReturnToGarage: switchToGarage,
        onCycleCamera: cycleCamera,
      });
    }

    engine.activate(raceMode);
    hud.setTrackData(engine.getMinimapData(), engine.getTrackTitle());
    hud.setVisible(true);
  };

  const garageController = new GarageController(
    garageRoot,
    saveManager,
    garageScene,
    soundManager,
    input,
    hapticsManager,
    { onStartRace: switchToRace }
  );

  hudRoot.classList.add('hidden');
  garageScene.activate();
  garageController.setVisible(true);

  // Fade out sleek boot loader once initial GLB car loads (or max 2.4s fallback)
  const fallbackHide = window.setTimeout(dismissBootLoader, 2400);
  void garageScene.whenReady().finally(() => {
    window.clearTimeout(fallbackHide);
    window.setTimeout(dismissBootLoader, 180);
  });

  const handleResize = () => {
    if (mode === 'GARAGE') {
      garageScene.resize(window.innerWidth, window.innerHeight);
    } else if (engine) {
      engine.resize(window.innerWidth, window.innerHeight);
      hud?.invalidateWheelRect();
    }
  };
  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', handleResize);

  const handleVisibilityChange = () => {
    soundManager.setBackgrounded(document.hidden);
    if (
      document.hidden &&
      mode === 'RACE' &&
      engine &&
      !engine.isPaused() &&
      engine.getRaceSnapshot().state !== 'FINISHED'
    ) {
      togglePause();
    }
  };
  document.addEventListener('visibilitychange', handleVisibilityChange);

  let rafId = 0;
  let lastTime = performance.now();

  const loop = (now: number) => {
    const dt = Math.min(Math.max((now - lastTime) / 1000, 0), 0.05);
    lastTime = now;

    if (mode === 'GARAGE') {
      garageScene.render(dt);
    } else if (engine && hud) {
      const frame = engine.tick(dt);
      hud.update(frame.telemetry, frame.race, dt);
      if (frame.rendered) {
        engine.renderWheelOverlay(hud.getWheelOverlayState());
      }
    }

    rafId = window.requestAnimationFrame(loop);
  };

  rafId = window.requestAnimationFrame(loop);

  window.addEventListener('beforeunload', () => {
    window.cancelAnimationFrame(rafId);
    window.clearTimeout(fallbackHide);
    window.removeEventListener('resize', handleResize);
    window.removeEventListener('orientationchange', handleResize);
    window.removeEventListener('pointerdown', unlockAudioOnce);
    window.removeEventListener('touchstart', unlockAudioOnce);
    window.removeEventListener('keydown', unlockAudioOnce);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    unsubMilestones();
    unsubSettings();
    garageController.dispose();
    garageScene.dispose();
    hud?.dispose();
    input.dispose();
    soundManager.dispose();
    engine?.dispose();
    clearCarCache();
    renderer.dispose();
  });
}

bootstrap();
