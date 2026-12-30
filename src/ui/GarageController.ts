import { CAR_CATALOG, getCarById } from '../data/carCatalog';
import { MILESTONES } from '../data/milestones';
import { getTrackById, POLY_PIZZA_CREDITS, TRACK_CATALOG } from '../data/trackCatalog';
import { PAINT_SWATCHES, UNDERGLOW_SWATCHES } from '../game/CarLoader';
import type { GarageScene } from '../game/GarageScene';
import type { HapticsManager } from '../game/HapticsManager';
import type { InputManager } from '../game/InputManager';
import type { SaveManager } from '../game/SaveManager';
import type { SoundManager } from '../game/SoundManager';
import {
  getEffectiveSpecs,
  getNextUpgradeSpecs,
  getNormalizedStatBars,
  getUpgradeCost,
  MAX_UPGRADE_LEVEL,
  UPGRADE_CATEGORIES,
} from '../game/UpgradeSystem';
import type {
  CarDefinition,
  CarTier,
  GraphicsQuality,
  RaceMode,
  TrackId,
  UpgradeCategory,
} from '../types/game';

type ShowroomView = 'home' | 'garage';
type CustomizeDrawer = 'upgrades' | 'paint' | null;
type TierFilter = 'all' | CarTier;

export interface GarageCallbacks {
  onStartRace: (raceMode: RaceMode) => void;
}

export class GarageController {
  private readonly root: HTMLElement;
  private readonly saveManager: SaveManager;
  private readonly scene: GarageScene;
  private readonly sound: SoundManager;
  private readonly input: InputManager;
  private readonly haptics: HapticsManager;
  private readonly callbacks: GarageCallbacks;

  private view: ShowroomView = 'home';
  private customizeDrawer: CustomizeDrawer = null;
  private specsCollapsed = false;
  private tierFilter: TierFilter = 'all';
  private raceMode: RaceMode = 'race';
  private previewCarId: string;
  private visible = false;
  private flashCategory: UpgradeCategory | null = null;
  private flashTimer: number | null = null;
  private unsubscribeSave: (() => void) | null = null;
  private unsubscribeSettings: (() => void) | null = null;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;

  private shellEl!: HTMLElement;
  private dragZoneEl!: HTMLElement;
  private homeLayerEl!: HTMLElement;
  private garageLayerEl!: HTMLElement;

  // Home elements
  private homeCashEl!: HTMLElement;
  private homeMilestonesCountEl!: HTMLElement;
  private homeCarCaptionEl!: HTMLElement;
  private homeGarageCountEl!: HTMLElement;
  private homeCircuitNameEl!: HTMLElement;
  private homeCircuitModeEl!: HTMLElement;
  private homeStartSubEl!: HTMLElement;

  // Garage elements
  private garageFiltersEl!: HTMLElement;
  private garageCounterEl!: HTMLElement;
  private garageCashEl!: HTMLElement;
  private garageTopCustomizeEl!: HTMLElement;
  private garageTopUpgradesBtn!: HTMLButtonElement;
  private garageTopPaintBtn!: HTMLButtonElement;
  private carouselPrevBtn!: HTMLButtonElement;
  private carouselNextBtn!: HTMLButtonElement;
  private carouselDotsEl!: HTMLElement;
  private garageDrawerEl!: HTMLElement;
  private garageDrawerBodyEl!: HTMLElement;
  private garageSpecsWrapEl!: HTMLElement;
  private specsCollapseBtn!: HTMLButtonElement;
  private specsExpandBtn!: HTMLButtonElement;
  private specsExpandLabelEl!: HTMLElement;
  private garageSpecsDockEl!: HTMLElement;
  private garageCornerActionEl!: HTMLElement;

  // Modals
  private circuitsModalEl!: HTMLElement;
  private circuitsBodyEl!: HTMLElement;
  private creditsModalEl!: HTMLElement;
  private settingsModalEl!: HTMLElement;
  private settingsBodyEl!: HTMLElement;
  private milestonesModalEl!: HTMLElement;
  private milestonesBodyEl!: HTMLElement;
  private fundsModalEl!: HTMLElement;
  private fundsMsgEl!: HTMLElement;
  private fundsMetaEl!: HTMLElement;

  constructor(
    root: HTMLElement,
    saveManager: SaveManager,
    scene: GarageScene,
    sound: SoundManager,
    input: InputManager,
    haptics: HapticsManager,
    callbacks: GarageCallbacks
  ) {
    this.root = root;
    this.saveManager = saveManager;
    this.scene = scene;
    this.sound = sound;
    this.input = input;
    this.haptics = haptics;
    this.callbacks = callbacks;
    this.previewCarId = saveManager.getSelectedCarId();

    this.onKeyDownBound = this.handleKeyDown.bind(this);

    this.buildShell();
    this.scene.attachDragTarget(this.dragZoneEl);
    this.scene.setFraming('home', true);
    this.syncTurntable();
    this.render();

    this.unsubscribeSave = this.saveManager.subscribe(() => {
      this.render();
      if (!this.circuitsModalEl.classList.contains('hidden')) {
        this.renderCircuitsModal();
      }
      if (!this.milestonesModalEl.classList.contains('hidden')) {
        this.renderMilestonesModal();
      }
    });
    this.unsubscribeSettings = this.input.subscribeSettings(() => {
      if (!this.settingsModalEl.classList.contains('hidden')) {
        this.renderSettingsModal();
      }
    });
    window.addEventListener('keydown', this.onKeyDownBound);
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    this.shellEl.classList.toggle('hidden', !visible);
    this.shellEl.classList.toggle('flex', visible);

    if (!visible) {
      this.closeAllModals();
      this.customizeDrawer = null;
    } else {
      this.view = 'home';
      this.customizeDrawer = null;
      this.specsCollapsed = false;
      this.previewCarId = this.saveManager.getSelectedCarId();
      this.scene.setFraming('home', true);
      this.syncTurntable();
      this.render();
    }
  }

  public refresh(): void {
    this.syncTurntable();
    this.render();
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    this.unsubscribeSave?.();
    this.unsubscribeSettings?.();
    if (this.flashTimer !== null) {
      window.clearTimeout(this.flashTimer);
    }
    this.scene.detachDragTarget();
    this.root.innerHTML = '';
  }

