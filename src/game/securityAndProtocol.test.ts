import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_LIVERY_DECALS,
  sanitizeLiveryConfig,
  validateGhostTrace,
} from '../shared/protocol';
import { getHudSnapshot, setHudSnapshot, subscribeHudSnapshot } from './hudStore';
import { getWeeklyOnlineEvent, getCurrentWeekKey } from './records';
import { assignAiRosterGrid, AI_DRIVER_ROSTER } from './aiRacecraft';
import { exportSaveBundle, importSaveBundle } from './storage';
import { getLocale, setLocale, t } from './i18n';
import type { HudSnapshot } from './types';

test('sanitizeLiveryConfig accepts empty/valid livery and rejects oversized or excess-decal payloads', () => {
  assert.equal(sanitizeLiveryConfig(undefined).ok, true);
  assert.equal(sanitizeLiveryConfig({}).ok, true);

  const valid = sanitizeLiveryConfig({
    primaryColor: '#ef4444',
    secondaryColor: '#ffffff',
    rimFinish: 'gloss-black',
    driverNumber: '44',
    decals: [{ id: 'd1', shape: 'stripe', x: 0.5, y: 0.5, scale: 0.2, rotation: 0, color: '#000', mirror: true }],
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.livery.primaryColor, '#ef4444');
  assert.equal(valid.livery.decals?.length, 1);

  const tooManyDecals = sanitizeLiveryConfig({
    decals: Array.from({ length: MAX_LIVERY_DECALS + 5 }, (_, i) => ({
      id: `d-${i}`,
      shape: 'star',
      x: 0.5,
      y: 0.5,
      scale: 0.1,
      rotation: 0,
      color: '#fff',
      mirror: false,
    })),
  });
  assert.equal(tooManyDecals.ok, false);
  assert.equal(tooManyDecals.error, 'INVALID_LIVERY');

  const badTexture = sanitizeLiveryConfig({
    customTexture: 'https://evil.example/tracker.png',
  });
  assert.equal(badTexture.ok, false);

  const oversized = sanitizeLiveryConfig({
    windshieldBanner: 'A'.repeat(30_000),
  });
  assert.equal(oversized.ok, false);
});

test('validateGhostTrace accepts realistic lap trace and rejects teleporting or incomplete traces', () => {
  const lapTime = 90;
  const goodSamples = Array.from({ length: 10 }, (_, i) => {
    const frac = i / 9;
    return {
      time: frac * lapTime,
      trackT: frac,
      x: frac * 4500,
      y: 0,
      z: 0,
      heading: 0,
      pitch: 0,
      roll: 0,
    };
  });
  const okRes = validateGhostTrace(goodSamples, lapTime, 4500);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.samples?.length, 10);

  // Teleporting speed (>160 m/s)
  const teleportSamples = goodSamples.map((s, i) => (i === 5 ? { ...s, x: s.x + 50_000 } : s));
  assert.equal(validateGhostTrace(teleportSamples, lapTime, 4500).ok, false);

  // Incomplete lap (trackT only 0..0.4)
  const shortLap = goodSamples.map((s) => ({ ...s, trackT: s.trackT * 0.4 }));
  assert.equal(validateGhostTrace(shortLap, lapTime, 4500).ok, false);
});

test('hudStore notifies subscribers without requiring App root state', () => {
  let calls = 0;
  const unsub = subscribeHudSnapshot(() => {
    calls++;
  });
  const fakeHud = { lap: 2, currentLapTime: 12.5 } as unknown as HudSnapshot;
  setHudSnapshot(fakeHud);
  assert.equal(getHudSnapshot()?.lap, 2);
  assert.equal(calls, 1);
  setHudSnapshot(null);
  assert.equal(getHudSnapshot(), null);
  assert.equal(calls, 2);
  unsub();
});

test('Weekly Online Event is deterministic per ISO week and rival overrides scale AI pace', () => {
  const wk = getCurrentWeekKey(new Date('2026-12-01T12:00:00Z'));
  const ev1 = getWeeklyOnlineEvent(wk);
  const ev2 = getWeeklyOnlineEvent(wk);
  assert.equal(ev1.eventId, `weekly-${wk}`);
  assert.equal(ev1.trackId, ev2.trackId);
  assert.equal(ev1.carId, ev2.carId);

  const driver = AI_DRIVER_ROSTER[0];
  const grid = assignAiRosterGrid(AI_DRIVER_ROSTER.length, 'Pro', 1.0, {
    [driver.id]: { skillOffset: 0.08, aggressionOffset: 0.2 },
  });
  const matched = grid.find((g) => g.profile.id === driver.id);
  assert.ok(matched);
  assert.ok(matched.profile.skill >= driver.skill);
  assert.ok(matched.profile.aggression >= driver.aggression);
});

test('storage export/import and i18n locale switching work cleanly in headless mode', () => {
  const bundle = exportSaveBundle();
  assert.equal(bundle.schemaVersion, 1);
  assert.equal(importSaveBundle('not-json').ok, false);

  const prev = getLocale();
  setLocale('es');
  assert.equal(t('pause.resume'), 'Reanudar Carrera');
  setLocale('ca');
  assert.equal(t('pause.resume'), 'Reprendre la Cursa');
  setLocale(prev);
});
