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

type GarageTab = 'upgrades' | 'paint' | 'dealership' | 'circuits';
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

  private activeTab: GarageTab = 'upgrades';
  private tierFilter: TierFilter = 'all';
  private raceMode: RaceMode = 'race';
  private previewCarId: string;
  private flashCategory: UpgradeCategory | null = null;
  private flashTimer: number | null = null;
  private unsubscribeSave: (() => void) | null = null;
  private unsubscribeSettings: (() => void) | null = null;

  private shellEl!: HTMLElement;
  private cashEl!: HTMLElement;
  private raceBtnLabelEl!: HTMLElement;
  private modeToggleEl!: HTMLElement;
  private tabsEl!: HTMLElement;
  private statsCardEl!: HTMLElement;
  private panelBodyEl!: HTMLElement;
  private dragZoneEl!: HTMLElement;
  private creditsModalEl!: HTMLElement;
  private settingsModalEl!: HTMLElement;
  private settingsBodyEl!: HTMLElement;
  private milestonesModalEl!: HTMLElement;
  private milestonesBodyEl!: HTMLElement;
  private milestonesCountEl!: HTMLElement;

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

    this.buildShell();
    this.scene.attachDragTarget(this.dragZoneEl);
    this.syncTurntable();
    this.render();

    this.unsubscribeSave = this.saveManager.subscribe(() => {
      this.render();
    });
    this.unsubscribeSettings = this.input.subscribeSettings(() => {
      if (!this.settingsModalEl.classList.contains('hidden')) {
        this.renderSettingsModal();
      }
    });
  }

  public setVisible(visible: boolean): void {
    this.shellEl.classList.toggle('hidden', !visible);
    this.shellEl.classList.toggle('flex', visible);
    if (!visible) {
      this.creditsModalEl.classList.add('hidden');
      this.creditsModalEl.classList.remove('flex');
      this.settingsModalEl.classList.add('hidden');
      this.settingsModalEl.classList.remove('flex');
      this.milestonesModalEl.classList.add('hidden');
      this.milestonesModalEl.classList.remove('flex');
    } else {
      this.previewCarId = this.saveManager.getSelectedCarId();
      this.syncTurntable();
      this.render();
    }
  }

  public refresh(): void {
    this.syncTurntable();
    this.render();
  }

  public dispose(): void {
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
      <div id="garage-shell" class="relative w-full h-full flex flex-col justify-between gap-2">
        <!-- Top Bar -->
        <div class="flex items-center justify-between gap-2 z-10">
          <div class="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <div class="hud-interactive hud-panel rounded-xl px-2.5 py-2 flex items-center gap-2 shadow-lg shrink-0">
              <svg class="w-4 h-4 text-amber-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="9"/>
                <path d="M12 7v5l3 3"/>
              </svg>
              <div class="leading-none hidden lg:block">
                <div class="text-xs font-black italic tracking-[0.14em] text-white uppercase">AtomicRacer</div>
                <div class="text-[8px] font-bold tracking-[0.22em] text-amber-400 uppercase mt-0.5">Garage</div>
              </div>
            </div>

            <div id="garage-tabs" class="hud-interactive hud-panel rounded-xl p-1 flex items-center gap-0.5 shadow-lg"></div>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            <button
              id="garage-milestones-btn"
              type="button"
              class="hud-interactive hud-panel px-2.5 py-2 rounded-xl text-[9px] sm:text-[10px] font-bold tracking-wider uppercase text-amber-300 hover:text-amber-200 transition flex items-center gap-1"
            >
              <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/>
                <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/>
                <path d="M4 22h16"/>
                <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/>
                <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/>
                <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>
              </svg>
              <span id="garage-milestones-count" class="tabular-nums">0/8</span>
            </button>

            <button
              id="garage-settings-btn"
              type="button"
              aria-label="Graphics, audio, and haptic settings"
              class="hud-interactive hud-panel p-2 rounded-xl text-slate-200 hover:text-white hover:border-sky-400/70 transition"
            >
              <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="3"/>
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
              </svg>
            </button>

            <button
              id="garage-credits-btn"
              type="button"
              class="hud-interactive hud-panel px-2 py-2 rounded-xl text-[9px] sm:text-[10px] font-bold tracking-wider uppercase text-slate-300 hover:text-white transition hidden md:inline-flex"
            >
              Credits
            </button>

            <div class="hud-interactive hud-panel rounded-xl px-2.5 py-2 flex items-center gap-1 shadow-lg">
              <svg class="w-3.5 h-3.5 text-emerald-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="9"/>
                <path d="M12 7v10M15 9.5c0-1.1-1.3-2-3-2s-3 .9-3 2 1.3 1.7 3 2 3 .9 3 2-1.3 2-3 2-3-.9-3-2"/>
              </svg>
              <span id="garage-cash" class="text-xs sm:text-sm font-black text-emerald-300 tabular-nums">$1,000</span>
            </div>

            <div id="garage-mode-toggle" class="hud-interactive hud-panel rounded-xl p-0.5 hidden sm:flex items-center gap-0.5"></div>

            <button
              id="garage-race-btn"
              type="button"
              class="hud-interactive px-3 sm:px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black italic text-[10px] sm:text-xs tracking-[0.1em] uppercase shadow-[0_0_24px_rgba(245,158,11,0.45)] active:scale-95 transition flex items-center gap-1.5"
            >
              <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                <path d="M6 4l14 8-14 8V4z"/>
              </svg>
              <span id="garage-race-label">Race Nairobi</span>
            </button>
          </div>
        </div>

        <!-- Main Landscape Split -->
        <div class="relative flex-1 min-h-0 flex items-end justify-between gap-3">
          <div
            id="garage-drag-zone"
            class="hud-interactive absolute inset-0 right-[min(370px,44vw)] cursor-grab active:cursor-grabbing"
            style="touch-action: none;"
          >
            <div class="pointer-events-none absolute top-2 left-2 flex items-center gap-1.5 text-[9px] font-bold tracking-[0.2em] text-slate-400/80 uppercase">
              <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 12a9 9 0 0 1 15.5-6.3L21 8"/>
                <path d="M21 3v5h-5"/>
                <path d="M21 12a9 9 0 0 1-15.5 6.3L3 16"/>
                <path d="M3 21v-5h5"/>
              </svg>
              <span>Drag to rotate</span>
            </div>
          </div>

          <div id="garage-stats-card" class="relative z-10 hud-panel rounded-2xl p-3 sm:p-3.5 w-[min(315px,44vw)] shadow-2xl"></div>

          <div class="relative z-10 hud-interactive hud-panel rounded-2xl w-[min(356px,44vw)] h-full max-h-full flex flex-col overflow-hidden shadow-2xl">
            <div id="garage-panel-body" class="flex-1 min-h-0 flex flex-col"></div>
          </div>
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
    this.cashEl = this.root.querySelector('#garage-cash') as HTMLElement;
    this.raceBtnLabelEl = this.root.querySelector('#garage-race-label') as HTMLElement;
    this.modeToggleEl = this.root.querySelector('#garage-mode-toggle') as HTMLElement;
    this.tabsEl = this.root.querySelector('#garage-tabs') as HTMLElement;
    this.statsCardEl = this.root.querySelector('#garage-stats-card') as HTMLElement;
    this.panelBodyEl = this.root.querySelector('#garage-panel-body') as HTMLElement;
    this.dragZoneEl = this.root.querySelector('#garage-drag-zone') as HTMLElement;
    this.creditsModalEl = this.root.querySelector('#garage-credits-modal') as HTMLElement;
    this.settingsModalEl = this.root.querySelector('#garage-settings-modal') as HTMLElement;
    this.settingsBodyEl = this.root.querySelector('#garage-settings-body') as HTMLElement;
    this.milestonesModalEl = this.root.querySelector('#garage-milestones-modal') as HTMLElement;
    this.milestonesBodyEl = this.root.querySelector('#garage-milestones-body') as HTMLElement;
    this.milestonesCountEl = this.root.querySelector('#garage-milestones-count') as HTMLElement;

    const raceBtn = this.root.querySelector('#garage-race-btn') as HTMLButtonElement;
    raceBtn.addEventListener('click', () => this.callbacks.onStartRace(this.raceMode));

    const settingsBtn = this.root.querySelector('#garage-settings-btn') as HTMLButtonElement;
    settingsBtn.addEventListener('click', () => {
      this.renderSettingsModal();
      this.settingsModalEl.classList.remove('hidden');
      this.settingsModalEl.classList.add('flex');
    });
    const closeSettingsBtn = this.root.querySelector('#settings-close-btn') as HTMLButtonElement;
    closeSettingsBtn.addEventListener('click', () => {
      this.settingsModalEl.classList.add('hidden');
      this.settingsModalEl.classList.remove('flex');
    });

    const creditsBtn = this.root.querySelector('#garage-credits-btn') as HTMLButtonElement;
    creditsBtn.addEventListener('click', () => {
      this.creditsModalEl.classList.remove('hidden');
      this.creditsModalEl.classList.add('flex');
    });
    const closeCreditsBtn = this.root.querySelector('#credits-close-btn') as HTMLButtonElement;
    closeCreditsBtn.addEventListener('click', () => {
      this.creditsModalEl.classList.add('hidden');
      this.creditsModalEl.classList.remove('flex');
    });

    const msBtn = this.root.querySelector('#garage-milestones-btn') as HTMLButtonElement;
    msBtn.addEventListener('click', () => {
      this.renderMilestonesModal();
      this.milestonesModalEl.classList.remove('hidden');
      this.milestonesModalEl.classList.add('flex');
    });
    const closeMsBtn = this.root.querySelector('#milestones-close-btn') as HTMLButtonElement;
    closeMsBtn.addEventListener('click', () => {
      this.milestonesModalEl.classList.add('hidden');
      this.milestonesModalEl.classList.remove('flex');
    });
  }

  private syncTurntable(): void {
    const car = getCarById(this.previewCarId);
    const owned = this.saveManager.isCarOwned(car.id);
    const paintHex = owned ? this.saveManager.getPaintForCar(car.id) : 'stock';
    const underglowHex = owned ? this.saveManager.getUnderglowForCar(car.id) : 'none';
    this.scene.showCar(car, paintHex, underglowHex);
  }

  private render(): void {
    const save = this.saveManager.getSave();
    const previewCar = getCarById(this.previewCarId);
    const isOwned = save.ownedCarIds.includes(previewCar.id);
    const isEquipped = save.selectedCarId === previewCar.id;
    const activeTrack = getTrackById(save.selectedTrackId);

    this.cashEl.textContent = formatCash(save.cash);
    this.milestonesCountEl.textContent = `${save.completedMilestoneIds.length}/${MILESTONES.length}`;
    this.raceBtnLabelEl.textContent =
      this.raceMode === 'time_trial' ? `Trial ${activeTrack.name}` : `Race ${activeTrack.name}`;

    this.renderModeToggle();
    this.renderTabs();
    this.renderStatsCard(previewCar, isOwned, isEquipped);
    this.renderRightPanel(previewCar, isOwned, isEquipped, save.cash);
  }

  private renderModeToggle(): void {
    this.modeToggleEl.innerHTML = (['race', 'time_trial'] as RaceMode[])
      .map((m) => {
        const active = this.raceMode === m;
        return `
          <button
            type="button"
            data-race-mode="${m}"
            class="px-2 py-1.5 rounded-lg text-[9px] font-black tracking-wider uppercase transition ${
              active ? 'bg-sky-500/30 text-sky-200 border border-sky-400/70' : 'text-slate-400 border border-transparent hover:text-white'
            }"
          >
            ${m === 'race' ? 'Race' : 'Time Trial'}
          </button>
        `;
      })
      .join('');

    this.modeToggleEl.querySelectorAll('[data-race-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.raceMode = btn.getAttribute('data-race-mode') as RaceMode;
        this.render();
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
    `;

    this.settingsBodyEl.querySelectorAll('[data-gs-quality]').forEach((el) => {
      el.addEventListener('click', () => {
        const q = el.getAttribute('data-gs-quality') as GraphicsQuality;
        this.input.updateSettings({ graphicsQuality: q });
      });
    });

    const hapBtn = this.settingsBodyEl.querySelector('#gs-haptics-btn') as HTMLButtonElement | null;
    hapBtn?.addEventListener('click', () => {
      this.input.updateSettings({ hapticsEnabled: !this.input.getSettings().hapticsEnabled });
    });

    const soundBtn = this.settingsBodyEl.querySelector('#gs-sound-btn') as HTMLButtonElement | null;
    soundBtn?.addEventListener('click', () => {
      this.input.updateSettings({ soundEnabled: !this.input.getSettings().soundEnabled });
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

  private renderTabs(): void {
    const tabs: Array<{ id: GarageTab; label: string }> = [
      { id: 'upgrades', label: 'Upgrades' },
      { id: 'paint', label: 'Paint' },
      { id: 'dealership', label: 'Cars' },
      { id: 'circuits', label: 'Circuits' },
    ];

    this.tabsEl.innerHTML = tabs
      .map((t) => {
        const active = this.activeTab === t.id;
        return `
          <button
            type="button"
            data-garage-tab="${t.id}"
            class="px-2 sm:px-2.5 py-1.5 rounded-lg text-[9px] sm:text-[10px] font-black tracking-[0.1em] uppercase transition ${
              active
                ? 'bg-sky-500/25 border border-sky-400/80 text-white'
                : 'border border-transparent text-slate-300 hover:text-white'
            }"
          >
            ${t.label}
          </button>
        `;
      })
      .join('');

    this.tabsEl.querySelectorAll('[data-garage-tab]').forEach((el) => {
      el.addEventListener('click', () => {
        const tab = el.getAttribute('data-garage-tab') as GarageTab;
        if (tab === this.activeTab) return;
        this.activeTab = tab;
        if (tab !== 'dealership' && !this.saveManager.isCarOwned(this.previewCarId)) {
          this.previewCarId = this.saveManager.getSelectedCarId();
          this.syncTurntable();
        }
        this.render();
      });
    });
  }

  private renderStatsCard(car: CarDefinition, isOwned: boolean, isEquipped: boolean): void {
    const upgrades = this.saveManager.getUpgradesForCar(car.id);
    const currentSpecs = isOwned ? getEffectiveSpecs(car, upgrades) : car.specs;
    const currentBars = getNormalizedStatBars(currentSpecs);
    const showPreviewDelta = this.activeTab === 'upgrades' && isOwned;
    const nextBars = showPreviewDelta
      ? getNormalizedStatBars(getNextUpgradeSpecs(car, upgrades))
      : currentBars;

    const statusBadge = isEquipped
      ? `<span class="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/60 text-[9px] font-black tracking-widest text-emerald-300 uppercase">Equipped</span>`
      : isOwned
        ? `<span class="px-2 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/50 text-[9px] font-black tracking-widest text-sky-300 uppercase">Owned</span>`
        : `<span class="px-2 py-0.5 rounded-md bg-slate-800/80 border border-white/15 text-[9px] font-black tracking-widest text-slate-300 uppercase">${formatCash(car.price)}</span>`;

    const rows: Array<{ label: string; value: number; next: number; display: string }> = [
      { label: 'TOP SPEED', value: currentBars.topSpeed, next: nextBars.topSpeed, display: `${Math.round(currentSpecs.maxSpeed)} KM/H` },
      { label: 'ACCEL', value: currentBars.accel, next: nextBars.accel, display: `${currentSpecs.acceleration.toFixed(1)}` },
      { label: 'HANDLING', value: currentBars.handling, next: nextBars.handling, display: `${Math.round(currentSpecs.gripFactor * 100)}` },
      { label: 'BRAKING', value: currentBars.braking, next: nextBars.braking, display: `${Math.round(currentSpecs.brakingForce)}` },
      { label: 'NITRO', value: currentBars.nitro, next: nextBars.nitro, display: `${currentSpecs.nitroCapacity.toFixed(1)}S` },
    ];

    this.statsCardEl.innerHTML = `
      <div class="flex items-center justify-between gap-2 mb-2">
        <div class="min-w-0">
          <div class="flex items-center gap-1.5">
            <span class="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/60 text-[9px] font-black tracking-widest text-amber-300 uppercase">TIER ${car.tier}</span>
            ${statusBadge}
          </div>
          <h2 class="text-base sm:text-lg font-black italic tracking-tight text-white truncate mt-1">${car.name}</h2>
        </div>
      </div>

      <div class="space-y-1.5">
        ${rows
          .map(
            (r) => `
          <div>
            <div class="flex items-center justify-between text-[9px] font-bold tracking-[0.14em] mb-0.5">
              <span class="text-slate-300">${r.label}</span>
              <span class="text-slate-200 tabular-nums">${r.display}</span>
            </div>
            <div class="relative w-full h-1.5 rounded-full bg-slate-800/90 overflow-hidden">
              ${
                r.next > r.value
                  ? `<div class="absolute inset-y-0 left-0 rounded-full bg-amber-400/75" style="width: ${r.next}%;"></div>`
                  : ''
              }
              <div class="absolute inset-y-0 left-0 rounded-full bg-sky-400 transition-[width] duration-150" style="width: ${r.value}%;"></div>
            </div>
          </div>
        `
          )
          .join('')}
      </div>
    `;
  }

  private renderRightPanel(
    car: CarDefinition,
    isOwned: boolean,
    isEquipped: boolean,
    cash: number
  ): void {
    if (this.activeTab === 'upgrades') {
      this.renderUpgradesTab(car, isOwned, cash);
    } else if (this.activeTab === 'paint') {
      this.renderPaintTab(car, isOwned, cash);
    } else if (this.activeTab === 'dealership') {
      this.renderDealershipTab(car, isOwned, isEquipped, cash);
    } else {
      this.renderCircuitsTab(cash);
    }
  }

  private renderUpgradesTab(car: CarDefinition, isOwned: boolean, cash: number): void {
    if (!isOwned) {
      this.panelBodyEl.innerHTML = this.renderLockedPrompt('Unlock this car in the Dealership to install upgrades.');
      this.bindLockedPromptButton();
      return;
    }

    const levels = this.saveManager.getUpgradesForCar(car.id);

    this.panelBodyEl.innerHTML = `
      <div class="px-3.5 pt-3 pb-2 border-b border-white/10">
        <h3 class="text-xs font-black tracking-[0.2em] text-white uppercase">Performance Upgrades</h3>
        <p class="text-[10px] text-slate-400">Tier ${car.tier} tuning — applied immediately in races</p>
      </div>

      <div class="garage-scroll flex-1 overflow-y-auto p-3 space-y-2">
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
            <div class="rounded-xl border px-3 py-2 flex items-center justify-between gap-2 transition ${
              flashing
                ? 'bg-emerald-500/20 border-emerald-400/80'
                : 'bg-slate-900/60 border-white/10'
            }">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="text-xs font-black uppercase tracking-wider text-white">${meta.label}</span>
                  <span class="text-[9px] font-bold text-slate-400 tabular-nums">LV ${level}/${MAX_UPGRADE_LEVEL}</span>
                </div>
                <div class="text-[9px] text-sky-300/90 mt-0.5">${meta.perLevelSummary}</div>
                <div class="flex items-center gap-1 mt-1.5">${pips}</div>
              </div>

              ${
                maxed
                  ? `<div class="shrink-0 px-3 py-2 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-[10px] font-black tracking-widest text-emerald-300 uppercase">MAXED</div>`
                  : `<button
                      type="button"
                      data-buy-upgrade="${meta.id}"
                      ${canAfford ? '' : 'disabled'}
                      class="shrink-0 px-3 py-2 rounded-lg text-[10px] font-black tracking-wider uppercase transition tabular-nums ${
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

    this.panelBodyEl.querySelectorAll('[data-buy-upgrade]').forEach((btn) => {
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
  }

  private renderPaintTab(car: CarDefinition, isOwned: boolean, cash: number): void {
    if (!isOwned) {
      this.panelBodyEl.innerHTML = this.renderLockedPrompt('Unlock this car in the Dealership to customize its paint & underglow.');
      this.bindLockedPromptButton();
      return;
    }

    const activePaint = this.saveManager.getPaintForCar(car.id).toLowerCase();
    const activeGlow = this.saveManager.getUnderglowForCar(car.id).toLowerCase();

    this.panelBodyEl.innerHTML = `
      <div class="px-3.5 pt-3 pb-2 border-b border-white/10">
        <h3 class="text-xs font-black tracking-[0.2em] text-white uppercase">Paint & Underglow</h3>
        <p class="text-[10px] text-slate-400">Free body respray & neon chassis underglow</p>
      </div>

      <div class="garage-scroll flex-1 overflow-y-auto p-3 space-y-3.5">
        <div>
          <div class="text-[9px] font-black tracking-[0.2em] text-slate-400 uppercase mb-1.5">Body Paint (Free)</div>
          <div class="grid grid-cols-2 gap-1.5">
            ${PAINT_SWATCHES.map((swatch) => {
              const selected = activePaint === swatch.hex.toLowerCase();
              return `
                <button
                  type="button"
                  data-paint-hex="${swatch.hex}"
                  class="rounded-xl p-2 border text-left flex items-center gap-2 transition active:scale-95 ${
                    selected
                      ? 'bg-sky-500/20 border-sky-400 text-white'
                      : 'bg-slate-900/60 border-white/10 text-slate-200 hover:border-white/30'
                  }"
                >
                  <span
                    class="w-7 h-7 rounded-lg border border-white/25 shrink-0"
                    style="background: ${swatch.swatchColor};"
                  ></span>
                  <span class="text-[11px] font-bold leading-tight truncate">${swatch.name}</span>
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
              const shadow = swatch.hex === 'none' ? 'none' : `0 0 12px ${swatch.hex}`;

              return `
                <button
                  type="button"
                  data-glow-hex="${swatch.hex}"
                  ${owned || canAfford ? '' : 'disabled'}
                  class="rounded-xl p-2 border text-left flex items-center gap-2 transition active:scale-95 ${
                    selected
                      ? 'bg-sky-500/20 border-sky-400 text-white'
                      : owned || canAfford
                        ? 'bg-slate-900/60 border-white/10 text-slate-200 hover:border-white/30'
                        : 'bg-slate-900/40 border-white/5 text-slate-500 cursor-not-allowed'
                  }"
                >
                  <span
                    class="w-7 h-7 rounded-full border border-white/30 shrink-0"
                    style="background: ${swatchBg}; box-shadow: ${shadow};"
                  ></span>
                  <div class="min-w-0">
                    <div class="text-[11px] font-bold leading-tight truncate">${swatch.name}</div>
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

    this.panelBodyEl.querySelectorAll('[data-paint-hex]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hex = btn.getAttribute('data-paint-hex') ?? 'stock';
        this.scene.setPaint(hex);
        this.saveManager.setPaintForCar(car.id, hex);
      });
    });

    this.panelBodyEl.querySelectorAll('[data-glow-hex]').forEach((btn) => {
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

  private renderDealershipTab(
    previewCar: CarDefinition,
    isOwned: boolean,
    isEquipped: boolean,
    cash: number
  ): void {
    const filters: Array<{ id: TierFilter; label: string }> = [
      { id: 'all', label: 'ALL' },
      { id: 1, label: 'T1' },
      { id: 2, label: 'T2' },
      { id: 3, label: 'T3' },
      { id: 4, label: 'T4' },
    ];

    const filteredCars =
      this.tierFilter === 'all'
        ? CAR_CATALOG
        : CAR_CATALOG.filter((c) => c.tier === this.tierFilter);

    const canAfford = cash >= previewCar.price;

    let actionHtml = '';
    if (isEquipped) {
      actionHtml = `
        <button type="button" disabled class="w-full py-2.5 rounded-xl bg-emerald-500/20 border border-emerald-400/60 text-emerald-300 text-xs font-black tracking-[0.18em] uppercase cursor-default">
          EQUIPPED
        </button>
      `;
    } else if (isOwned) {
      actionHtml = `
        <button id="dealer-action-btn" type="button" class="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-black tracking-[0.18em] uppercase active:scale-95 transition">
          SELECT
        </button>
      `;
    } else {
      actionHtml = `
        <button
          id="dealer-action-btn"
          type="button"
          ${canAfford ? '' : 'disabled'}
          class="w-full py-2.5 rounded-xl text-xs font-black tracking-[0.14em] uppercase transition tabular-nums ${
            canAfford
              ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 active:scale-95'
              : 'bg-slate-800/90 border border-white/10 text-slate-500 cursor-not-allowed'
          }"
        >
          BUY — ${formatCash(previewCar.price)}
        </button>
      `;
    }

    this.panelBodyEl.innerHTML = `
      <div class="px-3 pt-3 pb-2 border-b border-white/10 space-y-2">
        <div class="flex items-center justify-between">
          <h3 class="text-xs font-black tracking-[0.2em] text-white uppercase">Dealership (${CAR_CATALOG.length})</h3>
          <span class="text-[10px] text-slate-400 tabular-nums">${this.saveManager.getSave().ownedCarIds.length}/${CAR_CATALOG.length} Owned</span>
        </div>
        <div class="grid grid-cols-5 gap-1">
          ${filters
            .map((f) => {
              const active = this.tierFilter === f.id;
              return `
                <button
                  type="button"
                  data-tier-filter="${f.id}"
                  class="py-1 rounded-lg text-[10px] font-black tracking-wider uppercase border transition ${
                    active
                      ? 'bg-amber-500/25 border-amber-400 text-amber-300'
                      : 'bg-slate-900/60 border-white/10 text-slate-400 hover:text-white'
                  }"
                >
                  ${f.label}
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="garage-scroll flex-1 overflow-y-auto p-2.5 space-y-1.5">
        ${filteredCars
          .map((car) => {
            const owned = this.saveManager.isCarOwned(car.id);
            const equipped = this.saveManager.getSelectedCarId() === car.id;
            const selected = car.id === previewCar.id;
            return `
              <button
                type="button"
                data-preview-car="${car.id}"
                class="w-full rounded-xl px-2.5 py-2 border text-left flex items-center justify-between gap-2 transition ${
                  selected
                    ? 'bg-sky-500/20 border-sky-400'
                    : 'bg-slate-900/55 border-white/10 hover:border-white/25'
                }"
              >
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <span class="px-1.5 py-0.5 rounded bg-slate-800 text-[8px] font-black text-amber-300 uppercase">T${car.tier}</span>
                    <span class="text-xs font-bold text-white truncate">${car.name}</span>
                  </div>
                  <div class="text-[9px] text-slate-400 tabular-nums mt-0.5">${Math.round(car.specs.maxSpeed)} KM/H</div>
                </div>
                <div class="shrink-0 text-right">
                  ${
                    equipped
                      ? `<span class="text-[9px] font-black tracking-wider text-emerald-300 uppercase">EQUIPPED</span>`
                      : owned
                        ? `<span class="text-[9px] font-bold tracking-wider text-sky-300 uppercase">OWNED</span>`
                        : `<span class="text-[11px] font-black text-amber-300 tabular-nums">${formatCash(car.price)}</span>`
                  }
                </div>
              </button>
            `;
          })
          .join('')}
      </div>

      <div class="p-3 border-t border-white/10 bg-slate-950/45">
        ${actionHtml}
      </div>
    `;

    this.panelBodyEl.querySelectorAll('[data-tier-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = btn.getAttribute('data-tier-filter');
        this.tierFilter = raw === 'all' ? 'all' : (Number(raw) as CarTier);
        this.render();
      });
    });

    this.panelBodyEl.querySelectorAll('[data-preview-car]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-preview-car');
        if (!id || id === this.previewCarId) return;
        this.previewCarId = id;
        this.syncTurntable();
        this.render();
      });
    });

    const actionBtn = this.panelBodyEl.querySelector('#dealer-action-btn') as HTMLButtonElement | null;
    if (actionBtn) {
      actionBtn.addEventListener('click', () => {
        if (isOwned) {
          this.saveManager.selectCar(previewCar.id);
        } else {
          const res = this.saveManager.purchaseCar(previewCar.id);
          if (res.ok) {
            this.sound.playPurchaseChime();
            this.haptics.impactLight();
          }
        }
        this.syncTurntable();
      });
    }
  }

  private renderCircuitsTab(cash: number): void {
    const selectedId = this.saveManager.getSelectedTrackId();

    this.panelBodyEl.innerHTML = `
      <div class="px-3.5 pt-3 pb-2 border-b border-white/10 space-y-2">
        <div class="flex items-center justify-between">
          <h3 class="text-xs font-black tracking-[0.2em] text-white uppercase">World Circuits</h3>
        </div>
        <div class="grid grid-cols-2 gap-1.5">
          ${(['race', 'time_trial'] as RaceMode[])
            .map((m) => {
              const active = this.raceMode === m;
              return `
                <button
                  type="button"
                  data-circuit-mode="${m}"
                  class="py-1.5 rounded-lg border text-[10px] font-black uppercase tracking-wider transition ${
                    active
                      ? 'bg-sky-500/25 border-sky-400 text-white'
                      : 'bg-slate-900/60 border-white/10 text-slate-400 hover:text-white'
                  }"
                >
                  ${m === 'race' ? '3-Lap Race (AI)' : 'Time Trial (Ghost)'}
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="garage-scroll flex-1 overflow-y-auto p-3 space-y-2">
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
            <div class="rounded-xl border p-3 transition ${
              selected
                ? 'bg-sky-500/18 border-sky-400'
                : 'bg-slate-900/60 border-white/10'
            }">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <span class="text-sm font-black italic uppercase text-white">${track.name}</span>
                    <span class="px-1.5 py-0.5 rounded border text-[8px] font-black tracking-wider ${diffColor}">${track.difficulty}</span>
                  </div>
                  <div class="text-[10px] text-slate-300 mt-0.5">${track.styleTag}</div>
                  <div class="flex items-center gap-3 text-[9px] text-slate-400 tabular-nums mt-1">
                    <span>PAYOUT <strong class="text-emerald-300">${track.payoutMultiplier.toFixed(2)}x</strong></span>
                    <span>BEST <strong class="text-sky-300">${bestLap !== null ? formatLapTime(bestLap) : '--:--.---'}</strong></span>
                  </div>
                </div>

                ${
                  selected
                    ? `<span class="shrink-0 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/60 text-[9px] font-black tracking-widest text-emerald-300 uppercase">Selected</span>`
                    : unlocked
                      ? `<button
                          type="button"
                          data-select-track="${track.id}"
                          class="shrink-0 px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-[10px] font-black uppercase tracking-wider active:scale-95 transition"
                        >
                          Select
                        </button>`
                      : `<button
                          type="button"
                          data-unlock-track="${track.id}"
                          ${canAfford ? '' : 'disabled'}
                          class="shrink-0 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider tabular-nums transition ${
                            canAfford
                              ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 active:scale-95'
                              : 'bg-slate-800/80 border border-white/10 text-slate-500 cursor-not-allowed'
                          }"
                        >
                          Unlock ${formatCash(track.unlockCost)}
                        </button>`
                }
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;

    this.panelBodyEl.querySelectorAll('[data-circuit-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.raceMode = btn.getAttribute('data-circuit-mode') as RaceMode;
        this.render();
      });
    });

    this.panelBodyEl.querySelectorAll('[data-select-track]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-select-track') as TrackId;
        this.saveManager.selectTrack(id);
      });
    });

    this.panelBodyEl.querySelectorAll('[data-unlock-track]').forEach((btn) => {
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

  private renderLockedPrompt(message: string): string {
    return `
      <div class="flex-1 flex flex-col items-center justify-center text-center p-6 gap-3">
        <div class="w-12 h-12 rounded-2xl bg-slate-800/80 border border-white/15 flex items-center justify-center text-slate-400">
          <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="11" width="18" height="10" rx="2"/>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
          </svg>
        </div>
        <p class="text-xs text-slate-300 max-w-[220px]">${message}</p>
        <button
          id="garage-go-dealer-btn"
          type="button"
          class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black uppercase tracking-wider active:scale-95 transition"
        >
          Open Dealership
        </button>
      </div>
    `;
  }

  private bindLockedPromptButton(): void {
    const btn = this.panelBodyEl.querySelector('#garage-go-dealer-btn') as HTMLButtonElement | null;
    btn?.addEventListener('click', () => {
      this.activeTab = 'dealership';
      this.render();
    });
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