  private buildShell(): void {
    this.root.innerHTML = `
      <div id="garage-shell" class="relative w-full h-full flex flex-col">
        <!-- Shared Full-Viewport Drag Zone -->
        <div
          id="garage-drag-zone"
          class="hud-interactive absolute inset-0 z-0 cursor-grab active:cursor-grabbing"
          style="touch-action: none;"
        ></div>

        <!-- HOME VIEW -->
        <div id="home-layer" class="relative z-10 w-full h-full flex flex-col justify-between pointer-events-none">
          <!-- Minimal Top Bar -->
          <div class="flex items-center justify-between gap-2">
            <div class="hud-panel rounded-xl px-3 py-2 flex items-center gap-2 shadow-lg">
              <svg class="w-4 h-4 text-amber-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                <ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(-24 12 12)"/>
                <circle cx="12" cy="12" r="2.2" fill="currentColor"/>
              </svg>
              <span class="text-xs sm:text-sm font-black italic tracking-[0.18em] text-white uppercase">AtomicRacer</span>
            </div>

            <div class="flex items-center gap-1.5 sm:gap-2">
              <div class="hud-panel rounded-xl px-2.5 sm:px-3 py-2 flex items-center gap-1.5 shadow-lg">
                <svg class="w-3.5 h-3.5 text-emerald-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="9"/>
                  <path d="M12 7v10M15 9.5c0-1.1-1.3-2-3-2s-3 .9-3 2 1.3 1.7 3 2 3 .9 3 2-1.3 2-3 2-3-.9-3-2"/>
                </svg>
                <span id="home-cash" class="text-xs sm:text-sm font-black text-emerald-300 tabular-nums">$1,000</span>
              </div>

              <button
                id="home-milestones-btn"
                type="button"
                aria-label="Milestones"
                class="hud-interactive hud-panel px-2.5 py-2 rounded-xl text-[10px] font-bold tracking-wider uppercase text-amber-300 hover:text-amber-200 hover:border-amber-400/60 transition flex items-center gap-1 shadow-lg"
              >
                <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/>
                  <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/>
                  <path d="M4 22h16"/>
                  <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/>
                  <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/>
                  <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>
                </svg>
                <span id="home-milestones-count" class="tabular-nums">0/8</span>
              </button>

              <button
                id="home-settings-btn"
                type="button"
                aria-label="Settings"
                class="hud-interactive hud-panel p-2 rounded-xl text-slate-200 hover:text-white hover:border-sky-400/70 transition shadow-lg"
              >
                <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="3"/>
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                </svg>
              </button>
            </div>
          </div>

          <!-- Open Center Showcase (subtle drag hint only) -->
          <div class="flex-1 flex items-start justify-center pt-1">
            <div class="text-[9px] font-bold tracking-[0.24em] text-slate-400/65 uppercase flex items-center gap-1.5">
              <svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 12a9 9 0 0 1 15.5-6.3L21 8"/>
                <path d="M21 3v5h-5"/>
                <path d="M21 12a9 9 0 0 1-15.5 6.3L3 16"/>
                <path d="M3 21v-5h5"/>
              </svg>
              <span>Drag to rotate</span>
            </div>
          </div>

          <!-- Bottom Bar: Garage & Circuit (Left) + Start Race (Right) -->
          <div class="flex items-end justify-between gap-3">
            <div class="flex flex-col items-start gap-1.5">
              <div id="home-car-caption" class="px-1 text-[10px] sm:text-[11px] font-black italic tracking-[0.14em] text-slate-200/90 uppercase drop-shadow"></div>
              <div class="flex items-center gap-2">
                <button
                  id="home-garage-btn"
                  type="button"
                  class="hud-interactive hud-panel px-3.5 sm:px-5 py-2.5 sm:py-3 rounded-2xl hover:border-sky-400/80 active:scale-95 transition flex items-center gap-2.5 shadow-xl"
                >
                  <svg class="w-4 h-4 sm:w-5 sm:h-5 text-sky-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M3 21h18"/>
                    <path d="M5 21V7l7-4 7 4v14"/>
                    <path d="M9 21v-6h6v6"/>
                  </svg>
                  <div class="text-left leading-none">
                    <div class="text-xs sm:text-sm font-black italic tracking-[0.12em] text-white uppercase">Garage</div>
                    <div id="home-garage-count" class="text-[9px] font-bold tracking-[0.16em] text-sky-300 uppercase mt-0.5 tabular-nums">1/14 Owned</div>
                  </div>
                </button>

                <button
                  id="home-circuit-btn"
                  type="button"
                  class="hud-interactive hud-panel px-3 sm:px-4 py-2.5 sm:py-3 rounded-2xl hover:border-amber-400/70 active:scale-95 transition flex items-center gap-2 shadow-xl"
                >
                  <svg class="w-4 h-4 text-amber-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/>
                    <line x1="4" y1="22" x2="4" y2="15"/>
                  </svg>
                  <div class="text-left leading-none">
                    <div id="home-circuit-name" class="text-[11px] sm:text-xs font-black tracking-[0.1em] text-white uppercase">Nairobi</div>
                    <div id="home-circuit-mode" class="text-[9px] font-bold tracking-[0.14em] text-amber-300 uppercase mt-0.5">3-Lap Race</div>
                  </div>
                </button>
              </div>
            </div>

            <button
              id="home-start-race-btn"
              type="button"
              class="hud-interactive px-5 sm:px-7 py-3 sm:py-3.5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 active:scale-95 transition shadow-[0_0_32px_rgba(245,158,11,0.5)] flex items-center gap-2.5 sm:gap-3 border border-amber-200/70"
            >
              <svg class="w-5 h-5 sm:w-6 sm:h-6 shrink-0" viewBox="0 0 24 24" fill="currentColor">
                <path d="M6 4l14 8-14 8V4z"/>
              </svg>
              <div class="text-left leading-none">
                <div class="text-sm sm:text-base font-black italic tracking-[0.12em] uppercase">Start Race</div>
                <div id="home-start-sub" class="text-[9px] font-black tracking-[0.18em] text-slate-900/80 uppercase mt-0.5">Nairobi</div>
              </div>
            </button>
          </div>
        </div>

        <!-- DEDICATED GARAGE CAROUSEL VIEW -->
        <div id="garage-layer" class="relative z-10 w-full h-full hidden flex-col justify-between gap-2 pointer-events-none">
          <!-- Garage Top Bar -->
          <div class="flex items-center justify-between gap-2">
            <button
              id="garage-back-btn"
              type="button"
              class="hud-interactive hud-panel px-3 py-2 rounded-xl hover:border-white/40 active:scale-95 transition flex items-center gap-1.5 text-white shadow-lg shrink-0"
            >
              <svg class="w-4 h-4 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M15 18l-6-6 6-6"/>
              </svg>
              <span class="text-[11px] font-black tracking-[0.14em] uppercase">Home</span>
            </button>

            <div class="flex items-center gap-2 min-w-0">
              <div id="garage-filters" class="hud-interactive hud-panel rounded-xl p-1 flex items-center gap-0.5 shadow-lg"></div>
              <div id="garage-counter" class="hidden sm:flex hud-panel rounded-xl px-2.5 py-2 text-[10px] font-black tracking-[0.16em] text-slate-200 tabular-nums uppercase shadow-lg">1 / 14</div>
            </div>

            <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div id="garage-top-customize" class="hud-interactive flex items-center gap-1.5">
                <button
                  id="garage-top-upgrades-btn"
                  type="button"
                  class="hud-panel px-2.5 sm:px-3 py-2 rounded-xl border text-[10px] font-black tracking-[0.12em] uppercase transition active:scale-95 flex items-center gap-1.5 shadow-lg"
                >
                  <svg class="w-3.5 h-3.5 text-sky-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>
                  </svg>
                  <span class="hidden sm:inline">Upgrades</span>
                </button>
                <button
                  id="garage-top-paint-btn"
                  type="button"
                  class="hud-panel px-2.5 sm:px-3 py-2 rounded-xl border text-[10px] font-black tracking-[0.12em] uppercase transition active:scale-95 flex items-center gap-1.5 shadow-lg"
                >
                  <svg class="w-3.5 h-3.5 text-amber-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>
                  </svg>
                  <span class="hidden sm:inline">Paint</span>
                </button>
              </div>

              <div class="hud-panel rounded-xl px-2.5 sm:px-3 py-2 flex items-center gap-1.5 shadow-lg shrink-0">
                <svg class="w-3.5 h-3.5 text-emerald-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="9"/>
                  <path d="M12 7v10M15 9.5c0-1.1-1.3-2-3-2s-3 .9-3 2 1.3 1.7 3 2 3 .9 3 2-1.3 2-3 2-3-.9-3-2"/>
                </svg>
                <span id="garage-cash" class="text-xs sm:text-sm font-black text-emerald-300 tabular-nums">$1,000</span>
              </div>
            </div>
          </div>

          <!-- Center Stage: Carousel Arrows -->
          <div class="relative flex-1 min-h-0 flex items-stretch justify-end">
            <button
              id="carousel-prev-btn"
              type="button"
              aria-label="Previous car"
              class="hud-interactive hud-panel absolute left-0 sm:left-2 top-1/2 -translate-y-1/2 w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center text-white hover:border-amber-400/80 hover:text-amber-300 active:scale-90 transition shadow-2xl z-10"
            >
              <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M15 18l-6-6 6-6"/>
              </svg>
            </button>

            <button
              id="carousel-next-btn"
              type="button"
              aria-label="Next car"
              class="hud-interactive hud-panel absolute right-0 sm:right-2 top-1/2 -translate-y-1/2 w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center text-white hover:border-amber-400/80 hover:text-amber-300 active:scale-90 transition shadow-2xl z-10"
            >
              <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M9 18l6-6-6-6"/>
              </svg>
            </button>
          </div>

          <!-- Slide-In Right Customize Sidebar (Upgrades / Paint) -->
          <div
            id="garage-drawer"
            class="absolute top-14 right-0 bottom-0 z-20 flex flex-col w-[min(340px,44vw)] hud-panel rounded-2xl overflow-hidden shadow-2xl transition-all duration-300 ease-out translate-x-[calc(100%+32px)] opacity-0 pointer-events-none"
          >
            <div id="garage-drawer-body" class="flex-1 min-h-0 flex flex-col"></div>
          </div>

          <!-- Bottom: Collapsible Carousel Dots + Specs Dock -->
          <div
            id="garage-specs-wrap"
            class="flex flex-col items-center gap-1 pl-36 sm:pl-44 lg:px-44 transition-all duration-300 ease-out translate-y-0 opacity-100"
          >
            <div id="carousel-dots" class="hud-interactive flex items-center justify-center gap-1.5 px-2 py-0.5"></div>
            <button
              id="specs-collapse-btn"
              type="button"
              aria-label="Hide car specs"
              class="hud-interactive hud-panel px-5 py-1 rounded-full border-white/20 hover:border-amber-400/80 text-slate-200 hover:text-amber-300 active:scale-95 transition flex items-center gap-1.5 shadow-lg"
            >
              <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M6 9l6 6 6-6"/>
              </svg>
              <span class="text-[9px] font-black tracking-[0.18em] uppercase">Hide Specs</span>
            </button>
            <div id="garage-specs-dock" class="hud-interactive hud-panel w-full max-w-2xl rounded-2xl px-3 py-2.5 sm:px-4 sm:py-3 shadow-2xl"></div>
          </div>

          <!-- Persistent Bottom-Left Corner Action (Buy / Select / Equipped) -->
          <div id="garage-corner-action" class="hud-interactive absolute bottom-0 left-0 z-20"></div>

          <!-- Floating Restore Tab (visible when specs are collapsed) -->
          <button
            id="specs-expand-btn"
            type="button"
            aria-label="Show car specs"
            class="hud-panel absolute bottom-0 left-1/2 -translate-x-1/2 z-20 px-5 py-2 rounded-full border-white/20 hover:border-amber-400/80 text-white hover:text-amber-300 active:scale-95 transition-all duration-300 ease-out flex items-center gap-2 shadow-2xl translate-y-8 opacity-0 pointer-events-none"
          >
            <svg class="w-4 h-4 text-amber-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
              <path d="M18 15l-6-6-6 6"/>
            </svg>
            <span id="specs-expand-label" class="text-[10px] font-black tracking-[0.14em] uppercase whitespace-nowrap">Show Specs</span>
          </button>
        </div>
      </div>

      <!-- Circuits Modal -->
      <div
        id="garage-circuits-modal"
        class="hud-interactive hidden fixed inset-0 z-50 items-center justify-center bg-slate-950/78 backdrop-blur-md p-4"
      >
        <div class="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-slate-900/95 border border-white/15 shadow-2xl overflow-hidden">
          <div class="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div>
              <h2 class="text-base font-black tracking-wide text-white uppercase">World Circuits & Mode</h2>
              <p class="text-[10px] text-slate-400">Select a city circuit and race format</p>
            </div>
            <button
              id="circuits-close-btn"
              type="button"
              class="px-3 py-1.5 rounded-lg bg-slate-800 border border-white/15 text-xs font-bold uppercase tracking-wider text-slate-200 hover:bg-slate-700"
            >
              Close
            </button>
          </div>
          <div id="garage-circuits-body" class="garage-scroll flex-1 overflow-y-auto p-4 space-y-3"></div>
        </div>
      </div>

      <!-- Milestones Modal -->
      <div
        id="garage-milestones-modal"
        class="hud-interactive hidden fixed inset-0 z-50 items-center justify-center bg-slate-950/78 backdrop-blur-md p-4"
      >
        <div class="w-full max-w-xl max-h-[86vh] flex flex-col rounded-2xl bg-slate-900/95 border border-white/15 shadow-2xl overflow-hidden">
          <div class="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div>
              <h2 class="text-base font-black tracking-wide text-white uppercase">Milestones // Bounties</h2>
              <p class="text-[10px] text-slate-400">One-time cash bonuses awarded automatically</p>
            </div>
            <button
              id="milestones-close-btn"
              type="button"
              class="px-3 py-1.5 rounded-lg bg-slate-800 border border-white/15 text-xs font-bold uppercase tracking-wider text-slate-200 hover:bg-slate-700"
            >
              Close
            </button>
          </div>
          <div id="garage-milestones-body" class="garage-scroll flex-1 overflow-y-auto p-4 space-y-2"></div>
        </div>
      </div>

      <!-- Settings Modal -->
      <div
        id="garage-settings-modal"
        class="hud-interactive hidden fixed inset-0 z-50 items-center justify-center bg-slate-950/78 backdrop-blur-md p-4"
      >
        <div class="w-full max-w-lg rounded-2xl bg-slate-900/95 border border-white/15 shadow-2xl overflow-hidden">
          <div class="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div>
              <h2 class="text-base font-black tracking-wide text-white uppercase">Settings</h2>
              <p class="text-[10px] text-slate-400">Graphics, audio & haptic feedback</p>
            </div>
            <button
              id="settings-close-btn"
              type="button"
              class="px-3 py-1.5 rounded-lg bg-slate-800 border border-white/15 text-xs font-bold uppercase tracking-wider text-slate-200 hover:bg-slate-700"
            >
              Close
            </button>
          </div>
          <div id="garage-settings-body" class="p-4 space-y-3"></div>
        </div>
      </div>

      <!-- Insufficient Funds Modal -->
      <div
        id="garage-funds-modal"
        class="hud-interactive hidden fixed inset-0 z-50 items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      >
        <div class="w-full max-w-sm rounded-2xl bg-slate-900/95 border border-amber-400/50 shadow-2xl p-5 text-center space-y-3">
          <div class="mx-auto w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/50 flex items-center justify-center text-amber-400">
            <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <line x1="12" y1="8" x2="12" y2="12"/>
              <line x1="12" y1="16" x2="12.01" y2="16"/>
            </svg>
          </div>
          <div class="text-[10px] font-black tracking-[0.22em] text-amber-400 uppercase">Insufficient Funds</div>
          <p id="funds-modal-msg" class="text-sm font-semibold text-white leading-relaxed"></p>
          <div id="funds-modal-meta" class="rounded-xl bg-slate-800/70 border border-white/10 px-3 py-2 flex items-center justify-between text-[11px] tabular-nums"></div>
          <button
            id="funds-close-btn"
            type="button"
            class="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black tracking-[0.16em] uppercase active:scale-95 transition"
          >
            Got It
          </button>
        </div>
      </div>

      <!-- Credits Modal -->
      <div
        id="garage-credits-modal"
        class="hud-interactive hidden fixed inset-0 z-50 items-center justify-center bg-slate-950/78 backdrop-blur-md p-4"
      >
        <div class="w-full max-w-xl max-h-[86vh] flex flex-col rounded-2xl bg-slate-900/95 border border-white/15 shadow-2xl overflow-hidden">
          <div class="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div>
              <h2 class="text-base font-black tracking-wide text-white uppercase">Credits // CC-BY Assets</h2>
              <p class="text-[10px] text-slate-400">3D assets sourced from Poly Pizza creators under CC-BY licensing</p>
            </div>
            <button
              id="credits-close-btn"
              type="button"
              class="px-3 py-1.5 rounded-lg bg-slate-800 border border-white/15 text-xs font-bold uppercase tracking-wider text-slate-200 hover:bg-slate-700"
            >
              Close
            </button>
          </div>
          <div class="garage-scroll flex-1 overflow-y-auto p-4 space-y-4">
            ${(['Cars', 'Props', 'Buildings'] as const)
              .map(
                (cat) => `
              <div>
                <div class="text-[10px] font-black tracking-[0.2em] text-amber-400 uppercase mb-1.5">${cat}</div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  ${POLY_PIZZA_CREDITS.filter((c) => c.category === cat)
                    .map(
                      (c) => `
                    <div class="rounded-lg bg-slate-800/60 border border-white/10 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                      <span class="text-white font-semibold truncate">${c.asset}</span>
                      <span class="text-slate-400 shrink-0">${c.creator}</span>
                    </div>
                  `
                    )
                    .join('')}
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    this.shellEl = this.root.querySelector('#garage-shell') as HTMLElement;
    this.dragZoneEl = this.root.querySelector('#garage-drag-zone') as HTMLElement;
    this.homeLayerEl = this.root.querySelector('#home-layer') as HTMLElement;
    this.garageLayerEl = this.root.querySelector('#garage-layer') as HTMLElement;

    this.homeCashEl = this.root.querySelector('#home-cash') as HTMLElement;
    this.homeMilestonesCountEl = this.root.querySelector('#home-milestones-count') as HTMLElement;
    this.homeCarCaptionEl = this.root.querySelector('#home-car-caption') as HTMLElement;
    this.homeGarageCountEl = this.root.querySelector('#home-garage-count') as HTMLElement;
    this.homeCircuitNameEl = this.root.querySelector('#home-circuit-name') as HTMLElement;
    this.homeCircuitModeEl = this.root.querySelector('#home-circuit-mode') as HTMLElement;
    this.homeStartSubEl = this.root.querySelector('#home-start-sub') as HTMLElement;

    this.garageFiltersEl = this.root.querySelector('#garage-filters') as HTMLElement;
    this.garageCounterEl = this.root.querySelector('#garage-counter') as HTMLElement;
    this.garageCashEl = this.root.querySelector('#garage-cash') as HTMLElement;
    this.garageTopCustomizeEl = this.root.querySelector('#garage-top-customize') as HTMLElement;
    this.garageTopUpgradesBtn = this.root.querySelector('#garage-top-upgrades-btn') as HTMLButtonElement;
    this.garageTopPaintBtn = this.root.querySelector('#garage-top-paint-btn') as HTMLButtonElement;
    this.carouselPrevBtn = this.root.querySelector('#carousel-prev-btn') as HTMLButtonElement;
    this.carouselNextBtn = this.root.querySelector('#carousel-next-btn') as HTMLButtonElement;
    this.carouselDotsEl = this.root.querySelector('#carousel-dots') as HTMLElement;
    this.garageDrawerEl = this.root.querySelector('#garage-drawer') as HTMLElement;
    this.garageDrawerBodyEl = this.root.querySelector('#garage-drawer-body') as HTMLElement;
    this.garageSpecsWrapEl = this.root.querySelector('#garage-specs-wrap') as HTMLElement;
    this.specsCollapseBtn = this.root.querySelector('#specs-collapse-btn') as HTMLButtonElement;
    this.specsExpandBtn = this.root.querySelector('#specs-expand-btn') as HTMLButtonElement;
    this.specsExpandLabelEl = this.root.querySelector('#specs-expand-label') as HTMLElement;
    this.garageSpecsDockEl = this.root.querySelector('#garage-specs-dock') as HTMLElement;
    this.garageCornerActionEl = this.root.querySelector('#garage-corner-action') as HTMLElement;

    this.circuitsModalEl = this.root.querySelector('#garage-circuits-modal') as HTMLElement;
    this.circuitsBodyEl = this.root.querySelector('#garage-circuits-body') as HTMLElement;
    this.creditsModalEl = this.root.querySelector('#garage-credits-modal') as HTMLElement;
    this.settingsModalEl = this.root.querySelector('#garage-settings-modal') as HTMLElement;
    this.settingsBodyEl = this.root.querySelector('#garage-settings-body') as HTMLElement;
    this.milestonesModalEl = this.root.querySelector('#garage-milestones-modal') as HTMLElement;
    this.milestonesBodyEl = this.root.querySelector('#garage-milestones-body') as HTMLElement;
    this.fundsModalEl = this.root.querySelector('#garage-funds-modal') as HTMLElement;
    this.fundsMsgEl = this.root.querySelector('#funds-modal-msg') as HTMLElement;
    this.fundsMetaEl = this.root.querySelector('#funds-modal-meta') as HTMLElement;

    // Home button listeners
    this.root.querySelector('#home-start-race-btn')?.addEventListener('click', () => {
      this.callbacks.onStartRace(this.raceMode);
    });

    this.root.querySelector('#home-garage-btn')?.addEventListener('click', () => {
      this.openGarageView();
    });

    this.root.querySelector('#home-circuit-btn')?.addEventListener('click', () => {
      this.renderCircuitsModal();
      this.openModal(this.circuitsModalEl);
    });

    this.root.querySelector('#home-settings-btn')?.addEventListener('click', () => {
      this.renderSettingsModal();
      this.openModal(this.settingsModalEl);
    });

    this.root.querySelector('#home-milestones-btn')?.addEventListener('click', () => {
      this.renderMilestonesModal();
      this.openModal(this.milestonesModalEl);
    });

    // Garage button listeners
    this.root.querySelector('#garage-back-btn')?.addEventListener('click', () => {
      this.openHomeView();
    });

    this.carouselPrevBtn.addEventListener('click', () => this.stepCarousel(-1));
    this.carouselNextBtn.addEventListener('click', () => this.stepCarousel(1));

    this.garageTopUpgradesBtn.addEventListener('click', () => {
      this.toggleDrawer('upgrades');
    });

    this.garageTopPaintBtn.addEventListener('click', () => {
      this.toggleDrawer('paint');
    });

    this.specsCollapseBtn.addEventListener('click', () => {
      this.specsCollapsed = true;
      this.customizeDrawer = null;
      this.syncGarageFraming();
      this.render();
    });

    this.specsExpandBtn.addEventListener('click', () => {
      this.specsCollapsed = false;
      this.customizeDrawer = null;
      this.syncGarageFraming();
      this.render();
    });

    // Modal close listeners
    this.root.querySelector('#circuits-close-btn')?.addEventListener('click', () => {
      this.closeModal(this.circuitsModalEl);
    });
    this.root.querySelector('#settings-close-btn')?.addEventListener('click', () => {
      this.closeModal(this.settingsModalEl);
    });
    this.root.querySelector('#credits-close-btn')?.addEventListener('click', () => {
      this.closeModal(this.creditsModalEl);
    });
    this.root.querySelector('#milestones-close-btn')?.addEventListener('click', () => {
      this.closeModal(this.milestonesModalEl);
    });
    this.root.querySelector('#funds-close-btn')?.addEventListener('click', () => {
      this.closeModal(this.fundsModalEl);
    });
    this.fundsModalEl.addEventListener('click', (e) => {
      if (e.target === this.fundsModalEl) {
        this.closeModal(this.fundsModalEl);
      }
    });
  }

