import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

const HEAVY_THROTTLE_MS = 250;

export class HapticsManager {
  private enabled = true;
  private lastHeavyMs = 0;

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public impactLight(): void {
    this.trigger(ImpactStyle.Light);
  }

  public impactMedium(): void {
    this.trigger(ImpactStyle.Medium);
  }

  public impactHeavy(): void {
    const now = performance.now();
    if (now - this.lastHeavyMs < HEAVY_THROTTLE_MS) return;
    this.lastHeavyMs = now;
    this.trigger(ImpactStyle.Heavy);
  }

  private trigger(style: ImpactStyle): void {
    if (!this.enabled) return;
    if (!Capacitor.isNativePlatform()) return;
    void Haptics.impact({ style }).catch(() => {
      // Silently ignore unavailable haptics hardware
    });
  }
}
