/**
 * External store for high-frequency Race HUD snapshots (~12.5 Hz).
 * Keeps App.tsx from re-rendering on every telemetry tick.
 */
import { useSyncExternalStore } from 'react';
import type { HudSnapshot } from './types';

let currentHudSnapshot: HudSnapshot | null = null;
const listeners = new Set<() => void>();

export function getHudSnapshot(): HudSnapshot | null {
  return currentHudSnapshot;
}

export function setHudSnapshot(next: HudSnapshot | null): void {
  if (next === currentHudSnapshot) return;
  currentHudSnapshot = next;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeHudSnapshot(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useHudSnapshot(): HudSnapshot | null {
  return useSyncExternalStore(subscribeHudSnapshot, getHudSnapshot, getHudSnapshot);
}