  private syncGarageFraming(): void {
    if (this.view === 'home') {
      this.scene.setFraming('home');
      return;
    }
    if (this.customizeDrawer !== null) {
      this.scene.setFraming('customize');
      return;
    }
    this.scene.setFraming(this.specsCollapsed ? 'home' : 'garage');
  }

  private openHomeView(): void {
    this.view = 'home';
    this.customizeDrawer = null;
    this.previewCarId = this.saveManager.getSelectedCarId();
    this.syncGarageFraming();
    this.syncTurntable();
    this.render();
  }

  private openGarageView(): void {
    this.view = 'garage';
    this.customizeDrawer = null;
    this.specsCollapsed = false;
    this.previewCarId = this.saveManager.getSelectedCarId();
    this.ensurePreviewInFilter();
    this.syncGarageFraming();
    this.syncTurntable();
    this.render();
  }

  private openModal(modal: HTMLElement): void {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  private closeModal(modal: HTMLElement): void {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }

  private closeAllModals(): void {
    this.closeModal(this.circuitsModalEl);
    this.closeModal(this.settingsModalEl);
    this.closeModal(this.creditsModalEl);
    this.closeModal(this.milestonesModalEl);
    this.closeModal(this.fundsModalEl);
  }

  private isAnyModalOpen(): boolean {
    return (
      !this.circuitsModalEl.classList.contains('hidden') ||
      !this.settingsModalEl.classList.contains('hidden') ||
      !this.creditsModalEl.classList.contains('hidden') ||
      !this.milestonesModalEl.classList.contains('hidden') ||
      !this.fundsModalEl.classList.contains('hidden')
    );
  }

  private showInsufficientFundsCard(car: CarDefinition, cash: number): void {
    const shortfall = Math.max(0, car.price - cash);
    this.fundsMsgEl.innerHTML = `Izzah Jooh, You dont have enough money. you need <span class="text-amber-300 font-black tabular-nums">${formatCash(car.price)}</span> to purchase this car`;
    this.fundsMetaEl.innerHTML = `
      <span class="text-slate-300">Your Cash: <strong class="text-emerald-300">${formatCash(cash)}</strong></span>
      <span class="text-slate-300">Shortfall: <strong class="text-rose-300">${formatCash(shortfall)} more</strong></span>
    `;
    this.haptics.impactLight();
    this.openModal(this.fundsModalEl);
  }

  private getFilteredCars(): readonly CarDefinition[] {
    return this.tierFilter === 'all'
      ? CAR_CATALOG
      : CAR_CATALOG.filter((c) => c.tier === this.tierFilter);
  }

  private ensurePreviewInFilter(): void {
    const list = this.getFilteredCars();
    if (list.length === 0) return;
    if (!list.some((c) => c.id === this.previewCarId)) {
      this.previewCarId = list[0].id;
    }
  }

  private stepCarousel(direction: -1 | 1): void {
    const list = this.getFilteredCars();
    if (list.length <= 1) return;
    const currentIdx = Math.max(0, list.findIndex((c) => c.id === this.previewCarId));
    const nextIdx = (currentIdx + direction + list.length) % list.length;
    this.selectPreviewCar(list[nextIdx].id, direction);
  }

  private selectPreviewCar(carId: string, nudgeDir: -1 | 1 | null): void {
    if (carId === this.previewCarId) return;
    this.previewCarId = carId;
    if (!this.saveManager.isCarOwned(carId) && this.customizeDrawer !== null) {
      this.customizeDrawer = null;
      this.syncGarageFraming();
    }
    if (nudgeDir !== null) {
      this.scene.nudgeCarousel(nudgeDir);
    }
    this.syncTurntable();
    this.render();
  }

  private toggleDrawer(target: 'upgrades' | 'paint'): void {
    if (!this.saveManager.isCarOwned(this.previewCarId)) return;
    this.customizeDrawer = this.customizeDrawer === target ? null : target;
    if (this.customizeDrawer !== null) {
      // Mutual exclusion: drop the bottom specs card when the right sidebar slides in
      this.specsCollapsed = true;
    }
    this.syncGarageFraming();
    this.render();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.visible) return;

    if (e.key === 'Escape') {
      if (!this.creditsModalEl.classList.contains('hidden')) {
        this.closeModal(this.creditsModalEl);
        return;
      }
      if (this.isAnyModalOpen()) {
        this.closeAllModals();
        return;
      }
      if (this.view === 'garage') {
        if (this.customizeDrawer !== null) {
          this.customizeDrawer = null;
          this.syncGarageFraming();
          this.render();
        } else {
          this.openHomeView();
        }
      }
      return;
    }

    if (this.view !== 'garage' || this.isAnyModalOpen()) return;

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      this.stepCarousel(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      this.stepCarousel(1);
    }
  }

