import test from 'node:test';
import assert from 'node:assert/strict';
import { getCarById } from './cars';
import {
  computeAIControl,
  createCarSimState,
  stepCarPhysics,
} from './physics';
import { compileTrack, preloadTrackGeometry } from './tracks';

test('Golden-lap deterministic physics regression across Monza, Spa, and Laguna Seca', async () => {
  const car = getCarById('ferrari-499p');
  const tracks = ['monza', 'spa-francorchamps', 'laguna-seca'] as const;
  const dt = 1 / 60;
  const steps = 600; // 10 seconds deterministic rollout per track

  for (const trackId of tracks) {
    const spec = await preloadTrackGeometry(trackId);
    const compiled = compileTrack(spec, 480);
    const state = createCarSimState({
      id: 'golden-1',
      name: 'Golden Driver',
      carId: car.id,
      livery: car.defaultLivery,
      gridSlot: 0,
      isPlayer: false,
      compound: 'soft',
      compiledTrack: compiled,
    });
    const cars = [state];
    const startDist = state.totalDistance;

    for (let i = 0; i < steps; i++) {
      const ctrl = computeAIControl(state, compiled, cars, dt, 0);
      stepCarPhysics(state, ctrl, compiled, dt, {
        trackWetness: 0,
        totalLaps: 5,
        isQualifying: false,
        allCars: cars,
      });
    }

    const covered = (state.totalDistance - startDist) * compiled.totalLength;
    assert.ok(Number.isFinite(state.x) && Number.isFinite(state.z), `${trackId}: finite coords`);
    assert.ok(Number.isFinite(state.speed) && state.speed > 10, `${trackId}: car moving (${state.speed.toFixed(1)} m/s)`);
    assert.ok(covered >= 150, `${trackId}: covered >=150m in 10s (got ${covered.toFixed(1)}m)`);
  }
});