  private syncTurntable(): void {
    const car = getCarById(this.previewCarId);
    const owned = this.saveManager.isCarOwned(car.id);
    const paintHex = owned ? this.saveManager.getPaintForCar(car.id) : 'stock';
    const underglowHex = owned ? this.saveManager.getUnderglowForCar(car.id) : 'none';
    this.scene.showCar(car, paintHex, underglowHex);
  }

  private render(): void {
    const isHome = this.view === 'home';
    this.homeLayerEl.classList.toggle('hidden', !isHome);
    this.homeLayerEl.classList.toggle('flex', isHome);
    this.garageLayerEl.classList.toggle('hidden', isHome);
    this.garageLayerEl.classList.toggle('flex', !isHome);

    if (isHome) {
      this.renderHome();
    } else {
      this.renderGarage();
    }
  }

  private renderHome(): void {
    const save = this.saveManager.getSave();
    const equippedCar = getCarById(save.selectedCarId);
    const activeTrack = getTrackById(save.selectedTrackId);

    this.homeCashEl.textContent = formatCash(save.cash);
    this.homeMilestonesCountEl.textContent = `${save.completedMilestoneIds.length}/${MILESTONES.length}`;
    this.homeCarCaptionEl.textContent = `TIER ${equippedCar.tier}  //  ${equippedCar.name}`;
    this.homeGarageCountEl.textContent = `${save.ownedCarIds.length}/${CAR_CATALOG.length} Owned`;
    this.homeCircuitNameEl.textContent = activeTrack.name;
    this.homeCircuitModeEl.textContent = this.raceMode === 'time_trial' ? 'Time Trial' : '3-Lap Race';
    this.homeStartSubEl.textContent =
      this.raceMode === 'time_trial'
        ? `${activeTrack.name} // Time Trial`
        : activeTrack.name;
  }

  private renderGarage(): void {
    const save = this.saveManager.getSave();
    const filteredCars = this.getFilteredCars();
    this.ensurePreviewInFilter();

    const currentIdx = Math.max(0, filteredCars.findIndex((c) => c.id === this.previewCarId));
    const previewCar = filteredCars[currentIdx] ?? getCarById(this.previewCarId);
    const isOwned = save.ownedCarIds.includes(previewCar.id);
    const isEquipped = save.selectedCarId === previewCar.id;
    const showDrawer = this.customizeDrawer !== null && isOwned;

    this.garageCashEl.textContent = formatCash(save.cash);
    this.garageCounterEl.textContent = `${currentIdx + 1} / ${filteredCars.length}`;

    // Top-right Upgrades / Paint buttons (owned cars only)
    this.garageTopCustomizeEl.classList.toggle('hidden', !isOwned);
    this.garageTopCustomizeEl.classList.toggle('flex', isOwned);
    const upgradesActive = showDrawer && this.customizeDrawer === 'upgrades';
    const paintActive = showDrawer && this.customizeDrawer === 'paint';
    this.garageTopUpgradesBtn.className = `hud-panel px-2.5 sm:px-3 py-2 rounded-xl border text-[10px] font-black tracking-[0.12em] uppercase transition active:scale-95 flex items-center gap-1.5 shadow-lg ${
      upgradesActive
        ? 'bg-sky-500/30 border-sky-400 text-white'
        : 'border-white/15 text-slate-200 hover:border-sky-400/70'
    }`;
    this.garageTopPaintBtn.className = `hud-panel px-2.5 sm:px-3 py-2 rounded-xl border text-[10px] font-black tracking-[0.12em] uppercase transition active:scale-95 flex items-center gap-1.5 shadow-lg ${
      paintActive
        ? 'bg-amber-500/30 border-amber-400 text-white'
        : 'border-white/15 text-slate-200 hover:border-amber-400/70'
    }`;

    this.carouselPrevBtn.classList.toggle('hidden', filteredCars.length <= 1);
    this.carouselNextBtn.classList.toggle('hidden', filteredCars.length <= 1 || showDrawer);

    // Smooth slide-in/out right sidebar
    this.garageDrawerEl.classList.toggle('translate-x-0', showDrawer);
    this.garageDrawerEl.classList.toggle('opacity-100', showDrawer);
    this.garageDrawerEl.classList.toggle('hud-interactive', showDrawer);
    this.garageDrawerEl.classList.toggle('translate-x-[calc(100%+32px)]', !showDrawer);
    this.garageDrawerEl.classList.toggle('opacity-0', !showDrawer);
    this.garageDrawerEl.classList.toggle('pointer-events-none', !showDrawer);

    // Smoothly slide specs dock down & off-screen when collapsed
    this.garageSpecsWrapEl.classList.toggle('translate-y-0', !this.specsCollapsed);
    this.garageSpecsWrapEl.classList.toggle('opacity-100', !this.specsCollapsed);
    this.garageSpecsWrapEl.classList.toggle('translate-y-[calc(100%+36px)]', this.specsCollapsed);
    this.garageSpecsWrapEl.classList.toggle('opacity-0', this.specsCollapsed);

    this.carouselDotsEl.classList.toggle('hud-interactive', !this.specsCollapsed);
    this.carouselDotsEl.classList.toggle('pointer-events-none', this.specsCollapsed);
    this.specsCollapseBtn.classList.toggle('hud-interactive', !this.specsCollapsed);
    this.specsCollapseBtn.classList.toggle('pointer-events-none', this.specsCollapsed);
    this.garageSpecsDockEl.classList.toggle('hud-interactive', !this.specsCollapsed);
    this.garageSpecsDockEl.classList.toggle('pointer-events-none', this.specsCollapsed);

    this.specsExpandLabelEl.textContent = `${previewCar.name} — Specs`;
    this.specsExpandBtn.classList.toggle('translate-y-8', !this.specsCollapsed);
    this.specsExpandBtn.classList.toggle('opacity-0', !this.specsCollapsed);
    this.specsExpandBtn.classList.toggle('pointer-events-none', !this.specsCollapsed);
    this.specsExpandBtn.classList.toggle('translate-y-0', this.specsCollapsed);
    this.specsExpandBtn.classList.toggle('opacity-100', this.specsCollapsed);
    this.specsExpandBtn.classList.toggle('hud-interactive', this.specsCollapsed);

    this.renderTierFilters();
    this.renderCarouselDots(filteredCars, previewCar.id);
    this.renderCornerAction(previewCar, isOwned, isEquipped, save.cash);
    this.renderSpecsDock(previewCar, isOwned, isEquipped);

    if (showDrawer && this.customizeDrawer) {
      this.renderCustomizeDrawer(previewCar, this.customizeDrawer, save.cash);
    }
  }

  private renderTierFilters(): void {
    const filters: Array<{ id: TierFilter; label: string }> = [
      { id: 'all', label: 'ALL' },
      { id: 1, label: 'T1' },
      { id: 2, label: 'T2' },
      { id: 3, label: 'T3' },
      { id: 4, label: 'T4' },
    ];

    this.garageFiltersEl.innerHTML = filters
      .map((f) => {
        const active = this.tierFilter === f.id;
        return `
          <button
            type="button"
            data-tier-filter="${f.id}"
            class="px-2 sm:px-2.5 py-1 rounded-lg text-[9px] sm:text-[10px] font-black tracking-wider uppercase border transition ${
              active
                ? 'bg-amber-500/25 border-amber-400 text-amber-300'
                : 'border-transparent text-slate-300 hover:text-white'
            }"
          >
            ${f.label}
          </button>
        `;
      })
      .join('');

    this.garageFiltersEl.querySelectorAll('[data-tier-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = btn.getAttribute('data-tier-filter');
        const nextFilter: TierFilter = raw === 'all' ? 'all' : (Number(raw) as CarTier);
        if (nextFilter === this.tierFilter) return;
        this.tierFilter = nextFilter;
        const prevId = this.previewCarId;
        this.ensurePreviewInFilter();
        if (this.previewCarId !== prevId) {
          if (!this.saveManager.isCarOwned(this.previewCarId) && this.customizeDrawer !== null) {
            this.customizeDrawer = null;
            this.syncGarageFraming();
          }
          this.syncTurntable();
        }
        this.render();
      });
    });
  }

  private renderCarouselDots(cars: readonly CarDefinition[], activeId: string): void {
    this.carouselDotsEl.innerHTML = cars
      .map((car) => {
        const active = car.id === activeId;
        const owned = this.saveManager.isCarOwned(car.id);
        const dotClass = active
          ? 'w-5 h-2 bg-amber-400 shadow-[0_0_10px_rgba(245,158,11,0.75)]'
          : owned
            ? 'w-2 h-2 bg-sky-400/70 hover:bg-sky-300'
            : 'w-2 h-2 bg-slate-500/60 hover:bg-slate-400';

        return `
          <button
            type="button"
            data-carousel-dot="${car.id}"
            aria-label="${car.name}"
            class="rounded-full transition-all duration-150 ${dotClass}"
          ></button>
        `;
      })
      .join('');

    this.carouselDotsEl.querySelectorAll('[data-carousel-dot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-carousel-dot');
        if (!id || id === this.previewCarId) return;
        const list = this.getFilteredCars();
        const curIdx = list.findIndex((c) => c.id === this.previewCarId);
        const nextIdx = list.findIndex((c) => c.id === id);
        const dir: -1 | 1 = nextIdx >= curIdx ? 1 : -1;
        this.selectPreviewCar(id, dir);
      });
    });
  }

  private renderCornerAction(
    car: CarDefinition,
    isOwned: boolean,
    isEquipped: boolean,
    cash: number
  ): void {
    if (isEquipped) {
      this.garageCornerActionEl.innerHTML = `
        <div class="px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl bg-emerald-500/20 border border-emerald-400/70 backdrop-blur-md text-emerald-300 text-xs sm:text-sm font-black italic tracking-[0.14em] uppercase flex items-center gap-2 shadow-2xl">
          <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12"/>
          </svg>
          <span>Equipped</span>
        </div>
      `;
      return;
    }

    if (isOwned) {
      this.garageCornerActionEl.innerHTML = `
        <button
          id="corner-action-btn"
          type="button"
          class="px-5 sm:px-6 py-2.5 sm:py-3 rounded-2xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs sm:text-sm font-black italic tracking-[0.14em] uppercase active:scale-95 transition shadow-[0_0_24px_rgba(14,165,233,0.45)] border border-sky-200/70"
        >
          Select
        </button>
      `;
    } else {
      this.garageCornerActionEl.innerHTML = `
        <button
          id="corner-action-btn"
          type="button"
          class="px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-black italic tracking-[0.12em] uppercase active:scale-95 transition shadow-[0_0_26px_rgba(245,158,11,0.45)] border border-amber-200/70 tabular-nums"
        >
          BUY — ${formatCash(car.price)}
        </button>
      `;
    }

    this.garageCornerActionEl.querySelector('#corner-action-btn')?.addEventListener('click', () => {
      if (isOwned) {
        this.saveManager.selectCar(car.id);
        this.syncTurntable();
        return;
      }
      if (cash < car.price) {
        this.showInsufficientFundsCard(car, cash);
        return;
      }
      const res = this.saveManager.purchaseCar(car.id);
      if (res.ok) {
        this.sound.playPurchaseChime();
        this.haptics.impactLight();
        this.syncTurntable();
      }
    });
  }

  private renderSpecsDock(
    car: CarDefinition,
    isOwned: boolean,
    isEquipped: boolean
  ): void {
    const upgrades = this.saveManager.getUpgradesForCar(car.id);
    const currentSpecs = isOwned ? getEffectiveSpecs(car, upgrades) : car.specs;
    const currentBars = getNormalizedStatBars(currentSpecs);
    const showPreviewDelta = this.customizeDrawer === 'upgrades' && isOwned;
    const nextBars = showPreviewDelta
      ? getNormalizedStatBars(getNextUpgradeSpecs(car, upgrades))
      : currentBars;

    const statusBadge = isEquipped
      ? `<span class="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/60 text-[8px] sm:text-[9px] font-black tracking-widest text-emerald-300 uppercase">Equipped</span>`
      : isOwned
        ? `<span class="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/50 text-[8px] sm:text-[9px] font-black tracking-widest text-sky-300 uppercase">Owned</span>`
        : `<span class="px-1.5 py-0.5 rounded bg-slate-800/80 border border-white/15 text-[8px] sm:text-[9px] font-black tracking-widest text-amber-300 uppercase tabular-nums">${formatCash(car.price)}</span>`;

    const rows: Array<{ label: string; value: number; next: number; display: string }> = [
      { label: 'TOP SPEED', value: currentBars.topSpeed, next: nextBars.topSpeed, display: `${Math.round(currentSpecs.maxSpeed)} KM/H` },
      { label: 'ACCEL', value: currentBars.accel, next: nextBars.accel, display: `${currentSpecs.acceleration.toFixed(1)}` },
      { label: 'HANDLING', value: currentBars.handling, next: nextBars.handling, display: `${Math.round(currentSpecs.gripFactor * 100)}` },
      { label: 'BRAKING', value: currentBars.braking, next: nextBars.braking, display: `${Math.round(currentSpecs.brakingForce)}` },
      { label: 'NITRO', value: currentBars.nitro, next: nextBars.nitro, display: `${currentSpecs.nitroCapacity.toFixed(1)}S` },
    ];

    this.garageSpecsDockEl.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-white/10">
        <div class="flex items-center gap-2 min-w-0">
          <span class="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/60 text-[8px] sm:text-[9px] font-black tracking-widest text-amber-300 uppercase shrink-0">TIER ${car.tier}</span>
          <h2 class="text-sm sm:text-lg font-black italic tracking-tight text-white truncate">${car.name}</h2>
          ${statusBadge}
        </div>
      </div>

      <div class="space-y-1.5">
        ${rows
          .map(
            (r) => `
          <div class="flex items-center gap-2.5 sm:gap-3">
            <span class="w-20 sm:w-24 text-[9px] sm:text-[10px] font-bold tracking-[0.14em] text-slate-300 uppercase shrink-0">${r.label}</span>
            <div class="relative flex-1 h-2 rounded-full bg-slate-800/90 overflow-hidden">
              ${
                r.next > r.value
                  ? `<div class="absolute inset-y-0 left-0 rounded-full bg-amber-400/75" style="width: ${r.next}%;"></div>`
                  : ''
              }
              <div class="absolute inset-y-0 left-0 rounded-full bg-sky-400 transition-[width] duration-150" style="width: ${r.value}%;"></div>
            </div>
            <span class="w-16 sm:w-20 text-right text-[10px] sm:text-[11px] font-black text-slate-100 tabular-nums shrink-0">${r.display}</span>
          </div>
        `
          )
          .join('')}
      </div>
    `;
  }

  private renderCustomizeDrawer(
    car: CarDefinition,
    mode: 'upgrades' | 'paint',
    cash: number
  ): void {
    const headerHtml = `
      <div class="px-3 py-2 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
        <div class="flex items-center gap-1">
          <button
            type="button"
            data-drawer-tab="upgrades"
            class="px-2.5 py-1 rounded-lg text-[9px] font-black tracking-wider uppercase border transition ${
              mode === 'upgrades'
                ? 'bg-sky-500/25 border-sky-400 text-white'
                : 'border-transparent text-slate-400 hover:text-white'
            }"
          >
            Upgrades
          </button>
          <button
            type="button"
            data-drawer-tab="paint"
            class="px-2.5 py-1 rounded-lg text-[9px] font-black tracking-wider uppercase border transition ${
              mode === 'paint'
                ? 'bg-sky-500/25 border-sky-400 text-white'
                : 'border-transparent text-slate-400 hover:text-white'
            }"
          >
            Paint
          </button>
        </div>
        <button
          id="drawer-close-btn"
          type="button"
          aria-label="Close customize drawer"
          class="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition"
        >
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"/>
            <line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
    `;

    if (mode === 'upgrades') {
      const levels = this.saveManager.getUpgradesForCar(car.id);
      this.garageDrawerBodyEl.innerHTML = `
        ${headerHtml}
        <div class="garage-scroll flex-1 overflow-y-auto p-2.5 space-y-2">
          ${UPGRADE_CATEGORIES.map((meta) => {
            const level = levels[meta.id];
            const maxed = level >= MAX_UPGRADE_LEVEL;
            const cost = getUpgradeCost(car.tier, level);
            const canAfford = cash >= cost;
            const flashing = this.flashCategory === meta.id;

            const pips = Array.from({ length: MAX_UPGRADE_LEVEL }, (_, idx) => {
              const filled = idx < level;
              return `<span class="w-4 h-1.5 rounded-sm ${filled ? 'bg-amber-400' : 'bg-slate-700/90'}"></span>`;
            }).join('');

            return `
              <div class="rounded-xl border px-2.5 py-2 flex items-center justify-between gap-2 transition ${
                flashing
                  ? 'bg-emerald-500/20 border-emerald-400/80'
                  : 'bg-slate-900/60 border-white/10'
              }">
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <span class="text-[11px] font-black uppercase tracking-wider text-white">${meta.label}</span>
                    <span class="text-[9px] font-bold text-slate-400 tabular-nums">LV ${level}/${MAX_UPGRADE_LEVEL}</span>
                  </div>
                  <div class="text-[9px] text-sky-300/90 mt-0.5">${meta.perLevelSummary}</div>
                  <div class="flex items-center gap-1 mt-1">${pips}</div>
                </div>

                ${
                  maxed
                    ? `<div class="shrink-0 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-[9px] font-black tracking-widest text-emerald-300 uppercase">MAXED</div>`
                    : `<button
                        type="button"
                        data-buy-upgrade="${meta.id}"
                        ${canAfford ? '' : 'disabled'}
                        class="shrink-0 px-2.5 py-1.5 rounded-lg text-[9px] font-black tracking-wider uppercase transition tabular-nums ${
                          canAfford
                            ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 active:scale-95'
                            : 'bg-slate-800/80 border border-white/10 text-slate-500 cursor-not-allowed'
                        }"
                      >
                        BUY ${formatCash(cost)}
                      </button>`
                }
              </div>
            `;
          }).join('')}
        </div>
      `;

      this.garageDrawerBodyEl.querySelectorAll('[data-buy-upgrade]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const category = btn.getAttribute('data-buy-upgrade') as UpgradeCategory;
          const result = this.saveManager.purchaseUpgrade(car.id, category);
          if (result.ok) {
            this.sound.playPurchaseChime();
            this.haptics.impactLight();
            this.triggerUpgradeFlash(category);
          }
        });
      });
    } else {
      const activePaint = this.saveManager.getPaintForCar(car.id).toLowerCase();
      const activeGlow = this.saveManager.getUnderglowForCar(car.id).toLowerCase();

      this.garageDrawerBodyEl.innerHTML = `
        ${headerHtml}
        <div class="garage-scroll flex-1 overflow-y-auto p-2.5 space-y-3">
          <div>
            <div class="text-[9px] font-black tracking-[0.2em] text-slate-400 uppercase mb-1.5">Body Paint (Free)</div>
            <div class="grid grid-cols-2 gap-1.5">
              ${PAINT_SWATCHES.map((swatch) => {
                const selected = activePaint === swatch.hex.toLowerCase();
                return `
                  <button
                    type="button"
                    data-paint-hex="${swatch.hex}"
                    class="rounded-xl p-1.5 border text-left flex items-center gap-2 transition active:scale-95 ${
                      selected
                        ? 'bg-sky-500/20 border-sky-400 text-white'
                        : 'bg-slate-900/60 border-white/10 text-slate-200 hover:border-white/30'
                    }"
                  >
                    <span
                      class="w-6 h-6 rounded-lg border border-white/25 shrink-0"
                      style="background: ${swatch.swatchColor};"
                    ></span>
                    <span class="text-[10px] font-bold leading-tight truncate">${swatch.name}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>

          <div>
            <div class="text-[9px] font-black tracking-[0.2em] text-slate-400 uppercase mb-1.5">Neon Underglow</div>
            <div class="grid grid-cols-2 gap-1.5">
              ${UNDERGLOW_SWATCHES.map((swatch) => {
                const owned = this.saveManager.isUnderglowOwned(swatch.hex);
                const selected = activeGlow === swatch.hex.toLowerCase();
                const canAfford = cash >= swatch.price;
                const swatchBg = swatch.hex === 'none' ? '#1e293b' : swatch.hex;
                const shadow = swatch.hex === 'none' ? 'none' : `0 0 10px ${swatch.hex}`;

                return `
                  <button
                    type="button"
                    data-glow-hex="${swatch.hex}"
                    ${owned || canAfford ? '' : 'disabled'}
                    class="rounded-xl p-1.5 border text-left flex items-center gap-2 transition active:scale-95 ${
                      selected
                        ? 'bg-sky-500/20 border-sky-400 text-white'
                        : owned || canAfford
                          ? 'bg-slate-900/60 border-white/10 text-slate-200 hover:border-white/30'
                          : 'bg-slate-900/40 border-white/5 text-slate-500 cursor-not-allowed'
                    }"
                  >
                    <span
                      class="w-6 h-6 rounded-full border border-white/30 shrink-0"
                      style="background: ${swatchBg}; box-shadow: ${shadow};"
                    ></span>
                    <div class="min-w-0">
                      <div class="text-[10px] font-bold leading-tight truncate">${swatch.name}</div>
                      <div class="text-[8px] font-black uppercase tracking-wider ${
                        selected ? 'text-sky-300' : owned ? 'text-emerald-300' : 'text-amber-300'
                      }">${selected ? 'Active' : owned ? 'Owned' : formatCash(swatch.price)}</div>
                    </div>
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        </div>
      `;

      this.garageDrawerBodyEl.querySelectorAll('[data-paint-hex]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const hex = btn.getAttribute('data-paint-hex') ?? 'stock';
          this.scene.setPaint(hex);
          this.saveManager.setPaintForCar(car.id, hex);
        });
      });

      this.garageDrawerBodyEl.querySelectorAll('[data-glow-hex]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const hex = btn.getAttribute('data-glow-hex') ?? 'none';
          if (this.saveManager.isUnderglowOwned(hex)) {
            this.scene.setUnderglow(hex);
            this.saveManager.setUnderglowForCar(car.id, hex);
          } else {
            const res = this.saveManager.purchaseUnderglow(car.id, hex);
            if (res.ok) {
              this.scene.setUnderglow(hex);
              this.sound.playPurchaseChime();
              this.haptics.impactLight();
            }
          }
        });
      });
    }

    this.garageDrawerBodyEl.querySelectorAll('[data-drawer-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-drawer-tab') as 'upgrades' | 'paint';
        if (next === this.customizeDrawer) return;
        this.customizeDrawer = next;
        this.render();
      });
    });

    this.garageDrawerBodyEl.querySelector('#drawer-close-btn')?.addEventListener('click', () => {
      this.customizeDrawer = null;
      this.syncGarageFraming();
      this.render();
    });
  }

  private renderCircuitsModal(): void {
    const save = this.saveManager.getSave();
    const selectedId = save.selectedTrackId;
    const cash = save.cash;

    this.circuitsBodyEl.innerHTML = `
      <div class="grid grid-cols-2 gap-2">
        ${(['race', 'time_trial'] as RaceMode[])
          .map((m) => {
            const active = this.raceMode === m;
            return `
              <button
                type="button"
                data-circuit-mode="${m}"
                class="py-2 rounded-xl border text-[11px] font-black uppercase tracking-wider transition ${
                  active
                    ? 'bg-sky-500/25 border-sky-400 text-white'
                    : 'bg-slate-800/65 border-white/10 text-slate-400 hover:text-white'
                }"
              >
                ${m === 'race' ? '3-Lap Race (AI)' : 'Time Trial (Ghost)'}
              </button>
            `;
          })
          .join('')}
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        ${TRACK_CATALOG.map((track) => {
          const unlocked = this.saveManager.isTrackUnlocked(track.id);
          const selected = track.id === selectedId;
          const bestLap = this.saveManager.getBestLapTime(track.id);
          const canAfford = cash >= track.unlockCost;

          const diffColor =
            track.difficulty === 'EASY'
              ? 'text-emerald-300 border-emerald-400/50 bg-emerald-500/15'
              : track.difficulty === 'MEDIUM'
                ? 'text-sky-300 border-sky-400/50 bg-sky-500/15'
                : track.difficulty === 'HARD'
                  ? 'text-amber-300 border-amber-400/50 bg-amber-500/15'
                  : 'text-rose-300 border-rose-400/50 bg-rose-500/15';

          return `
            <div class="rounded-xl border p-3 flex flex-col justify-between gap-2.5 transition ${
              selected
                ? 'bg-sky-500/18 border-sky-400'
                : 'bg-slate-800/55 border-white/10'
            }">
              <div>
                <div class="flex items-center justify-between gap-2">
                  <span class="text-sm font-black italic uppercase text-white">${track.name}</span>
                  <span class="px-1.5 py-0.5 rounded border text-[8px] font-black tracking-wider ${diffColor}">${track.difficulty}</span>
                </div>
                <div class="text-[10px] text-slate-300 mt-0.5">${track.styleTag}</div>
                <div class="flex items-center gap-3 text-[9px] text-slate-400 tabular-nums mt-1.5">
                  <span>PAYOUT <strong class="text-emerald-300">${track.payoutMultiplier.toFixed(2)}x</strong></span>
                  <span>BEST <strong class="text-sky-300">${bestLap !== null ? formatLapTime(bestLap) : '--:--.---'}</strong></span>
                </div>
              </div>

              ${
                selected
                  ? `<span class="w-full text-center px-2.5 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/60 text-[9px] font-black tracking-widest text-emerald-300 uppercase">Selected</span>`
                  : unlocked
                    ? `<button
                        type="button"
                        data-select-track="${track.id}"
                        class="w-full px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-[10px] font-black uppercase tracking-wider active:scale-95 transition"
                      >
                        Select
                      </button>`
                    : `<button
                        type="button"
                        data-unlock-track="${track.id}"
                        ${canAfford ? '' : 'disabled'}
                        class="w-full px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider tabular-nums transition ${
                          canAfford
                            ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 active:scale-95'
                            : 'bg-slate-800/80 border border-white/10 text-slate-500 cursor-not-allowed'
                        }"
                      >
                        Unlock ${formatCash(track.unlockCost)}
                      </button>`
              }
            </div>
          `;
        }).join('')}
      </div>
    `;

    this.circuitsBodyEl.querySelectorAll('[data-circuit-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.raceMode = btn.getAttribute('data-circuit-mode') as RaceMode;
        this.renderCircuitsModal();
        this.render();
      });
    });

    this.circuitsBodyEl.querySelectorAll('[data-select-track]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-select-track') as TrackId;
        this.saveManager.selectTrack(id);
      });
    });

    this.circuitsBodyEl.querySelectorAll('[data-unlock-track]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-unlock-track') as TrackId;
        const res = this.saveManager.purchaseTrack(id);
        if (res.ok) {
          this.sound.playPurchaseChime();
          this.haptics.impactLight();
        }
      });
    });
  }

  private renderSettingsModal(): void {
    const settings = this.input.getSettings();
    const pillClass = (active: boolean) =>
      active
        ? 'bg-sky-500/25 border-sky-400 text-white font-black'
        : 'bg-slate-800/80 border-white/10 text-slate-300 hover:border-white/30';

    this.settingsBodyEl.innerHTML = `
      <div>
        <div class="text-[10px] font-bold tracking-[0.18em] text-slate-400 uppercase mb-1.5">Graphics Quality</div>
        <div class="grid grid-cols-3 gap-2">
          ${(['low', 'medium', 'high'] as GraphicsQuality[])
            .map(
              (q) => `
            <button
              type="button"
              data-gs-quality="${q}"
              class="py-2 rounded-lg border text-xs uppercase tracking-wider transition ${pillClass(
                settings.graphicsQuality === q
              )}"
            >
              ${q.toUpperCase()}
            </button>
          `
            )
            .join('')}
        </div>
        <div class="text-[10px] text-slate-400 mt-1">Low disables shadows & smoke for budget Android phones. High enables 2048px soft shadows.</div>
      </div>

      <div class="flex items-center justify-between rounded-xl bg-slate-800/55 border border-white/10 px-3 py-2.5">
        <div>
          <div class="text-xs font-bold uppercase tracking-wider text-white">Haptic Feedback</div>
          <div class="text-[10px] text-slate-400">Vibration on shifts, nitro & impacts</div>
        </div>
        <button
          id="gs-haptics-btn"
          type="button"
          class="relative w-12 h-7 rounded-full border transition ${
            settings.hapticsEnabled
              ? 'bg-emerald-500/80 border-emerald-300'
              : 'bg-slate-700 border-white/20'
          }"
        >
          <span class="block w-5 h-5 rounded-full bg-white shadow transition-transform ${
            settings.hapticsEnabled ? 'translate-x-6' : 'translate-x-1'
          }"></span>
        </button>
      </div>

      <div class="rounded-xl bg-slate-800/55 border border-white/10 px-3 py-2.5 space-y-2">
        <div class="flex items-center justify-between">
          <div>
            <div class="text-xs font-bold uppercase tracking-wider text-white">Sound Effects</div>
            <div class="text-[10px] text-slate-400">Synthesized engine, turbo, drift & SFX</div>
          </div>
          <button
            id="gs-sound-btn"
            type="button"
            class="relative w-12 h-7 rounded-full border transition ${
              settings.soundEnabled
                ? 'bg-sky-500/80 border-sky-300'
                : 'bg-slate-700 border-white/20'
            }"
          >
            <span class="block w-5 h-5 rounded-full bg-white shadow transition-transform ${
              settings.soundEnabled ? 'translate-x-6' : 'translate-x-1'
            }"></span>
          </button>
        </div>
        <div>
          <div class="flex items-center justify-between mb-1">
            <span class="text-[10px] font-bold tracking-[0.14em] text-slate-300 uppercase">Master Volume</span>
            <span id="gs-vol-val" class="text-[11px] font-black text-sky-300 tabular-nums">${Math.round(settings.masterVolume * 100)}%</span>
          </div>
          <input
            id="gs-vol-slider"
            type="range"
            min="0"
            max="1"
            step="0.05"
            value="${settings.masterVolume}"
            class="atomic-slider"
          />
        </div>
      </div>

      <div class="pt-1 flex items-center justify-between border-t border-white/10">
        <span class="text-[10px] text-slate-400">3D assets attributed under CC-BY</span>
        <button
          id="gs-credits-btn"
          type="button"
          class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/15 text-[10px] font-bold uppercase tracking-wider text-slate-200 transition"
        >
          CC-BY Credits
        </button>
      </div>
    `;

    this.settingsBodyEl.querySelectorAll('[data-gs-quality]').forEach((el) => {
      el.addEventListener('click', () => {
        const q = el.getAttribute('data-gs-quality') as GraphicsQuality;
        this.input.updateSettings({ graphicsQuality: q });
      });
    });

    this.settingsBodyEl.querySelector('#gs-haptics-btn')?.addEventListener('click', () => {
      this.input.updateSettings({ hapticsEnabled: !this.input.getSettings().hapticsEnabled });
    });

    this.settingsBodyEl.querySelector('#gs-sound-btn')?.addEventListener('click', () => {
      this.input.updateSettings({ soundEnabled: !this.input.getSettings().soundEnabled });
    });

    this.settingsBodyEl.querySelector('#gs-credits-btn')?.addEventListener('click', () => {
      this.openModal(this.creditsModalEl);
    });

    const volSlider = this.settingsBodyEl.querySelector('#gs-vol-slider') as HTMLInputElement | null;
    const volVal = this.settingsBodyEl.querySelector('#gs-vol-val') as HTMLElement | null;
    if (volSlider && volVal) {
      volSlider.addEventListener('input', () => {
        const val = parseFloat(volSlider.value);
        volVal.textContent = `${Math.round(val * 100)}%`;
        this.input.updateSettings({ masterVolume: val });
      });
    }
  }

  private renderMilestonesModal(): void {
    const completed = new Set(this.saveManager.getSave().completedMilestoneIds);
    this.milestonesBodyEl.innerHTML = MILESTONES.map((m) => {
      const done = completed.has(m.id);
      return `
        <div class="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 ${
          done
            ? 'bg-emerald-500/15 border-emerald-400/50'
            : 'bg-slate-800/55 border-white/10'
        }">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-xs font-black uppercase tracking-wider ${done ? 'text-emerald-300' : 'text-white'}">${m.title}</span>
              ${
                done
                  ? `<span class="px-1.5 py-0.5 rounded bg-emerald-500/25 text-[8px] font-black text-emerald-300 uppercase">Done</span>`
                  : ''
              }
            </div>
            <div class="text-[11px] text-slate-300 mt-0.5">${m.description}</div>
          </div>
          <div class="shrink-0 text-right font-black tabular-nums text-xs ${done ? 'text-emerald-300' : 'text-amber-300'}">
            +${formatCash(m.reward)}
          </div>
        </div>
      `;
    }).join('');
  }

  private triggerUpgradeFlash(category: UpgradeCategory): void {
    this.flashCategory = category;
    this.render();
    if (this.flashTimer !== null) {
      window.clearTimeout(this.flashTimer);
    }
    this.flashTimer = window.setTimeout(() => {
      this.flashCategory = null;
      this.flashTimer = null;
      this.render();
    }, 360);
  }
}

function formatCash(amount: number): string {
  return `$${Math.round(amount).toLocaleString('en-US')}`;
}

function formatLapTime(ms: number): string {
  const totalMs = Math.max(0, Math.floor(ms));
  const minutes = Math.floor(totalMs / 60000);
  const seconds = Math.floor((totalMs % 60000) / 1000);
  const millis = totalMs % 1000;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}
