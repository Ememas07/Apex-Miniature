import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline';
import type { CarSimState, ControlInput } from '../src/game/physics';
import type { CompiledTrack } from '../src/game/tracks';

// Ensure no imported module logs (e.g. console.info('[AI Policy]', ...)) pollute JSON-RPC stdout
const redirectToStderr = (...args: unknown[]) => {
  console.error(...args);
};
console.log = redirectToStderr;
console.info = redirectToStderr;
console.debug = redirectToStderr;

import type { PolicyObsConfig, PolicyWeights } from '../src/game/aiNeuralPolicy';

const { computeAIControl, createCarSimState, resolveCarCollisions, resolveWallContact, stepCarPhysics } = await import('../src/game/physics');
const {
  buildObservationVector,
  buildPhysicsAwareObservationVector,
  decodePolicyWeightsBinary,
  evaluateNeuralPolicy,
  validatePolicyWeights,
} = await import('../src/game/aiNeuralPolicy');
const { DEFAULT_CAR_SETUP, normalizeCarSetup } = await import('../src/game/carSetup');
const { compileTrack, sampleTrackAtT, TRACKS } = await import('../src/game/tracks');
const { CARS, getAllSelectableCars } = await import('../src/game/cars');

type MlpWeights = PolicyWeights;

export interface RewardWeights {
  forwardProgress: number;
  closeProximity: number;
  minSpeedThreshold: number;
  minSpeedPenalty: number;
  floorSpeedThreshold: number;
  floorSpeedPenalty: number;
  offTrackBase: number;
  offTrackSlope: number;
  steerJerk: number;
  throttleBrakeOverlap: number;
  carCrash: number;
  wallCrash: number;
  decelThreshold: number;
  decelPenalty: number;
  stallStopSpeed: number;
  ttcPenalty?: number;
  wallScrapeBase?: number;
  wallScrapeDamageScale?: number;
  wallScrapeCap?: number;
  maxWallScrapes?: number;
  lapCompletionBonus?: number;
  cornerSurvivalBonus?: number;
  cleanOvertakeBonus?: number;
  ghostOverlapPenalty?: number;
  bumpDraftBonus?: number;
  launchAccelBonus?: number;
  alternateLineOvertakeBonus?: number;
  brakeLockupPenalty?: number;
  tireOverheatPenalty?: number;
  gravelPenalty?: number;
  timeStepPenalty?: number;
  speedRatioBonus?: number;
  straightFullThrottleBonus?: number;
  straightBrakePenalty?: number;
  lapPaceBonus?: number;
  overtakeSetupBonus?: number;
}

export interface TrafficMix {
  soloRatio: number;
  scriptedRatio: number;
  selfplayRatio: number;
}

export interface EnvOptions {
  brakingZoneSpawnRatio: number;
  tightPackRatio: number;
  technicalTrackBoost: number;
  trackWeights: Record<string, number>;
  spawnGhostSeconds: number;
  enableCarPhysicsCollisions: boolean;
  startScenarioRatio: number;
  rollingStartRatio: number;
  maxEpisodeSteps: number;
  multiLineTrafficRatio: number;
  obsDim: 43 | 59;
  advancedPhysicsRandomization: boolean;
  wetEpisodeRatio: number;
  pedalMode: 'independent' | 'signed';
  fullLapMode: boolean;
}

const DEFAULT_REWARD_WEIGHTS: RewardWeights = {
  forwardProgress: 0.45,
  closeProximity: 0.06,
  minSpeedThreshold: 15.0,
  minSpeedPenalty: 0.08,
  floorSpeedThreshold: 25.0 / 3.6,
  floorSpeedPenalty: 0.0,
  offTrackBase: 1.2,
  offTrackSlope: 0.35,
  steerJerk: 0.06,
  throttleBrakeOverlap: 0.15,
  carCrash: 4.5,
  wallCrash: 5.0,
  decelThreshold: 0.45,
  decelPenalty: 0.0,
  stallStopSpeed: 2.0,
  ttcPenalty: 0.0,
  wallScrapeBase: 0.15,
  wallScrapeDamageScale: 0.4,
  wallScrapeCap: 2.0,
  maxWallScrapes: 6,
  lapCompletionBonus: 0.0,
  cornerSurvivalBonus: 0.0,
  cleanOvertakeBonus: 0.0,
  ghostOverlapPenalty: 0.0,
  bumpDraftBonus: 0.0,
  launchAccelBonus: 0.0,
  alternateLineOvertakeBonus: 0.0,
  brakeLockupPenalty: 0.0,
  tireOverheatPenalty: 0.0,
  gravelPenalty: 0.0,
  timeStepPenalty: 0.0,
  speedRatioBonus: 0.0,
  straightFullThrottleBonus: 0.0,
  straightBrakePenalty: 0.0,
  lapPaceBonus: 0.0,
  overtakeSetupBonus: 0.0,
};

const DEFAULT_TRAFFIC_MIX: TrafficMix = {
  soloRatio: 0.3,
  scriptedRatio: 0.3,
  selfplayRatio: 0.4,
};

const DEFAULT_ENV_OPTIONS: EnvOptions = {
  brakingZoneSpawnRatio: 0.0,
  tightPackRatio: 0.35,
  technicalTrackBoost: 0.0,
  trackWeights: {},
  spawnGhostSeconds: 0.0,
  enableCarPhysicsCollisions: false,
  startScenarioRatio: 0.0,
  rollingStartRatio: 0.45,
  maxEpisodeSteps: 0,
  multiLineTrafficRatio: 0.0,
  obsDim: 43,
  advancedPhysicsRandomization: false,
  wetEpisodeRatio: 0.0,
  pedalMode: 'independent',
  fullLapMode: false,
};

interface TrafficBot {
  car: CarSimState;
  mode: 'scripted' | 'neural';
  policy: MlpWeights | null;
  targetLaneRatio: number; // -0.55..0.55 of half-width
  paceScale: number; // 0.65..0.92 speed multiplier (scripted) or subtle throttle scale (neural)
  prevSignedDist: number;
}

interface EnvSlot {
  car: CarSimState;
  carId: string;
  carClass: string;
  traffic: TrafficBot[];
  allCars: CarSimState[];
  track: CompiledTrack;
  prevTrackT: number;
  prevAeroDamage: number;
  prevSteer: number;
  prevSpeed: number;
  stepsInEpisode: number;
  distanceTraveledMeters: number;
  lapsCompleted: number;
  consecutiveWallSteps: number;
  wallScrapes: number;
  prevLat: number;
  consecutiveOffTrackSteps: number;
  consecutiveStallSteps: number;
  spawnGhostDuration: number;
  episodeWetness: number;
  episodeTrackRubber: number;
  episodeTrackTempC: number;
  episodeDamageLevel: 'off' | 'visual-only' | 'light' | 'realistic';
}

const DEFAULT_CARS: string[] = CARS.map((c: any) => c.id);

const WEIGHTS_PATH = path.resolve(process.cwd(), 'public/models/policies/aiPolicyWeights_v1.bin');
const POOL_DIR = path.resolve(process.cwd(), 'audit/selfplay_pool');

let rewardWeights: RewardWeights = { ...DEFAULT_REWARD_WEIGHTS };
let trafficMix: TrafficMix = { ...DEFAULT_TRAFFIC_MIX };
let envOptions: EnvOptions = { ...DEFAULT_ENV_OPTIONS, trackWeights: {} };
let activeObsConfig: PolicyObsConfig | undefined = undefined;
let activeWeightsPath = WEIGHTS_PATH;
let activePoolDir = POOL_DIR;

let policyPool: MlpWeights[] = [];
let resetCounter = 0;

function parsePolicyWeights(raw: any): MlpWeights | null {
  if (!raw || typeof raw !== 'object') return null;
  const validated = validatePolicyWeights(raw);
  if (validated) return validated;
  const version = typeof raw.version === 'number' ? raw.version : undefined;
  // Fallback for 1-indexed keys
  if (raw.w1 && raw.b1 && raw.w2 && raw.b2 && raw.w3 && raw.b3) {
    return validatePolicyWeights({
      version,
      obsDim: raw.obsDim ?? 43,
      actDim: raw.actDim ?? 3,
      w0: raw.w1,
      b0: raw.b1,
      w1: raw.w2,
      b1: raw.b2,
      w2: raw.w3,
      b2: raw.b3,
    });
  }
  if (Array.isArray(raw.layers) && raw.layers.length >= 3) {
    const [l1, l2, l3] = raw.layers;
    return validatePolicyWeights({
      version,
      obsDim: raw.obsDim ?? 43,
      actDim: raw.actDim ?? 3,
      w0: l1.w ?? l1.weights,
      b0: l1.b ?? l1.biases,
      w1: l2.w ?? l2.weights,
      b1: l2.b ?? l2.biases,
      w2: l3.w ?? l3.weights,
      b2: l3.b ?? l3.biases,
    });
  }
  return null;
}

function loadPolicyFile(filePath: string): MlpWeights | null {
  if (!fs.existsSync(filePath)) return null;
  if (filePath.endsWith('.bin')) {
    const buf = fs.readFileSync(filePath);
    return decodePolicyWeightsBinary(buf);
  }
  return parsePolicyWeights(JSON.parse(fs.readFileSync(filePath, 'utf8')));
}

function refreshPolicyPool(): void {
  const loaded: MlpWeights[] = [];

  // 1. Always try to load the latest active weights (.bin or .json)
  try {
    const parsed = loadPolicyFile(activeWeightsPath);
    if (parsed) loaded.push(parsed);
  } catch {
    // Ignore transient read errors if trainPPO.py is mid-write
  }

  // 2. Also load up to 6 recent historical snapshots from the active selfplay pool directory
  try {
    if (fs.existsSync(activePoolDir)) {
      const files = fs
        .readdirSync(activePoolDir)
        .filter((f) => f.endsWith('.json') || f.endsWith('.bin'))
        .sort()
        .slice(-6);
      for (const file of files) {
        try {
          const parsed = loadPolicyFile(path.join(activePoolDir, file));
          if (parsed) loaded.push(parsed);
        } catch {
          // Skip unreadable snapshot
        }
      }
    }
  } catch {
    // Ignore if pool directory doesn't exist
  }

  if (loaded.length > 0) {
    policyPool = loaded;
  }
}

function applyConfigPatch(msg: Record<string, any>, resetDefaults: boolean): void {
  if (resetDefaults) {
    rewardWeights = { ...DEFAULT_REWARD_WEIGHTS };
    trafficMix = { ...DEFAULT_TRAFFIC_MIX };
    envOptions = { ...DEFAULT_ENV_OPTIONS, trackWeights: {} };
    activeObsConfig = undefined;
    activeWeightsPath = WEIGHTS_PATH;
    activePoolDir = POOL_DIR;
  }

  if (msg.rewardWeights && typeof msg.rewardWeights === 'object') {
    for (const key of Object.keys(DEFAULT_REWARD_WEIGHTS) as (keyof RewardWeights)[]) {
      const val = msg.rewardWeights[key];
      if (typeof val === 'number' && Number.isFinite(val)) {
        rewardWeights[key] = val;
      }
    }
  }

  if (msg.trafficMix && typeof msg.trafficMix === 'object') {
    const nextSolo =
      typeof msg.trafficMix.soloRatio === 'number' && Number.isFinite(msg.trafficMix.soloRatio)
        ? Math.max(0, Math.min(1, msg.trafficMix.soloRatio))
        : trafficMix.soloRatio;
    const nextScripted =
      typeof msg.trafficMix.scriptedRatio === 'number' && Number.isFinite(msg.trafficMix.scriptedRatio)
        ? Math.max(0, Math.min(1, msg.trafficMix.scriptedRatio))
        : trafficMix.scriptedRatio;
    const nextSelfplay =
      typeof msg.trafficMix.selfplayRatio === 'number' && Number.isFinite(msg.trafficMix.selfplayRatio)
        ? Math.max(0, Math.min(1, msg.trafficMix.selfplayRatio))
        : trafficMix.selfplayRatio;
    trafficMix = {
      soloRatio: nextSolo,
      scriptedRatio: nextScripted,
      selfplayRatio: nextSelfplay,
    };
  }

  if (msg.obsConfig && typeof msg.obsConfig === 'object') {
    activeObsConfig = {
      lookaheadMeters: Array.isArray(msg.obsConfig.lookaheadMeters)
        ? msg.obsConfig.lookaheadMeters
        : undefined,
      curvatureMode:
        msg.obsConfig.curvatureMode === 'window_tanh' ? 'window_tanh' : 'clamp40',
      curvatureScale:
        typeof msg.obsConfig.curvatureScale === 'number' &&
        Number.isFinite(msg.obsConfig.curvatureScale)
          ? msg.obsConfig.curvatureScale
          : 14.0,
    };
  }

  if (msg.envOptions && typeof msg.envOptions === 'object') {
    const eo = msg.envOptions;
    if (typeof eo.brakingZoneSpawnRatio === 'number' && Number.isFinite(eo.brakingZoneSpawnRatio)) {
      envOptions.brakingZoneSpawnRatio = Math.max(0, Math.min(0.9, eo.brakingZoneSpawnRatio));
    }
    if (typeof eo.tightPackRatio === 'number' && Number.isFinite(eo.tightPackRatio)) {
      envOptions.tightPackRatio = Math.max(0, Math.min(1, eo.tightPackRatio));
    }
    if (typeof eo.technicalTrackBoost === 'number' && Number.isFinite(eo.technicalTrackBoost)) {
      envOptions.technicalTrackBoost = Math.max(0, Math.min(8, eo.technicalTrackBoost));
    }
    if (eo.trackWeights && typeof eo.trackWeights === 'object') {
      const cleaned: Record<string, number> = {};
      for (const [k, v] of Object.entries(eo.trackWeights)) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
          cleaned[k] = Math.max(0.25, Math.min(8.0, v));
        }
      }
      envOptions.trackWeights = cleaned;
    }
    if (typeof eo.spawnGhostSeconds === 'number' && Number.isFinite(eo.spawnGhostSeconds)) {
      envOptions.spawnGhostSeconds = Math.max(0, Math.min(6.0, eo.spawnGhostSeconds));
    }
    if (typeof eo.enableCarPhysicsCollisions === 'boolean') {
      envOptions.enableCarPhysicsCollisions = eo.enableCarPhysicsCollisions;
    }
    if (typeof eo.startScenarioRatio === 'number' && Number.isFinite(eo.startScenarioRatio)) {
      envOptions.startScenarioRatio = Math.max(0, Math.min(1.0, eo.startScenarioRatio));
    }
    if (eo.obsDim === 59 || eo.obsDim === 43) {
      envOptions.obsDim = eo.obsDim;
    }
    if (typeof eo.advancedPhysicsRandomization === 'boolean') {
      envOptions.advancedPhysicsRandomization = eo.advancedPhysicsRandomization;
    }
    if (typeof eo.wetEpisodeRatio === 'number' && Number.isFinite(eo.wetEpisodeRatio)) {
      envOptions.wetEpisodeRatio = Math.max(0, Math.min(1.0, eo.wetEpisodeRatio));
    }
    if (typeof eo.rollingStartRatio === 'number' && Number.isFinite(eo.rollingStartRatio)) {
      envOptions.rollingStartRatio = Math.max(0, Math.min(1.0, eo.rollingStartRatio));
    }
    if (typeof eo.maxEpisodeSteps === 'number' && Number.isFinite(eo.maxEpisodeSteps)) {
      envOptions.maxEpisodeSteps = Math.max(0, Math.round(eo.maxEpisodeSteps));
    }
    if (typeof eo.multiLineTrafficRatio === 'number' && Number.isFinite(eo.multiLineTrafficRatio)) {
      envOptions.multiLineTrafficRatio = Math.max(0, Math.min(1.0, eo.multiLineTrafficRatio));
    }
    if (eo.pedalMode === 'signed' || eo.pedalMode === 'independent') {
      envOptions.pedalMode = eo.pedalMode;
    }
    if (typeof eo.fullLapMode === 'boolean') {
      envOptions.fullLapMode = eo.fullLapMode;
    }
  }

  if (typeof msg.weightsPath === 'string' && msg.weightsPath.trim()) {
    activeWeightsPath = path.resolve(process.cwd(), msg.weightsPath.trim());
  }
  if (typeof msg.poolDir === 'string' && msg.poolDir.trim()) {
    activePoolDir = path.resolve(process.cwd(), msg.poolDir.trim());
  }
}

function runNeuralPolicy(obs: number[], policy: MlpWeights): ControlInput {
  const out = evaluateNeuralPolicy(obs, policy);
  if (!out) {
    return { steer: 0, throttle: 0.5, brake: 0, specialPressed: false };
  }
  return {
    steer: out.steer,
    throttle: out.throttle,
    brake: out.brake,
    specialPressed: false,
  };
}

function getCarClass(carId: string): string {
  const spec = CARS.find((c: any) => c.id === carId);
  if (spec?.classId) return spec.classId;
  if (carId.startsWith('f1-')) return 'F1';
  if (carId.includes('963') || carId.includes('hypercar') || carId.includes('499p') || carId.includes('valkyrie')) return 'Hypercar';
  if (carId.includes('oreca') || carId.includes('ligier') || carId.includes('lmp2')) return 'LMP2';
  if (carId.includes('gt4')) return 'GT4';
  if (carId.includes('gt3')) return 'GT3';
  return 'Other';
}

const TIGHT_STREET_TRACK_IDS = new Set([
  'monaco',
  'long-beach',
  'detroit-street',
  'baku',
  'singapore',
  'jeddah',
  'las-vegas',
  'madring',
  'macau',
]);

const TECHNICAL_HARD_TRACK_IDS = new Set([
  'monaco',
  'long-beach',
  'detroit-street',
  'baku',
  'singapore',
  'las-vegas',
  'macau',
  'shanghai',
  'montreal',
  'spa-francorchamps',
  'laguna-seca',
  'suzuka',
  'monza',
  'madring',
  'le-mans',
  'yas-marina',
  'zandvoort',
  'vir',
  'sepang',
  'miami',
  'hungaroring',
]);

const compiledTracks = new Map<string, CompiledTrack>();

function getCompiledTrack(trackId?: string): CompiledTrack {
  if (trackId && compiledTracks.has(trackId)) return compiledTracks.get(trackId)!;
  let spec: (typeof TRACKS)[number];
  if (trackId) {
    spec = TRACKS.find((t: any) => t.id === trackId) ?? TRACKS[0];
  } else {
    const hasAdaptive = Object.keys(envOptions.trackWeights).length > 0;
    const techBoost = envOptions.technicalTrackBoost;
    if (hasAdaptive || techBoost > 0) {
      let totalW = 0;
      const weights = TRACKS.map((t) => {
        let w = TIGHT_STREET_TRACK_IDS.has(t.id) ? 2.5 : 1.0;
        if (techBoost > 0 && TECHNICAL_HARD_TRACK_IDS.has(t.id)) {
          w = Math.max(w, techBoost);
        }
        if (hasAdaptive && envOptions.trackWeights[t.id] !== undefined) {
          w *= envOptions.trackWeights[t.id];
        }
        totalW += w;
        return w;
      });
      let r = Math.random() * totalW;
      let chosen = TRACKS[0];
      for (let i = 0; i < TRACKS.length; i++) {
        r -= weights[i];
        if (r <= 0) {
          chosen = TRACKS[i];
          break;
        }
      }
      spec = chosen;
    } else {
      // Legacy 3x sampling weight for narrow/street circuits
      const weighted: (typeof TRACKS)[number][] = [];
      for (const t of TRACKS) {
        const weight = TIGHT_STREET_TRACK_IDS.has(t.id) ? 3 : 1;
        for (let w = 0; w < weight; w++) {
          weighted.push(t);
        }
      }
      spec = weighted[Math.floor(Math.random() * weighted.length)];
    }
  }
  if (!compiledTracks.has(spec.id)) {
    compiledTracks.set(spec.id, compileTrack(spec, 720));
  }
  return compiledTracks.get(spec.id)!;
}

function getSharpCornerStartT(track: CompiledTrack, randomCorner = false): number {
  const candidates: number[] = [];
  let inCorner = false;
  for (let i = 0; i < track.samples.length; i++) {
    const sp = track.samples[i];
    if (Math.abs(sp.curvature) > (randomCorner ? 0.022 : 0.015)) {
      if (!inCorner) {
        candidates.push(sp.s);
        inCorner = true;
      }
      if (!randomCorner) break;
    } else {
      inCorner = false;
    }
  }
  if (candidates.length > 0) {
    const cornerS = randomCorner
      ? candidates[Math.floor(Math.random() * candidates.length)]
      : candidates[0];
    const distBefore = randomCorner
      ? 180 + Math.random() * 140 // 180..320m for high-speed braking zone practice
      : 180 + Math.random() * 80; // legacy 180..260m
    let startDist = cornerS - distBefore;
    while (startDist < 0) startDist += track.totalLength;
    return (startDist % track.totalLength) / track.totalLength;
  }
  return 0.96; // fallback to standing-start grid
}

function spawnCarAt(
  track: CompiledTrack,
  carId: string,
  id: string,
  startT: number,
  latRatio: number,
  initSpeed: number,
): CarSimState {
  const car = createCarSimState({
    id,
    name: id,
    isPlayer: false,
    carId,
    livery: { primary: '#ff0000', secondary: '#ffffff', accent: '#000000', number: 1 } as any,
    gridSlot: 0,
    compiledTrack: track,
    compound: 'soft',
    transmissionMode: 'auto',
    bopEnabled: true,
  });

  const wrappedT = ((startT % 1) + 1) % 1;
  const sp = sampleTrackAtT(track, wrappedT);
  const halfW = (sp.width ?? track.spec.trackWidth) * 0.5;
  const lat = latRatio * halfW;
  car.trackT = wrappedT;
  car.lateralOffset = lat;
  car.aiTargetOffset = lat;
  car.x = sp.x + sp.nx * lat;
  car.z = sp.z + sp.nz * lat;
  car.heading = Math.atan2(sp.tx, sp.tz);
  car.speed = initSpeed;
  car.vx = Math.sin(car.heading) * initSpeed;
  car.vz = Math.cos(car.heading) * initSpeed;

  return car;
}

function computeTrafficControl(bot: TrafficBot, track: CompiledTrack, allCars: CarSimState[]): ControlInput {
  if (bot.mode === 'neural' && bot.policy) {
    const obs =
      bot.policy.obsDim === 59
        ? buildPhysicsAwareObservationVector(
            bot.car,
            track,
            allCars,
            bot.car.steerAngle,
            1.0,
            bot.car.bopMultipliers,
            bot.policy.obsConfig,
          )
        : buildObservationVector(
            bot.car,
            track,
            allCars,
            bot.car.steerAngle,
            1.0,
            bot.car.bopMultipliers,
            bot.policy.obsConfig,
          );
    const ctrl = runNeuralPolicy(obs, bot.policy);
    // Slight pace variation (0.94..1.00) so self-play cars create natural overtakes instead of static trains
    ctrl.throttle *= bot.paceScale;
    return ctrl;
  }

  // Realistic kinematic AI traffic controller: brakes accurately for hairpins/chicanes while respecting side-by-side door space
  bot.car.aiPaceMultiplier = Math.max(0.68, Math.min(1.0, bot.paceScale));
  const aiCtrl = computeAIControl(bot.car, track, allCars, 1 / 30, bot.car.localWetness ?? 0);
  return {
    steer: aiCtrl.steer,
    throttle: aiCtrl.throttle,
    brake: aiCtrl.brake,
    specialPressed: false,
  };
}

function getCarTopSpeedMs(carId: string): number {
  const spec = CARS.find((c: any) => c.id === carId);
  if (!spec) return 76;
  const attrs = spec.attributes;
  const cls = String(spec.classId || '');
  if (cls === 'F1_2026') return 91.5 + (attrs.topSpeed - 90) * 0.32;
  if (cls === 'F1_2021') return 92.8 + (attrs.topSpeed - 90) * 0.32;
  if (cls === 'F1_2005') return 92.5 + (attrs.topSpeed - 92) * 0.32;
  if (cls === 'HYPERCAR_GTP') return 88.2 + (attrs.topSpeed - 86) * 0.22;
  if (cls === 'LMP2') return 83.8 + (attrs.topSpeed - 78) * 0.38;
  if (cls === 'GT3') return 75.8 + (attrs.topSpeed - 74) * 0.42;
  if (cls === 'GT4') return 69.5 + (attrs.topSpeed - 67) * 0.38;
  if (cls === 'FORMULA_E') return 80.5 + (attrs.topSpeed - 77) * 0.48;
  if (cls === 'TRACK_COUPE') return 66.5 + (attrs.topSpeed - 64) * 0.92;
  if (cls === 'SUPERCAR') return 88.5 + (attrs.topSpeed - 83) * 1.55;
  return attrs?.topSpeed ?? 76;
}

const HIGH_SPEED_CLASSES = new Set(['F1_2026', 'F1_2021', 'F1_2005', 'HYPERCAR_GTP', 'SUPERCAR']);

function pickClassBalancedCar(cPool: string[]): string {
  const byClass = new Map<string, string[]>();
  for (let i = 0; i < cPool.length; i++) {
    const id = cPool[i];
    const cls = getCarClass(id);
    let arr = byClass.get(cls);
    if (!arr) {
      arr = [];
      byClass.set(cls, arr);
    }
    arr.push(id);
  }
  const entries = Array.from(byClass.entries());
  if (entries.length <= 1) {
    return cPool[Math.floor(Math.random() * cPool.length)];
  }
  let totalW = 0;
  const weights = entries.map(([cls]) => {
    const w = HIGH_SPEED_CLASSES.has(cls) ? 1.35 : 1.0;
    totalW += w;
    return w;
  });
  let r = Math.random() * totalW;
  for (let i = 0; i < entries.length; i++) {
    r -= weights[i];
    if (r <= 0) {
      const group = entries[i][1];
      return group[Math.floor(Math.random() * group.length)];
    }
  }
  const fallbackGroup = entries[entries.length - 1][1];
  return fallbackGroup[Math.floor(Math.random() * fallbackGroup.length)];
}

function resetSlot(trackIds?: string[], carIds?: string[], randomStart = true): EnvSlot {
  resetCounter++;
  if (resetCounter % 500 === 0 || (policyPool.length === 0 && trafficMix.selfplayRatio > 0 && resetCounter % 50 === 0)) {
    refreshPolicyPool();
  }

  const tId = trackIds && trackIds.length > 0 ? trackIds[Math.floor(Math.random() * trackIds.length)] : undefined;
  const cPool = carIds && carIds.length > 0 ? carIds : DEFAULT_CARS;
  const cId = randomStart ? pickClassBalancedCar(cPool) : cPool[Math.floor(Math.random() * cPool.length)];
  const track = getCompiledTrack(tId);

  // Determine scenario: dedicated 2x2 grid start (standing or rolling), multi-line pack, tight pack, or standard
  const isStartScenario =
    randomStart && envOptions.startScenarioRatio > 0 && Math.random() < envOptions.startScenarioRatio;
  const roll = Math.random();
  const isTraffic = randomStart && !isStartScenario && roll >= trafficMix.soloRatio;
  const isMultiLinePack =
    isTraffic && envOptions.multiLineTrafficRatio > 0 && Math.random() < envOptions.multiLineTrafficRatio;
  const isTightPack = isTraffic && !isMultiLinePack && Math.random() < envOptions.tightPackRatio;

  let startT: number;
  let latRatio: number;
  let initSpeed: number;
  let isRollingGridStart = false;
  let gridEgoSlot = 0;
  let gridTotalCars = 0;

  if (!randomStart) {
    startT = 0;
    latRatio = 0;
    initSpeed = 0;
  } else if (isStartScenario) {
    // Authentic staggered 2x2 starting grid (standing start from 0 m/s OR rolling start formation)
    isRollingGridStart = Math.random() < envOptions.rollingStartRatio;
    gridTotalCars = 8 + Math.floor(Math.random() * 5); // 8..12 cars on grid
    gridEgoSlot = Math.floor(Math.random() * gridTotalCars);
    const trackLen = Math.max(200, track.totalLength);
    const row = Math.floor(gridEgoSlot / 2);
    const col = gridEgoSlot % 2;
    const rowSpacing = isRollingGridStart ? 10.5 : 7.5;
    const colStagger = isRollingGridStart ? 2.2 : 3.75;
    const baseOffset = isRollingGridStart ? Math.min(130, Math.max(45, trackLen * 0.13)) : 12.0;
    const distBehind = Math.min(baseOffset + row * rowSpacing + col * colStagger, trackLen * 0.44);
    startT = (((1.0 - distBehind / trackLen) % 1) + 1) % 1;
    const halfW = track.spec.trackWidth * 0.5;
    const gridLat = Math.min(2.8, Math.max(1.8, halfW * 0.38)) / Math.max(1, halfW);
    latRatio = (col === 0 ? -1 : 1) * gridLat;
    if (isRollingGridStart) {
      const carTopMs = getCarTopSpeedMs(cId);
      initSpeed = Math.max(20, Math.min(34, carTopMs * (0.30 + Math.random() * 0.12)));
    } else {
      initSpeed = 0;
    }
  } else if (isMultiLinePack) {
    // Multi-line racecraft scenario: varied straightaway draft trains & 2-wide corner battles across ALL corners
    const spawnOnStraight = Math.random() < 0.5;
    startT = spawnOnStraight ? Math.random() : getSharpCornerStartT(track, true);
    latRatio = (Math.random() - 0.5) * 1.10;
    const carTopMs = getCarTopSpeedMs(cId);
    initSpeed = spawnOnStraight
      ? Math.max(36, Math.min(carTopMs * 0.88, carTopMs * (0.55 + Math.random() * 0.30)))
      : Math.max(20, Math.min(44, 22 + Math.random() * 20));
  } else if (isTightPack) {
    // Tight Pack / Chicane & Hairpin Funnel scenario (~180-320m before any sharp corner around the circuit)
    startT = getSharpCornerStartT(track, true);
    latRatio = (Math.random() - 0.5) * 0.6;
    initSpeed = 18 + Math.random() * 14; // 18..32 m/s matched initial speed
  } else if (envOptions.brakingZoneSpawnRatio > 0 && Math.random() < envOptions.brakingZoneSpawnRatio) {
    // High-speed braking-zone approach spawn: 180..320m before a random sharp corner at class-realistic speed
    startT = getSharpCornerStartT(track, true);
    latRatio = (Math.random() - 0.5) * 0.65;
    const carTopMs = getCarTopSpeedMs(cId);
    initSpeed = Math.max(25, Math.min(carTopMs * 0.92, carTopMs * (0.60 + Math.random() * 0.30)));
  } else if (envOptions.fullLapMode) {
    // Full-Lap Pace Training Mode: clean flying-lap starts on straight/low-curvature sections
    // so the policy learns full-lap rhythm, flat-out commitment, braking markers & exit speed
    // rather than reactive braking-zone snippets.
    const carTopMs = getCarTopSpeedMs(cId);
    const useStartFinish = Math.random() < 0.35;
    if (useStartFinish) {
      startT = 0.015 + Math.random() * 0.025;
      latRatio = (Math.random() - 0.5) * 0.25;
      initSpeed = Math.max(28, Math.min(carTopMs * 0.72, carTopMs * (0.50 + Math.random() * 0.22)));
    } else {
      // Pick a low-curvature point around the lap so every sector gets full-lap flying coverage
      let bestT = Math.random();
      for (let tries = 0; tries < 8; tries++) {
        const candT = Math.random();
        const s0 = sampleTrackAtT(track, candT);
        const s1 = sampleTrackAtT(track, candT + 45 / Math.max(200, track.totalLength));
        if (Math.abs(s0.curvature ?? 0) < 0.008 && Math.abs(s1.curvature ?? 0) < 0.012) {
          bestT = candT;
          break;
        }
      }
      startT = bestT;
      latRatio = (Math.random() - 0.5) * 0.35;
      initSpeed = Math.max(30, Math.min(carTopMs * 0.75, carTopMs * (0.52 + Math.random() * 0.22)));
    }
  } else {
    // Standing start vs rolling random track position
    const standingProb = envOptions.brakingZoneSpawnRatio > 0 ? 0.15 : 0.25;
    const isStandingStart = Math.random() < standingProb;
    if (isStandingStart) {
      const gridOffset = -Math.random() * 0.02; // -0.02..0.0
      startT = gridOffset < 0 ? 1.0 + gridOffset : gridOffset;
      latRatio = (Math.random() - 0.5) * 0.7; // -0.35..0.35
      initSpeed = 0;
    } else {
      startT = Math.random();
      latRatio = (Math.random() - 0.5) * 0.8;
      initSpeed = 16 + Math.random() * 18;
    }
  }

  const car = spawnCarAt(track, cId, 'rl_agent', startT, latRatio, initSpeed);
  const traffic: TrafficBot[] = [];

  if (isStartScenario) {
    // Populate all other 2x2 grid slots authentically (standing at 0 m/s or rolling at matched formation speed)
    const trackLen = Math.max(200, track.totalLength);
    const halfW = track.spec.trackWidth * 0.5;
    const gridLat = Math.min(2.8, Math.max(1.8, halfW * 0.38)) / Math.max(1, halfW);
    const rowSpacing = isRollingGridStart ? 10.5 : 7.5;
    const colStagger = isRollingGridStart ? 2.2 : 3.75;
    const baseOffset = isRollingGridStart ? Math.min(130, Math.max(45, trackLen * 0.13)) : 12.0;

    for (let slotIdx = 0; slotIdx < gridTotalCars; slotIdx++) {
      if (slotIdx === gridEgoSlot) continue;
      const row = Math.floor(slotIdx / 2);
      const col = slotIdx % 2;
      const distBehind = Math.min(baseOffset + row * rowSpacing + col * colStagger, trackLen * 0.44);
      const botT = (((1.0 - distBehind / trackLen) % 1) + 1) % 1;
      const laneRatio = (col === 0 ? -1 : 1) * gridLat;
      const botCarId = Math.random() < 0.7 ? cId : cPool[Math.floor(Math.random() * cPool.length)];
      const botSpeed = isRollingGridStart ? Math.max(18, initSpeed + (Math.random() - 0.5) * 1.5) : 0;
      const botCar = spawnCarAt(track, botCarId, `grid_bot_${slotIdx}`, botT, laneRatio, botSpeed);
      let dtSigned = botT - startT;
      if (dtSigned > 0.5) dtSigned -= 1;
      if (dtSigned < -0.5) dtSigned += 1;
      const signedDist = dtSigned * trackLen;

      // Mix neural selfplay (once pool is warm) with realistic scripted launchers that accelerate cleanly from 0
      const useNeural = policyPool.length > 0 && Math.random() < 0.45;
      if (useNeural) {
        const policy = policyPool[Math.floor(Math.random() * policyPool.length)];
        const paceScale = 0.90 + Math.random() * 0.10;
        traffic.push({ car: botCar, mode: 'neural', policy, targetLaneRatio: laneRatio, paceScale, prevSignedDist: signedDist });
      } else {
        const paceScale = 0.80 + Math.random() * 0.22;
        traffic.push({ car: botCar, mode: 'scripted', policy: null, targetLaneRatio: laneRatio, paceScale, prevSignedDist: signedDist });
      }
    }
  } else if (isMultiLinePack) {
    // 5-6 rivals holding distinct racing lines with realistic multi-class & same-class closing speeds
    const slowerClasses = ['GT4', 'TRACK_COUPE', 'GT3', 'LMP2'];
    const slowerPool = cPool.filter((id) => slowerClasses.includes(getCarClass(id)));
    const numRivals = 5 + (Math.random() < 0.5 ? 1 : 0);
    const laneChoices = [-0.60, -0.30, 0.0, 0.30, 0.60];
    const offsets = [-14, 14, 28, 46, 68, 94];
    for (let k = 0; k < numRivals; k++) {
      const longOffset = offsets[k] + (Math.random() - 0.5) * 6;
      const tOffset = longOffset / Math.max(200, track.totalLength);
      // Put one rival directly ahead on slot 1 to practice drafting & proactive lane-change passing
      const laneRatio =
        k === 1
          ? Math.max(-0.58, Math.min(0.58, latRatio + (Math.random() - 0.5) * 0.12))
          : laneChoices[(k + Math.floor(Math.random() * laneChoices.length)) % laneChoices.length];
      const isSlowerClass = k >= 1 && k % 2 === 1 && slowerPool.length > 0;
      const botCarId = isSlowerClass
        ? slowerPool[Math.floor(Math.random() * slowerPool.length)]
        : (k <= 2 ? cId : cPool[Math.floor(Math.random() * cPool.length)]);
      const paceScale = isSlowerClass ? 0.72 + Math.random() * 0.16 : 0.80 + Math.random() * 0.16;
      const botSpeed = Math.max(16, initSpeed * (k === 0 ? 0.96 : Math.min(0.95, paceScale + 0.04)));
      let botT = (startT + tOffset) % 1;
      if (botT < 0) botT += 1;
      const botCar = spawnCarAt(track, botCarId, `multiline_bot_${k}`, botT, laneRatio, botSpeed);
      const useNeural = !isSlowerClass && policyPool.length > 0 && Math.random() < 0.40;
      if (useNeural) {
        const policy = policyPool[Math.floor(Math.random() * policyPool.length)];
        traffic.push({ car: botCar, mode: 'neural', policy, targetLaneRatio: laneRatio, paceScale: 0.90 + Math.random() * 0.10, prevSignedDist: longOffset });
      } else {
        traffic.push({ car: botCar, mode: 'scripted', policy: null, targetLaneRatio: laneRatio, paceScale, prevSignedDist: longOffset });
      }
    }
  } else if (isTightPack) {
    // Spawn 4-5 rivals tightly staggered ahead/beside (+8m to +45m longitudinal, across both left and right lanes)
    const numRivals = 4 + (Math.random() < 0.5 ? 1 : 0);
    for (let k = 0; k < numRivals; k++) {
      const longOffset = 8 + (k / (numRivals - 1)) * 37 + (Math.random() - 0.5) * 4;
      const tOffset = longOffset / Math.max(200, track.totalLength);
      const laneRatio = (k % 2 === 0 ? 1 : -1) * (0.18 + Math.random() * 0.35);
      const botCarId = cPool[Math.floor(Math.random() * cPool.length)];
      const botSpeed = Math.max(16, Math.min(34, initSpeed + (Math.random() - 0.5) * 3.0));
      let botT = (startT + tOffset) % 1;
      if (botT < 0) botT += 1;
      const botCar = spawnCarAt(track, botCarId, `pack_bot_${k}`, botT, laneRatio, botSpeed);
      const useNeural = policyPool.length > 0 && Math.random() < 0.5;
      if (useNeural) {
        const policy = policyPool[Math.floor(Math.random() * policyPool.length)];
        const paceScale = 0.92 + Math.random() * 0.08;
        traffic.push({ car: botCar, mode: 'neural', policy, targetLaneRatio: laneRatio, paceScale, prevSignedDist: longOffset });
      } else {
        const paceScale = 0.75 + Math.random() * 0.20;
        traffic.push({ car: botCar, mode: 'scripted', policy: null, targetLaneRatio: laneRatio, paceScale, prevSignedDist: longOffset });
      }
    }
  } else if (isTraffic) {
    const scriptedCutoff = trafficMix.soloRatio + trafficMix.scriptedRatio;
    if (roll < scriptedCutoff) {
      // Realistic 5-6 car staggered multi-class & same-class overtaking pack (matches eval & live races)
      const slowerClasses = ['GT4', 'TRACK_COUPE', 'GT3', 'LMP2'];
      const slowerPool = cPool.filter((id) => slowerClasses.includes(getCarClass(id)));
      const numTraffic = 5 + (Math.random() < 0.5 ? 1 : 0);
      for (let k = 0; k < numTraffic; k++) {
        const offsetMeters = 22 + k * 24 + Math.random() * 10;
        const tOffset = offsetMeters / Math.max(200, track.totalLength);
        const isMultiClassBot = k % 2 === 0 && slowerPool.length > 0;
        const botCarId = isMultiClassBot
          ? slowerPool[Math.floor(Math.random() * slowerPool.length)]
          : (Math.random() < 0.65 ? cId : cPool[Math.floor(Math.random() * cPool.length)]);
        const laneRatio = (k % 2 === 0 ? 1 : -1) * (0.20 + Math.random() * 0.30);
        const paceScale = isMultiClassBot ? 0.68 + Math.random() * 0.16 : 0.78 + Math.random() * 0.14;
        const botInitSpeed = Math.max(16, Math.min(initSpeed * 0.94, getCarTopSpeedMs(botCarId) * 0.55 * paceScale));
        let botT = (startT + tOffset) % 1;
        if (botT < 0) botT += 1;
        const botCar = spawnCarAt(track, botCarId, `traffic_${k}`, botT, laneRatio, botInitSpeed);
        traffic.push({ car: botCar, mode: 'scripted', policy: null, targetLaneRatio: laneRatio, paceScale, prevSignedDist: offsetMeters });
      }
    } else if (policyPool.length > 0) {
      // Neural self-play: 3 same-class rivals (1 slightly behind, 2 ahead)
      const offsets = [-18 - Math.random() * 10, 16 + Math.random() * 12, 42 + Math.random() * 18];
      for (let k = 0; k < offsets.length; k++) {
        const tOffset = offsets[k] / Math.max(200, track.totalLength);
        const laneRatio = (k % 2 === 0 ? 1 : -1) * (0.18 + Math.random() * 0.32);
        const policy = policyPool[Math.floor(Math.random() * policyPool.length)];
        const paceScale = 0.94 + Math.random() * 0.06;
        let botT = (startT + tOffset) % 1;
        if (botT < 0) botT += 1;
        const botCar = spawnCarAt(track, cId, `selfplay_${k}`, botT, laneRatio, initSpeed);
        traffic.push({ car: botCar, mode: 'neural', policy, targetLaneRatio: laneRatio, paceScale, prevSignedDist: offsets[k] });
      }
    }
  }

  const allCars = [car, ...traffic.map((t) => t.car)];

  // Opt-in spawn ghosting: start scenarios & tight packs get full ghost window to prevent launch gridlock;
  // spaced traffic mixes ghosted and immediately-solid starts so policy never assumes permanent ghosting.
  let spawnGhostDuration = 0;
  if (traffic.length > 0 && envOptions.spawnGhostSeconds > 0) {
    if (isStartScenario || isTightPack) {
      spawnGhostDuration = envOptions.spawnGhostSeconds;
    } else if (Math.random() < 0.5) {
      spawnGhostDuration = envOptions.spawnGhostSeconds * 0.5;
    }
    if (spawnGhostDuration > 0) {
      for (const c of allCars) {
        c.spawnGhostTimer = spawnGhostDuration;
      }
    }
  }

  return {
    car,
    carId: cId,
    carClass: getCarClass(cId),
    traffic,
    allCars,
    track,
    prevTrackT: car.trackT,
    prevAeroDamage: car.aeroDamage,
    prevSteer: 0,
    prevSpeed: car.speed,
    stepsInEpisode: 0,
    distanceTraveledMeters: 0,
    lapsCompleted: 0,
    consecutiveWallSteps: 0,
    wallScrapes: 0,
    prevLat: car.lateralOffset,
    consecutiveOffTrackSteps: 0,
    consecutiveStallSteps: 0,
    spawnGhostDuration,
    ...(() => {
      let episodeWetness = 0;
      let episodeTrackRubber = 0.35;
      let episodeTrackTempC = 32;
      let episodeDamageLevel: 'off' | 'visual-only' | 'light' | 'realistic' = 'light';
      if (envOptions.advancedPhysicsRandomization) {
        const isWet = Math.random() < envOptions.wetEpisodeRatio;
        const useStandardDryParity = !isWet && Math.random() < 0.55;
        if (useStandardDryParity) {
          // Standard dry race-start parity (default setup, 72C cold fresh soft tires, 0.35 rubber, light damage)
          episodeWetness = 0;
          episodeTrackRubber = 0.35;
          episodeTrackTempC = 32;
          episodeDamageLevel = 'light';
          car.absLevel = 'low';
          car.damageLevel = 'light';
        } else {
          episodeWetness = isWet ? 0.25 + Math.random() * 0.72 : 0;
          episodeTrackRubber = isWet ? 0.1 + Math.random() * 0.25 : 0.2 + Math.random() * 0.75;
          episodeTrackTempC = isWet ? 16 + Math.random() * 10 : 22 + Math.random() * 24;
          episodeDamageLevel = Math.random() < 0.45 ? 'realistic' : 'light';
          if (isWet && Math.random() < 0.7) {
            car.compound = 'wet';
          }
          // Subtle realistic car setup randomization so policy generalizes across garage setups
          car.setup = normalizeCarSetup({
            ...DEFAULT_CAR_SETUP,
            frontWing: 40 + Math.random() * 35,
            rearWing: 40 + Math.random() * 35,
            brakeBalance: 53 + Math.random() * 7,
            suspensionStiffness: 40 + Math.random() * 35,
            arbBalance: 40 + Math.random() * 30,
            diffLock: 35 + Math.random() * 35,
          });
          car.absLevel = Math.random() < 0.25 ? 'off' : 'low';
          car.damageLevel = episodeDamageLevel;
          const startTemp = isWet ? 62 + Math.random() * 14 : 70 + Math.random() * 24;
          const startWear = 72 + Math.random() * 28;
          car.tireTemp = startTemp;
          car.tireWear = startWear;
          if (car.tires) {
            for (const k of ['fl', 'fr', 'rl', 'rr'] as const) {
              car.tires[k].temp = startTemp + (Math.random() - 0.5) * 3;
              car.tires[k].wear = startWear;
            }
          }
        }
      }
      return {
        episodeWetness,
        episodeTrackRubber,
        episodeTrackTempC,
        episodeDamageLevel,
      };
    })(),
  };
}

function getObs(slot: EnvSlot): number[] {
  if (envOptions.obsDim === 59) {
    return buildPhysicsAwareObservationVector(
      slot.car,
      slot.track,
      slot.allCars,
      slot.car.steerAngle,
      1.0,
      slot.car.bopMultipliers,
      activeObsConfig,
    );
  }
  return buildObservationVector(
    slot.car,
    slot.track,
    slot.allCars,
    slot.car.steerAngle,
    1.0,
    slot.car.bopMultipliers,
    activeObsConfig,
  );
}

let slots: EnvSlot[] = [];
let cfgTracks: string[] | undefined;
let cfgCars: string[] | undefined;

const USE_BINARY_IPC = process.argv.includes('--binary-ipc');

function writeBinaryFrame(msgType: number, payload: Buffer): void {
  const hdr = Buffer.allocUnsafe(8);
  hdr.writeUInt32LE(msgType, 0);
  hdr.writeUInt32LE(payload.length, 4);
  process.stdout.write(hdr);
  if (payload.length > 0) {
    process.stdout.write(payload);
  }
}

function sendJsonResponse(obj: unknown): void {
  const str = JSON.stringify(obj);
  if (USE_BINARY_IPC) {
    writeBinaryFrame(1, Buffer.from(str, 'utf8'));
  } else {
    process.stdout.write(str + '\n');
  }
}

function handleMessage(msg: any): void {
  if (msg.cmd === 'catalog') {
    const tracks = TRACKS.map((t: any) => ({ id: t.id, name: t.name }));
    const baseCars = CARS.map((c: any) => ({ id: c.id, name: c.name, classId: c.classId }));
    const selectableCars = getAllSelectableCars().map((c: any) => ({ id: c.id, name: c.name, classId: c.classId }));
    sendJsonResponse({ tracks, baseCars, selectableCars });
    return;
  }

  if (msg.cmd === 'eval_batch') {
    const pairs: Array<{ trackId: string; carId: string }> = msg.pairs ?? [];
    let policy: MlpWeights | null = null;
    if (msg.weights && typeof msg.weights === 'object') {
      policy = parsePolicyWeights(msg.weights);
    } else if (typeof msg.weightsPath === 'string' && msg.weightsPath.trim()) {
      const pPath = path.resolve(process.cwd(), msg.weightsPath.trim());
      if (fs.existsSync(pPath)) {
        try {
          policy = loadPolicyFile(pPath);
        } catch (e: any) {
          console.error(`[eval_batch] Failed to parse weights from ${pPath}:`, e.message);
        }
      }
    }
    if (!policy && policyPool.length > 0) {
      policy = policyPool[0];
    }
    if (!policy) {
      refreshPolicyPool();
      policy = policyPool[0] ?? null;
    }

    const POLICY_DT = 1 / 30;
    const SUBSTEPS = 4;
    const SUB_DT = POLICY_DT / SUBSTEPS;
    const defaultMaxSteps: number = msg.maxSteps ?? 6000;

    const results: Array<{
      trackId: string;
      carId: string;
      carClass: string;
      completed: boolean;
      bestLapTime: number | null;
      avgSpeedKmh: number;
      maxSpeedKmh: number;
      offTrackPct: number;
      fullThrottlePct: number;
      pedalOverlapPct: number;
      straightBrakePct: number;
      wallCrash: number;
      stalls?: number;
      steps: number;
    }> = [];

    for (const pair of pairs) {
      const track = getCompiledTrack(pair.trackId);
      const cId = pair.carId;
      // Spawn at startT = 0.02 with rolling speed 18 m/s, latRatio = 0
      const car = spawnCarAt(track, cId, 'eval_agent', 0.02, 0, 18.0);
      const carClass = getCarClass(cId);

      // Dynamic maxSteps scaled by track length, preserving >=10000 on tracks >10km
      const dynamicCap = Math.ceil((track.totalLength / 22.0) * 30 * 1.5);
      const maxSteps = Math.max(
        defaultMaxSteps,
        dynamicCap,
        track.totalLength > 10000 ? 10000 : 0
      );

      let totalSpeedMps = 0;
      let maxSpeedMps = 0;
      let offTrackSteps = 0;
      let fullThrottleSteps = 0;
      let pedalOverlapSteps = 0;
      let straightSteps = 0;
      let straightBrakeSteps = 0;
      let wallCrashCount = 0;
      let prevDmg = car.aeroDamage;
      let distanceTraveledMeters = 0;
      let lapsCompleted = 0;
      let completedLap = false;
      let completedLapTime: number | null = null;
      let crashed = false;
      let stalled = false;
      let consecutiveStallSteps = 0;
      let consecutiveWallSteps = 0;
      let wallScrapeCount = 0;
      let step = 0;

      for (; step < maxSteps; step++) {
        totalSpeedMps += car.speed;
        const absLat = Math.abs(car.lateralOffset);
        const sp = sampleTrackAtT(track, car.trackT);
        const halfW = (sp.width ?? track.spec.trackWidth) * 0.5;
        const KERB_EDGE = halfW + 1.8;

        if (absLat > KERB_EDGE) {
          offTrackSteps++;
        }

        const deltaAero = Math.max(0, car.aeroDamage - prevDmg);
        const wallContact = absLat > halfW + 2.8 || deltaAero > 0.02;

        if (wallContact) {
          consecutiveWallSteps++;
          if (consecutiveWallSteps === 1) {
            wallScrapeCount++;
          }
        } else {
          consecutiveWallSteps = 0;
        }

        // Terminal crash condition during evaluation:
        // 1. Violent wall impact: damage delta > 2.5
        // 2. Sustained barrier grinding: >= 18 steps (~0.6s at 30Hz) without deflecting
        // 3. Blown through barriers far into deep terrain: absLat > halfW + 7.0m
        // 4. Repeated wall pinballing: >= 5 distinct scrape events
        const terminalWallCrash =
          deltaAero > 2.5 ||
          consecutiveWallSteps >= 18 ||
          absLat > halfW + 7.0 ||
          wallScrapeCount >= 5;

        if (terminalWallCrash) {
          wallCrashCount++;
          crashed = true;
          break;
        }

        // Stall detection: require 90 consecutive steps (3.0s at 30 Hz) after initial launch
        if (step > 300 && car.speed < 1.0) {
          consecutiveStallSteps++;
          if (consecutiveStallSteps >= 90) {
            stalled = true;
            crashed = true;
            break;
          }
        } else {
          consecutiveStallSteps = 0;
        }

        // Step physics with neural policy (respecting policy.obsConfig for full train/eval parity)
        let ctrl: ControlInput;
        if (policy) {
          const obs =
            policy.obsDim === 59
              ? buildPhysicsAwareObservationVector(
                  car,
                  track,
                  [car],
                  car.steerAngle,
                  1.0,
                  car.bopMultipliers,
                  policy.obsConfig,
                )
              : buildObservationVector(
                  car,
                  track,
                  [car],
                  car.steerAngle,
                  1.0,
                  car.bopMultipliers,
                  policy.obsConfig,
                );
          ctrl = runNeuralPolicy(obs, policy);
        } else {
          ctrl = { steer: 0, throttle: 0.5, brake: 0, specialPressed: false };
        }

        if (car.speed > maxSpeedMps) maxSpeedMps = car.speed;
        if (ctrl.throttle >= 0.99) fullThrottleSteps++;
        if (ctrl.throttle > 0.02 && ctrl.brake > 0.02) pedalOverlapSteps++;
        const evalHorizon = Math.max(95, Math.min(240, (car.speed * car.speed) / 46.0 + 36.0));
        const tLenEval = Math.max(100, track.totalLength);
        const ahead1 = sampleTrackAtT(track, car.trackT + 45 / tLenEval);
        const aheadMid = sampleTrackAtT(track, car.trackT + (evalHorizon * 0.55) / tLenEval);
        const ahead2 = sampleTrackAtT(track, car.trackT + evalHorizon / tLenEval);
        if (
          car.speed > 32 &&
          Math.abs(sp.curvature ?? 0) < 0.006 &&
          Math.abs(ahead1.curvature ?? 0) < 0.008 &&
          Math.abs(aheadMid.curvature ?? 0) < 0.009 &&
          Math.abs(ahead2.curvature ?? 0) < 0.010
        ) {
          straightSteps++;
          if (ctrl.brake > 0.02) straightBrakeSteps++;
        }

        const stepPrevT = car.trackT;
        prevDmg = car.aeroDamage;

        for (let s = 0; s < SUBSTEPS; s++) {
          stepCarPhysics(car, ctrl, track, SUB_DT, {
            trackWetness: 0,
            totalLaps: 99,
            isQualifying: false,
            allCars: [car],
            bopEnabled: true,
          });
          const bSp = sampleTrackAtT(track, car.trackT);
          const bWall = (bSp.width ?? track.spec.trackWidth) * 0.5 + 3.0;
          if (Math.abs(car.lateralOffset) > bWall) {
            const bSide: 1 | -1 = car.lateralOffset > 0 ? 1 : -1;
            resolveWallContact(car, bSp, bSide * bWall, bSide, SUB_DT);
          }
        }

        let deltaT = car.trackT - stepPrevT;
        if (deltaT < -0.5) deltaT += 1.0;
        if (deltaT > 0.5) deltaT -= 1.0;
        const forwardMeters = deltaT * track.totalLength;
        if (forwardMeters > 0) {
          distanceTraveledMeters += forwardMeters;
        }

        // Record a completed clean lap as soon as distanceTraveledMeters >= 0.90 * track.totalLength
        // on any start/finish crossing (stepPrevT > 0.85 && car.trackT < 0.15)
        if (stepPrevT > 0.85 && car.trackT < 0.15) {
          lapsCompleted++;
          if (distanceTraveledMeters >= 0.90 * track.totalLength) {
            completedLap = true;
            completedLapTime = car.lastLapTime ?? (step * POLICY_DT);
            break;
          }
        }
      }

      const totalSteps = Math.max(1, step);
      // Clean lap: finished full distance, no terminal crash, no stall, no hard wall crashes, max 2 minor scrapes, offTrack <= 12%
      const isClean = completedLap && !crashed && !stalled && wallCrashCount === 0 && wallScrapeCount <= 2 && (offTrackSteps / totalSteps) <= 0.12;
      results.push({
        trackId: pair.trackId,
        carId: cId,
        carClass,
        completed: isClean,
        bestLapTime: completedLapTime != null ? Number(completedLapTime.toFixed(2)) : null,
        avgSpeedKmh: Number(((totalSpeedMps / totalSteps) * 3.6).toFixed(1)),
        maxSpeedKmh: Number((maxSpeedMps * 3.6).toFixed(1)),
        offTrackPct: Number(((offTrackSteps / totalSteps) * 100).toFixed(1)),
        fullThrottlePct: Number(((fullThrottleSteps / totalSteps) * 100).toFixed(1)),
        pedalOverlapPct: Number(((pedalOverlapSteps / totalSteps) * 100).toFixed(1)),
        straightBrakePct: Number(((straightBrakeSteps / Math.max(1, straightSteps)) * 100).toFixed(1)),
        wallCrash: wallCrashCount > 0 ? wallCrashCount : (wallScrapeCount > 2 ? 1 : 0),
        stalls: stalled ? 1 : 0,
        steps: totalSteps,
      });
    }

    sendJsonResponse({ results });
    return;
  }

  if (msg.cmd === 'eval_traffic_batch') {
    const pairs: Array<{ trackId: string; carId: string }> = msg.pairs ?? [];
    let policy: MlpWeights | null = null;
    if (msg.weights && typeof msg.weights === 'object') {
      policy = parsePolicyWeights(msg.weights);
    } else if (typeof msg.weightsPath === 'string' && msg.weightsPath.trim()) {
      const pPath = path.resolve(process.cwd(), msg.weightsPath.trim());
      if (fs.existsSync(pPath)) {
        try {
          policy = loadPolicyFile(pPath);
        } catch (e: any) {
          console.error(`[eval_traffic_batch] Failed to parse weights from ${pPath}:`, e.message);
        }
      }
    }

    const POLICY_DT = 1 / 30;
    const SUBSTEPS = 4;
    const SUB_DT = POLICY_DT / SUBSTEPS;
    const scenarioSteps: number = msg.maxSteps ?? 900; // 30s deterministic multi-car pack scenario
    const slowerClasses = ['GT4', 'TRACK_COUPE', 'GT3', 'LMP2'];
    const slowerCarPool = CARS.filter((c: any) => slowerClasses.includes(c.classId)).map((c: any) => c.id);

    const hashSeed = (s: string): number => {
      let h = 2166136261 >>> 0;
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
      }
      return h >>> 0;
    };
    const makeRng = (seed0: number) => {
      let a = seed0 >>> 0;
      return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    };

    const results: Array<{
      trackId: string;
      carId: string;
      carClass: string;
      survived: boolean;
      cleanOvertakes: number;
      carCrashes: number;
      wallCrashes: number;
      avgSpeedKmh: number;
      fullThrottlePct: number;
      pedalOverlapPct: number;
      offTrackPct: number;
      steps: number;
    }> = [];

    for (const pair of pairs) {
      const rng = makeRng(hashSeed(`${pair.trackId}::${pair.carId}`));
      const track = getCompiledTrack(pair.trackId);
      const cId = pair.carId;
      const carClass = getCarClass(cId);
      const topMs = getCarTopSpeedMs(cId);
      const trackLen = Math.max(200, track.totalLength);
      // Pick the cleanest straightaway on the circuit deterministically so 6-car traffic packs
      // start with authentic racing sightlines rather than parked inside a Turn-1 hairpin
      let bestStartT = 0.03;
      let bestPeakCurv = Infinity;
      for (let probe = 0; probe < 80; probe++) {
        const candT = probe / 80;
        let peakK = 0;
        for (let d = 0; d <= 160; d += 20) {
          const k = Math.abs(sampleTrackAtT(track, (candT + d / trackLen) % 1).curvature ?? 0);
          if (k > peakK) peakK = k;
        }
        if (peakK < bestPeakCurv) {
          bestPeakCurv = peakK;
          bestStartT = candT;
        }
      }
      const initSpeed = Math.max(24, Math.min(44, topMs * 0.52));
      const startT = bestStartT;
      const car = spawnCarAt(track, cId, 'traffic_eval_ego', startT, -0.24, initSpeed);
      car.spawnGhostTimer = 1.0;

      const botOffsets = [28, 48, 70, 94, 120, 148];
      const botLanes = [0.28, -0.24, 0.30, -0.26, 0.26, -0.28];
      const bots: TrafficBot[] = [];
      for (let k = 0; k < botOffsets.length; k++) {
        const longOff = botOffsets[k] + (rng() - 0.5) * 3.0;
        const laneR = botLanes[k];
        const isMultiClassBot = k % 2 === 0 && slowerCarPool.length > 0;
        const botCarId = isMultiClassBot
          ? slowerCarPool[Math.floor(rng() * slowerCarPool.length)]
          : cId;
        const paceScale = isMultiClassBot ? 0.74 + rng() * 0.10 : 0.82 + rng() * 0.08;
        const botTop = getCarTopSpeedMs(botCarId);
        const botSpd = Math.max(20, Math.min(initSpeed * 0.96, botTop * 0.52 * paceScale));
        const botT = (((startT + longOff / trackLen) % 1) + 1) % 1;
        const botCar = spawnCarAt(track, botCarId, `eval_bot_${k}`, botT, laneR, botSpd);
        botCar.spawnGhostTimer = 1.0;
        bots.push({
          car: botCar,
          mode: 'scripted',
          policy: null,
          targetLaneRatio: laneR,
          paceScale,
          prevSignedDist: longOff,
        });
      }

      const allCars = [car, ...bots.map((b) => b.car)];
      let totalSpeedMps = 0;
      let offTrackSteps = 0;
      let fullThrottleSteps = 0;
      let pedalOverlapSteps = 0;
      let cleanOvertakes = 0;
      let carCrashes = 0;
      let wallCrashes = 0;
      let prevDmg = car.aeroDamage;
      let consecutiveWallSteps = 0;
      let wallScrapeCount = 0;
      let consecutiveStallSteps = 0;
      let step = 0;

      for (; step < scenarioSteps; step++) {
        totalSpeedMps += car.speed;
        const sp = sampleTrackAtT(track, car.trackT);
        const halfW = (sp.width ?? track.spec.trackWidth) * 0.5;
        const absLat = Math.abs(car.lateralOffset);
        const isOff = absLat > halfW + 1.8;
        if (isOff) offTrackSteps++;

        const ctrl: ControlInput = policy
          ? runNeuralPolicy(
              policy.obsDim === 59
                ? buildPhysicsAwareObservationVector(car, track, allCars, car.steerAngle, 1.0, car.bopMultipliers, policy.obsConfig)
                : buildObservationVector(car, track, allCars, car.steerAngle, 1.0, car.bopMultipliers, policy.obsConfig),
              policy,
            )
          : { steer: 0, throttle: 0.5, brake: 0, specialPressed: false };

        if (ctrl.throttle >= 0.99) fullThrottleSteps++;
        if (ctrl.throttle > 0.02 && ctrl.brake > 0.02) pedalOverlapSteps++;

        const botInputs = bots.map((b) => computeTrafficControl(b, track, allCars));
        prevDmg = car.aeroDamage;
        car.lastCollisionImpact = 0;
        car.lastWallImpact = 0;
        for (const b of bots) {
          b.car.lastCollisionImpact = 0;
          b.car.lastWallImpact = 0;
        }

        for (let s = 0; s < SUBSTEPS; s++) {
          for (let b = 0; b < bots.length; b++) {
            stepCarPhysics(bots[b].car, botInputs[b], track, SUB_DT, {
              trackWetness: 0,
              totalLaps: 99,
              isQualifying: false,
              allCars,
              bopEnabled: true,
            });
            const bSp = sampleTrackAtT(track, bots[b].car.trackT);
            const bWall = (bSp.width ?? track.spec.trackWidth) * 0.5 + 3.0;
            if (Math.abs(bots[b].car.lateralOffset) > bWall) {
              const bSide: 1 | -1 = bots[b].car.lateralOffset > 0 ? 1 : -1;
              resolveWallContact(bots[b].car, bSp, bSide * bWall, bSide, SUB_DT);
            }
          }
          stepCarPhysics(car, ctrl, track, SUB_DT, {
            trackWetness: 0,
            totalLaps: 99,
            isQualifying: false,
            allCars,
            bopEnabled: true,
          });
          const curSp = sampleTrackAtT(track, car.trackT);
          const cWall = (curSp.width ?? track.spec.trackWidth) * 0.5 + 3.0;
          if (Math.abs(car.lateralOffset) > cWall) {
            const cSide: 1 | -1 = car.lateralOffset > 0 ? 1 : -1;
            resolveWallContact(car, curSp, cSide * cWall, cSide, SUB_DT);
          }
          resolveCarCollisions(allCars);
        }

        const deltaAero = Math.max(0, car.aeroDamage - prevDmg);
        const curAbsLat = Math.abs(car.lateralOffset);
        const curHalfW = (sampleTrackAtT(track, car.trackT).width ?? track.spec.trackWidth) * 0.5;
        const hadCarImpact = (car.lastCollisionImpact ?? 0) >= 6.5;
        const hadWallImpact = (car.lastWallImpact ?? 0) > 0.5;
        const wallContact =
          curAbsLat > curHalfW + 2.8 ||
          hadWallImpact ||
          (deltaAero > 0.02 && !hadCarImpact && curAbsLat > curHalfW + 1.1);

        if ((car.spawnGhostTimer ?? 0) <= 0 && ((car.lastCollisionImpact ?? 0) >= 10.5 || (deltaAero > 1.8 && !wallContact))) {
          carCrashes++;
          break;
        }

        if (wallContact) {
          consecutiveWallSteps++;
          if (consecutiveWallSteps === 1) wallScrapeCount++;
        } else {
          consecutiveWallSteps = 0;
        }
        if ((wallContact && deltaAero > 2.5) || consecutiveWallSteps >= 18 || curAbsLat > curHalfW + 7.0 || wallScrapeCount >= 5) {
          wallCrashes++;
          break;
        }

        const headingX = Math.sin(car.heading);
        const headingZ = Math.cos(car.heading);
        let boxHit = false;
        for (const b of bots) {
          const other = b.car;
          const dx = other.x - car.x;
          const dz = other.z - car.z;
          const aheadDist = dx * headingX + dz * headingZ;
          const bodyLat = Math.abs(-dx * headingZ + dz * headingX);
          const latSep = Math.min(Math.abs(other.lateralOffset - car.lateralOffset), bodyLat);
          const closing = car.speed - other.speed;
          const isBumpDraft =
            Math.abs(sp.curvature ?? 0) < 0.008 &&
            aheadDist > 1.5 &&
            aheadDist < 5.2 &&
            latSep < 1.4 &&
            closing < 5.5 &&
            other.carSpec.classId === car.carSpec.classId;
          if ((car.spawnGhostTimer ?? 0) <= 0 && !isBumpDraft && Math.abs(aheadDist) < 4.1 && latSep < 1.72 && closing > 3.5) {
            boxHit = true;
            break;
          }

          let dtOther = other.trackT - car.trackT;
          if (dtOther > 0.5) dtOther -= 1;
          if (dtOther < -0.5) dtOther += 1;
          const signedDist = dtOther * trackLen;
          if (
            (car.spawnGhostTimer ?? 0) <= 0 &&
            b.prevSignedDist > 0 &&
            b.prevSignedDist < 35 &&
            signedDist <= -1.5 &&
            signedDist > -20 &&
            !wallContact &&
            !isOff
          ) {
            cleanOvertakes++;
          }
          b.prevSignedDist = signedDist;
        }
        if (boxHit) {
          carCrashes++;
          break;
        }

        if (step > 120 && car.speed < 1.5) {
          consecutiveStallSteps++;
          if (consecutiveStallSteps >= 60) {
            wallCrashes++;
            break;
          }
        } else {
          consecutiveStallSteps = 0;
        }
      }

      const nSteps = Math.max(1, step);
      results.push({
        trackId: pair.trackId,
        carId: cId,
        carClass,
        survived: carCrashes === 0 && wallCrashes === 0 && step >= scenarioSteps,
        cleanOvertakes,
        carCrashes,
        wallCrashes,
        avgSpeedKmh: Number(((totalSpeedMps / nSteps) * 3.6).toFixed(1)),
        fullThrottlePct: Number(((fullThrottleSteps / nSteps) * 100).toFixed(1)),
        pedalOverlapPct: Number(((pedalOverlapSteps / nSteps) * 100).toFixed(1)),
        offTrackPct: Number(((offTrackSteps / nSteps) * 100).toFixed(1)),
        steps: nSteps,
      });
    }

    sendJsonResponse({ results });
    return;
  }

  if (msg.cmd === 'init') {
    policyPool = [];
    applyConfigPatch(msg, true);
    refreshPolicyPool();
    cfgTracks = msg.tracks;
    cfgCars = msg.cars;
    if (Array.isArray(msg.pairs) && msg.pairs.length > 0) {
      slots = msg.pairs.map((p: { trackId: string; carId: string }) => resetSlot([p.trackId], [p.carId], false));
    } else {
      const n: number = msg.numEnvs ?? 32;
      slots = Array.from({ length: n }, () => resetSlot(cfgTracks, cfgCars, true));
    }
    sendJsonResponse({ obs: slots.map(getObs), poolSize: policyPool.length });
    return;
  }

  if (msg.cmd === 'config') {
    applyConfigPatch(msg, false);
    refreshPolicyPool();
    sendJsonResponse({ ok: true, poolSize: policyPool.length });
    return;
  }

  if (msg.cmd === 'step') {
    if (msg.trafficMix || msg.rewardWeights || msg.envOptions || msg.obsConfig) {
      applyConfigPatch(msg, false);
    }
    const stepRes = runStepBatch(msg.actions);
    sendJsonResponse(stepRes);
  }
}

function runStepBatch(actions: number[][] | Float32Array): {
  obs: number[][];
  rewards: number[];
  dones: boolean[];
  truncated: boolean[];
  finalObs: (number[] | null)[];
  info: Array<{
    trackId: string;
    carId: string;
    carClass: string;
    speed: number;
    lapTime: number | null;
    offTrack: boolean;
    crashed: boolean;
    carCrash: boolean;
    wallCrash: boolean;
    stalled?: boolean;
    ghostOverlap?: boolean;
  }>;
} {
    const obsOut: number[][] = [];
    const rewardsOut: number[] = [];
    const donesOut: boolean[] = [];
    const truncatedOut: boolean[] = [];
    const finalObsOut: (number[] | null)[] = [];
    const infoOut: {
      trackId: string;
      carId: string;
      carClass: string;
      speed: number;
      lapTime: number | null;
      offTrack: boolean;
      crashed: boolean;
      carCrash: boolean;
      wallCrash: boolean;
      stalled?: boolean;
      ghostOverlap?: boolean;
    }[] = [];

    const POLICY_DT = 1 / 30;
    const SUBSTEPS = 4;
    const SUB_DT = POLICY_DT / SUBSTEPS;
    const isFlatActions = actions instanceof Float32Array;

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const a0 = isFlatActions ? actions[i * 3] : (actions as number[][])[i][0];
      const a1 = isFlatActions ? actions[i * 3 + 1] : (actions as number[][])[i][1];
      const a2 = isFlatActions ? actions[i * 3 + 2] : (actions as number[][])[i][2];
      const steer = Math.max(-1, Math.min(1, a0));
      let throttle = 0;
      let brake = 0;
      if (envOptions.pedalMode === 'signed') {
        // Signed longitudinal pedal (v4): exact parity with evaluateNeuralPolicy()
        const pedal = Math.max(-1, Math.min(1, a1));
        const DEADZONE = 0.02;
        const SPAN = 0.88;
        if (pedal > DEADZONE) {
          throttle = Math.min(1, (pedal - DEADZONE) / SPAN);
        } else if (pedal < -DEADZONE) {
          brake = Math.min(1, (-pedal - DEADZONE) / SPAN);
        }
      } else {
        const rawThrottle = Math.max(-1, Math.min(1, a1));
        const rawBrake = Math.max(-1, Math.min(1, a2));
        throttle = (rawThrottle + 1) * 0.5;
        brake = (rawBrake + 1) * 0.5;
      }

      const egoInput: ControlInput = {
        steer,
        throttle,
        brake,
        specialPressed: false,
      };
      const trafficInputs = slot.traffic.map((bot) => computeTrafficControl(bot, slot.track, slot.allCars));

      const prevT = slot.car.trackT;
      const prevDmg = slot.car.aeroDamage;
      slot.car.lastCollisionImpact = 0;
      slot.car.lastWallImpact = 0;
      for (let b = 0; b < slot.traffic.length; b++) {
        slot.traffic[b].car.lastCollisionImpact = 0;
        slot.traffic[b].car.lastWallImpact = 0;
      }

      for (let s = 0; s < SUBSTEPS; s++) {
        // Step traffic / self-play cars first
        for (let b = 0; b < slot.traffic.length; b++) {
          const bot = slot.traffic[b];
          stepCarPhysics(bot.car, trafficInputs[b], slot.track, SUB_DT, {
            trackWetness: slot.episodeWetness,
            localWetness: slot.episodeWetness,
            trackRubber: slot.episodeTrackRubber,
            trackTempC: slot.episodeTrackTempC,
            damageLevel: slot.episodeDamageLevel,
            totalLaps: 99,
            isQualifying: false,
            allCars: slot.allCars,
            bopEnabled: true,
          });
          const bSp = sampleTrackAtT(slot.track, bot.car.trackT);
          const bWall = (bSp.width ?? slot.track.spec.trackWidth) * 0.5 + 3.0;
          if (Math.abs(bot.car.lateralOffset) > bWall) {
            const bSide: 1 | -1 = bot.car.lateralOffset > 0 ? 1 : -1;
            resolveWallContact(bot.car, bSp, bSide * bWall, bSide, SUB_DT);
          }
        }

        // Step RL ego car (off-line stays wetter when episode is wet)
        const egoHalfW = Math.max(4, (slot.track.spec.trackWidth ?? 14) * 0.5);
        const offLineRatio = Math.min(1, Math.max(0, (Math.abs(slot.car.lateralOffset) / egoHalfW - 0.35) / 0.6));
        const egoLocalWet = slot.episodeWetness > 0 ? Math.min(1, slot.episodeWetness * (0.88 + offLineRatio * 0.25)) : 0;
        const egoPuddle = slot.episodeWetness > 0.45 && offLineRatio > 0.6 ? (slot.episodeWetness - 0.4) * 0.6 : 0;
        stepCarPhysics(slot.car, egoInput, slot.track, SUB_DT, {
          trackWetness: slot.episodeWetness,
          localWetness: egoLocalWet,
          puddleIntensity: egoPuddle,
          trackRubber: slot.episodeTrackRubber,
          trackTempC: slot.episodeTrackTempC,
          damageLevel: slot.episodeDamageLevel,
          absLevel: slot.car.absLevel ?? 'low',
          totalLaps: 99,
          isQualifying: false,
          allCars: slot.allCars,
          bopEnabled: true,
        });

        const curSp = sampleTrackAtT(slot.track, slot.car.trackT);
        const wallLat = (curSp.width ?? slot.track.spec.trackWidth) * 0.5 + 3.0;
        if (Math.abs(slot.car.lateralOffset) > wallLat) {
          const wallSide: 1 | -1 = slot.car.lateralOffset > 0 ? 1 : -1;
          resolveWallContact(
            slot.car,
            curSp,
            wallSide * wallLat,
            wallSide,
            SUB_DT,
          );
        }

        // Authentic OBB car-to-car physics collisions (opt-in; automatically skips cars with spawnGhostTimer > 0)
        if (envOptions.enableCarPhysicsCollisions && slot.allCars.length > 1) {
          resolveCarCollisions(slot.allCars);
        }
      }

      slot.stepsInEpisode++;

      let deltaT = slot.car.trackT - prevT;
      if (deltaT < -0.5) deltaT += 1.0;
      if (deltaT > 0.5) deltaT -= 1.0;
      const forwardMeters = deltaT * slot.track.totalLength;

      const sp = sampleTrackAtT(slot.track, slot.car.trackT);
      const halfW = (sp.width ?? slot.track.spec.trackWidth) * 0.5;
      const KERB_EDGE = halfW + 1.8;
      const absLat = Math.abs(slot.car.lateralOffset);
      const prevAbsLat = Math.abs(slot.prevLat ?? slot.car.lateralOffset);
      const isPastKerb = absLat > KERB_EDGE;
      const isDeepOffTrack = absLat > halfW + 2.7;

      if (isPastKerb) {
        slot.consecutiveOffTrackSteps++;
      } else {
        slot.consecutiveOffTrackSteps = 0;
      }
      const offTrack = isPastKerb;
      const deltaAero = Math.max(0, slot.car.aeroDamage - prevDmg);
      const hadCarImpact = (slot.car.lastCollisionImpact ?? 0) >= 6.5;
      const hadWallImpact = (slot.car.lastWallImpact ?? 0) > 0.5;
      const wallContact =
        absLat > halfW + 2.8 ||
        hadWallImpact ||
        (deltaAero > 0.02 && !hadCarImpact && absLat > halfW + 1.1);
      let wallScrapePenalty = 0;

      if (wallContact) {
        slot.consecutiveWallSteps++;
        if (slot.consecutiveWallSteps === 1) {
          slot.wallScrapes++;
        }
        const scrapeBase = rewardWeights.wallScrapeBase ?? 0.15;
        const scrapeDmgScale = rewardWeights.wallScrapeDamageScale ?? 0.4;
        const scrapeCap = rewardWeights.wallScrapeCap ?? 2.0;
        wallScrapePenalty = Math.min(scrapeCap, deltaAero * scrapeDmgScale + scrapeBase);
      } else {
        slot.consecutiveWallSteps = 0;
      }

      // Check car-to-car proximity, lane-aware forward TTC, proactive open-lane passing, spawn-ghost overlap, and OBB contact
      let carContact = false;
      let ghostOverlap = false;
      let sameLaneAheadBlocked = false;
      let closeProximityPenalty = 0;
      let ghostOverlapPenaltySum = 0;
      let ttcPenaltySum = 0;
      let overtakeBonusSum = 0;
      const ttcWeight = rewardWeights.ttcPenalty ?? 0;
      const overtakeWeight = rewardWeights.cleanOvertakeBonus ?? 0;
      const altLineOvertakeWeight = rewardWeights.alternateLineOvertakeBonus ?? 0;
      const overtakeSetupWeight = rewardWeights.overtakeSetupBonus ?? 0;
      const ghostOverlapWeight = rewardWeights.ghostOverlapPenalty ?? 0;
      const bumpDraftWeight = rewardWeights.bumpDraftBonus ?? 0;
      const headingX = Math.sin(slot.car.heading);
      const headingZ = Math.cos(slot.car.heading);
      const egoGhost = slot.car.spawnGhostTimer ?? 0;
      const maxGhostDur = Math.max(0.5, slot.spawnGhostDuration || envOptions.spawnGhostSeconds || 2.0);
      let bumpDraftBonusSum = 0;

      // Pre-check straightaway eligibility for legal bump-drafting (aligned nose-to-tail at high speed)
      const spAhead65 =
        bumpDraftWeight > 0
          ? sampleTrackAtT(slot.track, (slot.car.trackT + 65 / Math.max(200, slot.track.totalLength)) % 1)
          : null;
      const onBumpDraftStraight =
        bumpDraftWeight > 0 &&
        slot.car.speed > 36.0 &&
        Math.abs(sp.curvature ?? 0) < 0.008 &&
        Math.abs(spAhead65?.curvature ?? 0) < 0.012 &&
        !isPastKerb;

      if (egoGhost <= 0 && (slot.car.lastCollisionImpact ?? 0) >= 10.5) {
        carContact = true;
      }

      for (let b = 0; b < slot.traffic.length; b++) {
        const bot = slot.traffic[b];
        const other = bot.car;
        const otherGhost = other.spawnGhostTimer ?? 0;
        const pairGhosted = egoGhost > 0 || otherGhost > 0;
        const dx = other.x - slot.car.x;
        const dz = other.z - slot.car.z;
        const aheadDist = dx * headingX + dz * headingZ;
        const bodyLatSep = Math.abs(-dx * headingZ + dz * headingX);
        const trackLatSep = Math.abs(other.lateralOffset - slot.car.lateralOffset);
        const prevTrackLatSep = Math.abs(other.lateralOffset - (slot.prevLat ?? slot.car.lateralOffset));
        const effLatSep = Math.abs(aheadDist) < 8.5 ? Math.min(trackLatSep, bodyLatSep) : trackLatSep;
        const closingSpeed = slot.car.speed - other.speed;

        // Check if ego is tucked cleanly behind a same-class car on a straightaway (bump-draft cone)
        let isCleanStraightDraft = false;
        if (
          onBumpDraftStraight &&
          aheadDist > 1.5 &&
          aheadDist < 18.0 &&
          other.carSpec.classId === slot.car.carSpec.classId &&
          other.speed > 32.0 &&
          trackLatSep < 1.9 &&
          closingSpeed < 4.8 &&
          closingSpeed > -6.0
        ) {
          const otherHeadingDot = headingX * Math.sin(other.heading) + headingZ * Math.cos(other.heading);
          if (otherHeadingDot > 0.95) {
            isCleanStraightDraft = true;
          }
        }

        if (aheadDist > 0.5 && aheadDist < 40.0 && effLatSep < 2.35 && !isCleanStraightDraft) {
          sameLaneAheadBlocked = true;
        }

        const inObbOverlap = Math.abs(aheadDist) < 4.35 && effLatSep < 1.88;
        if (inObbOverlap) {
          if (!pairGhosted) {
            // Allow gentle nose-to-tail bump drafting on clear straights (matches resolveCarCollisions isBumpDraft)
            if (isCleanStraightDraft && closingSpeed < 4.8 && effLatSep < 1.40) {
              bumpDraftBonusSum += bumpDraftWeight * 2.0;
            } else if (closingSpeed > 1.2 || (dx * dx + dz * dz) < 5.8) {
              carContact = true;
              break;
            }
          } else {
            // Non-terminal during spawn ghosting to avoid pack gridlock, but apply an escalating
            // overlap penalty as ghosting nears expiry so the policy peels into clean air before turning solid.
            ghostOverlap = true;
            const activeGhost = Math.max(egoGhost, otherGhost);
            const ghostProgress = Math.max(0, Math.min(1, 1 - activeGhost / maxGhostDur));
            const escalation = 0.5 + 2.0 * ghostProgress * ghostProgress;
            const basePenalty = ghostOverlapWeight > 0 ? ghostOverlapWeight : 0.6;
            ghostOverlapPenaltySum += basePenalty * escalation;
            closeProximityPenalty += 3.0 * rewardWeights.closeProximity;
          }
        } else if (isCleanStraightDraft && aheadDist < 15.0) {
          // Reward holding a close straightaway tow instead of timidly braking 10-15m behind
          bumpDraftBonusSum += bumpDraftWeight;
        } else {
          // Anisotropic elliptical buffer (6.2m long x 2.40m lat): zero penalty when passing cleanly side-by-side (>=2.4m lateral gap)
          const ellip = (aheadDist * aheadDist) / (6.2 * 6.2) + (effLatSep * effLatSep) / (2.40 * 2.40);
          if (ellip < 1.0) {
            closeProximityPenalty += (1.0 - Math.sqrt(ellip)) * 3.0 * rewardWeights.closeProximity;
          }
        }

        // Lane-aware forward Time-To-Collision (TTC) penalty: drops smoothly to 0 once ego pulls into a clear passing lane (effLatSep >= 2.55m)
        const laneBlock = Math.max(0, Math.min(1, (2.55 - effLatSep) / 0.95));
        if (ttcWeight > 0 && laneBlock > 0 && aheadDist > 0 && aheadDist < 22.0 && !isCleanStraightDraft && closingSpeed > 1.5) {
          ttcPenaltySum += ttcWeight * laneBlock * (closingSpeed / Math.max(2.5, aheadDist - 3.5));
        }

        // Proactive open-lane passing setup & wall-safe lateral escape shaping (never rewards steering into barriers)
        // Triggers both when closing AND when stuck within 22m behind a slower rival matching its speed!
        if (
          overtakeSetupWeight > 0 &&
          !pairGhosted &&
          aheadDist > 2.5 &&
          aheadDist < 48.0 &&
          (closingSpeed > 0.2 || aheadDist < 22.0) &&
          !isCleanStraightDraft &&
          !isPastKerb &&
          !wallContact &&
          slot.car.speed > 16.0 &&
          forwardMeters > 0
        ) {
          const safeFromWall = absLat < halfW * 0.72 && (absLat <= prevAbsLat || absLat < halfW * 0.58);
          if (trackLatSep < 2.85 && safeFromWall && Math.abs(sp.curvature ?? 0) < 0.016) {
            const latEscapeDelta = Math.max(-0.4, Math.min(0.4, trackLatSep - prevTrackLatSep));
            const urgeScale = Math.max(0.45, Math.min(1.0, closingSpeed / 7.0));
            overtakeBonusSum += 0.26 * latEscapeDelta * urgeScale;
          }
          if (effLatSep >= 2.45 && absLat < halfW * 0.80 && aheadDist < 36.0 && (closingSpeed > 0.5 || slot.car.speed > other.speed)) {
            const passCommit = throttle * throttle * Math.max(0, 1.0 - brake * 2.0);
            overtakeBonusSum +=
              overtakeSetupWeight *
              (0.35 + 1.15 * passCommit) *
              Math.max(0.5, Math.min(1.25, (slot.car.speed - other.speed + 2.5) / 10.0));
          }
        }

        // Clean overtake bonus (opt-in; disabled while ghosted so agents cannot farm passes through ghosted cars)
        if (overtakeWeight > 0) {
          let dtOther = other.trackT - slot.car.trackT;
          if (dtOther > 0.5) dtOther -= 1.0;
          if (dtOther < -0.5) dtOther += 1.0;
          const signedDist = dtOther * slot.track.totalLength;
          if (
            !pairGhosted &&
            bot.prevSignedDist > 0 &&
            bot.prevSignedDist < 32 &&
            signedDist <= 0 &&
            signedDist > -16 &&
            !wallContact &&
            !isPastKerb
          ) {
            overtakeBonusSum += overtakeWeight;
            if (altLineOvertakeWeight > 0 && Math.abs(slot.car.lateralOffset) > Math.max(1.6, halfW * 0.25)) {
              overtakeBonusSum += altLineOvertakeWeight;
            }
          }
          bot.prevSignedDist = signedDist;
        }
      }

      let reward =
        forwardMeters * rewardWeights.forwardProgress -
        closeProximityPenalty -
        ghostOverlapPenaltySum -
        ttcPenaltySum -
        wallScrapePenalty +
        overtakeBonusSum +
        bumpDraftBonusSum;

      // Opt-in launch acceleration bonus during first 4 seconds (120 steps) for the Starts specialist
      const launchBonus = rewardWeights.launchAccelBonus ?? 0;
      if (
        launchBonus > 0 &&
        slot.stepsInEpisode <= 120 &&
        !isPastKerb &&
        !wallContact &&
        !carContact &&
        forwardMeters > 0
      ) {
        const accelGain = Math.max(0, slot.car.speed - slot.prevSpeed);
        reward += launchBonus * (accelGain * 1.5 + Math.min(1.0, slot.car.speed / 30.0) * 0.4);
      }

      // Opt-in corner survival bonus for cleanly navigating high-curvature corners on track
      const cornerSurvBonus = rewardWeights.cornerSurvivalBonus ?? 0;
      if (
        cornerSurvBonus > 0 &&
        Math.abs(sp.curvature) > 0.02 &&
        !isPastKerb &&
        !wallContact &&
        slot.car.speed > 10.0 &&
        forwardMeters > 0
      ) {
        reward += cornerSurvBonus;
      }

      if (slot.car.speed < rewardWeights.minSpeedThreshold) {
        reward -= (rewardWeights.minSpeedThreshold - slot.car.speed) * rewardWeights.minSpeedPenalty;
      }
      if (rewardWeights.floorSpeedPenalty > 0 && slot.car.speed < rewardWeights.floorSpeedThreshold) {
        reward -= (rewardWeights.floorSpeedThreshold - slot.car.speed) * rewardWeights.floorSpeedPenalty;
      }
      if (rewardWeights.decelPenalty > 0 && slot.stepsInEpisode > 1) {
        const speedDrop = slot.prevSpeed - slot.car.speed;
        if (speedDrop > rewardWeights.decelThreshold) {
          reward -= (speedDrop - rewardWeights.decelThreshold) * rewardWeights.decelPenalty;
        }
      }
      if (isPastKerb) {
        const excursionDist = absLat - KERB_EDGE;
        const returningToTrack = absLat < prevAbsLat;
        const hasTrackLimitStrike = (slot.car.warningCount ?? 0) > 0;
        if (slot.consecutiveOffTrackSteps <= 8 && !isDeepOffTrack && !hasTrackLimitStrike) {
          // Grace margin for brief kerb overshoot: proportional excursion penalty only
          reward -= excursionDist * rewardWeights.offTrackSlope;
        } else {
          // Sustained or deep excursion or real track limit strike: apply base penalty (halved when actively returning to track)
          const effectiveBase = returningToTrack ? rewardWeights.offTrackBase * 0.5 : rewardWeights.offTrackBase;
          reward -= effectiveBase + excursionDist * rewardWeights.offTrackSlope;
        }
      }

      // Exit-kerb stall escape & heading recovery gradient at low speeds (< 8.0 m/s)
      if (slot.car.speed < 8.0) {
        const carHeadingX = Math.sin(slot.car.heading);
        const carHeadingZ = Math.cos(slot.car.heading);
        const headingAlign = carHeadingX * sp.tx + carHeadingZ * sp.tz;

        if (headingAlign > 0) {
          reward += headingAlign * 0.15;
          reward += headingAlign * (slot.car.speed / 8.0) * 0.25;
        } else {
          reward += headingAlign * 0.10;
        }

        // Discourage coming to a standstill when outside the racing line
        if (isPastKerb && slot.car.speed < 2.0) {
          reward -= (2.0 - slot.car.speed) * 0.20;
        }
      }

      const steerJerk = Math.abs(steer - slot.prevSteer);
      reward -= rewardWeights.steerJerk * steerJerk * steerJerk;
      // Straightaway pedal overlap has zero trail-brake benefit (physics trailBrakeBonus requires |steer| > 0.2)
      const overlapMult = Math.abs(steer) < 0.22 ? 2.4 : 1.0;
      reward -= rewardWeights.throttleBrakeOverlap * overlapMult * (throttle * brake);

      // Anti-caution pace shaping: time cost + super-linear speed reward + smooth clear-straight full-throttle commitment
      const timeCost = rewardWeights.timeStepPenalty ?? 0;
      if (timeCost > 0) {
        reward -= timeCost;
      }
      const speedRatioBonusW = rewardWeights.speedRatioBonus ?? 0;
      if (speedRatioBonusW > 0 && !isPastKerb && !wallContact && !sameLaneAheadBlocked && forwardMeters > 0) {
        const topMs = Math.max(40, getCarTopSpeedMs(slot.carId));
        const ratio = Math.min(1.15, slot.car.speed / topMs);
        reward += speedRatioBonusW * ratio * ratio;
      }
      const strThrW = rewardWeights.straightFullThrottleBonus ?? 0;
      const strBrkW = rewardWeights.straightBrakePenalty ?? 0;
      if ((strThrW > 0 || strBrkW > 0) && !isPastKerb && !wallContact && slot.car.speed > 20) {
        const tLen = Math.max(200, slot.track.totalLength);
        const brakeHorizon =
          Math.max(115, Math.min(310, (slot.car.speed * slot.car.speed) / 36.0 + 50.0)) *
          (1 + slot.episodeWetness * 0.35);
        const sAhead45 = sampleTrackAtT(slot.track, slot.car.trackT + 45 / tLen);
        const sAheadP1 = sampleTrackAtT(slot.track, slot.car.trackT + (brakeHorizon * 0.40) / tLen);
        const sAheadP2 = sampleTrackAtT(slot.track, slot.car.trackT + (brakeHorizon * 0.70) / tLen);
        const sAheadFar = sampleTrackAtT(slot.track, slot.car.trackT + brakeHorizon / tLen);
        const clearStraight =
          Math.abs(sp.curvature ?? 0) < 0.0055 &&
          Math.abs(sAhead45.curvature ?? 0) < 0.0070 &&
          Math.abs(sAheadP1.curvature ?? 0) < 0.0075 &&
          Math.abs(sAheadP2.curvature ?? 0) < 0.0080 &&
          Math.abs(sAheadFar.curvature ?? 0) < 0.0085 &&
          !sameLaneAheadBlocked;
        if (clearStraight) {
          if (strThrW > 0) {
            // Smooth continuous gradient from partial throttle -> full throttle + penalty for lifting on open straights
            reward += strThrW * (throttle * throttle * Math.max(0, 1.0 - brake * 2.0));
            if (throttle >= 0.97 && brake <= 0.01) {
              reward += strThrW * 0.45;
            } else if (throttle < 0.94 && slot.car.speed > 24.0) {
              reward -= strThrW * 0.95 * (0.94 - throttle);
            }
          }
          if (strBrkW > 0 && brake > 0.015) {
            reward -= strBrkW * (0.40 + brake * 1.5);
          }
        }
      }

      // Advanced physics reward shaping (brake lock-up, tire overheating, gravel excursion)
      const lockPen = rewardWeights.brakeLockupPenalty ?? 0;
      if (lockPen > 0 && (slot.car.brakeLockupIntensity ?? 0) > 0.15) {
        reward -= lockPen * (slot.car.brakeLockupIntensity ?? 0);
      }
      const heatPen = rewardWeights.tireOverheatPenalty ?? 0;
      if (heatPen > 0 && slot.car.tireTemp > 110) {
        reward -= heatPen * Math.min(1.5, (slot.car.tireTemp - 110) / 25);
      }
      const gravPen = rewardWeights.gravelPenalty ?? 0;
      if (gravPen > 0 && (slot.car.surfaceType === 'gravel' || slot.car.surfaceType === 'sausage-kerb')) {
        reward -= gravPen;
      }

      let done = false;
      let truncated = false;
      let crashed = false;
      let carCrash = false;
      let wallCrash = false;
      let completedLapTime: number | null = null;

      if (forwardMeters > 0) {
        slot.distanceTraveledMeters += forwardMeters;
      }

      if (prevT > 0.85 && slot.car.trackT < 0.15 && slot.stepsInEpisode > 150) {
        slot.lapsCompleted++;
        const lapTime = slot.car.lastLapTime ?? (slot.stepsInEpisode * POLICY_DT);
        const fullDistanceDone = slot.distanceTraveledMeters >= 0.90 * slot.track.totalLength;
        const lapBonus = rewardWeights.lapCompletionBonus ?? 0;
        const lapPaceBonusW = rewardWeights.lapPaceBonus ?? 0;
        if (lapBonus > 0 && fullDistanceDone && slot.wallScrapes <= 2) {
          reward += lapBonus;
        }
        if (lapPaceBonusW > 0 && fullDistanceDone && lapTime >= 20 && slot.wallScrapes <= 2) {
          const avgLapSpeedMs = slot.track.totalLength / lapTime;
          const topMs = Math.max(40, getCarTopSpeedMs(slot.carId));
          const paceRatio = Math.min(1.0, avgLapSpeedMs / (topMs * 0.78));
          reward += lapPaceBonusW * paceRatio * paceRatio;
        }
        if ((slot.lapsCompleted >= 2 || fullDistanceDone) && lapTime >= 20) {
          completedLapTime = lapTime;
          if (slot.lapsCompleted >= 2) {
            done = true;
            truncated = true; // Clean finish is a time/lap truncation, not a crash death
          }
        }
      }

      // Scale episode cap by track length (or fixed cap when envOptions.maxEpisodeSteps > 0, e.g. Starts training)
      const maxSteps =
        envOptions.maxEpisodeSteps > 0
          ? envOptions.maxEpisodeSteps
          : Math.max(6000, Math.ceil((slot.track.totalLength / 25) * 30 * 2.2));
      const maxScrapes = rewardWeights.maxWallScrapes ?? 6;

      // Terminal crash conditions
      const hardWallCrash =
        (wallContact && deltaAero > 2.5) ||
        slot.consecutiveWallSteps >= 18 ||
        absLat > halfW + 7.0 ||
        slot.wallScrapes >= maxScrapes;

      const stallSpeedThreshold = rewardWeights.stallStopSpeed ?? 2.0;
      const stallGraceSteps = envOptions.startScenarioRatio > 0.5 ? 45 : 180;
      if (slot.stepsInEpisode > stallGraceSteps && slot.car.speed < stallSpeedThreshold) {
        slot.consecutiveStallSteps++;
      } else {
        slot.consecutiveStallSteps = 0;
      }
      const isStalled = slot.consecutiveStallSteps >= (envOptions.startScenarioRatio > 0.5 ? 30 : 60);

      if (carContact) {
        reward -= rewardWeights.carCrash;
        crashed = true;
        carCrash = true;
        done = true;
        truncated = false;
      } else if (hardWallCrash) {
        reward -= rewardWeights.wallCrash;
        crashed = true;
        wallCrash = true;
        done = true;
        truncated = false;
      } else if (isStalled) {
        reward -= Math.min(rewardWeights.wallCrash, 3.5);
        crashed = true;
        done = true;
        truncated = false;
      } else if (!done && slot.stepsInEpisode > maxSteps) {
        done = true;
        truncated = true;
      }

      slot.prevLat = slot.car.lateralOffset;
      slot.prevSteer = steer;
      slot.prevSpeed = slot.car.speed;
      infoOut.push({
        trackId: slot.track.spec.id,
        carId: slot.carId,
        carClass: slot.carClass,
        speed: slot.car.speed,
        lapTime: completedLapTime,
        offTrack,
        crashed,
        carCrash,
        wallCrash: wallCrash || (wallContact && slot.consecutiveWallSteps === 1),
        stalled: isStalled,
        ghostOverlap,
      });

      let finalObs: number[] | null = null;
      if (done) {
        if (truncated) {
          finalObs = getObs(slot);
        }
        slots[i] = resetSlot(cfgTracks, cfgCars, true);
      }

      obsOut.push(getObs(slots[i]));
      rewardsOut.push(reward);
      donesOut.push(done);
      truncatedOut.push(truncated);
      finalObsOut.push(finalObs);
    }

    return {
      obs: obsOut,
      rewards: rewardsOut,
      dones: donesOut,
      truncated: truncatedOut,
      finalObs: finalObsOut,
      info: infoOut,
    };
}

function encodeBinaryStepResponse(res: ReturnType<typeof runStepBatch>): Buffer {
  const n = res.obs.length;
  const OBS_DIM = envOptions.obsDim;
  const finalObsPairs: Array<{ idx: number; obs: number[] }> = [];
  for (let i = 0; i < n; i++) {
    const fo = res.finalObs[i];
    if (fo) finalObsPairs.push({ idx: i, obs: fo });
  }
  const infoBytes = Buffer.from(JSON.stringify(res.info), 'utf8');
  const totalLen =
    4 + // numEnvs
    n * OBS_DIM * 4 + // obs float32
    n * 4 + // rewards float32
    n + // dones uint8
    n + // truncated uint8
    4 + // finalObsCount
    finalObsPairs.length * (4 + OBS_DIM * 4) +
    4 + // infoJsonLen
    infoBytes.length;

  const buf = Buffer.allocUnsafe(totalLen);
  let off = 0;
  buf.writeUInt32LE(n, off);
  off += 4;
  for (let i = 0; i < n; i++) {
    const o = res.obs[i];
    for (let j = 0; j < OBS_DIM; j++) {
      buf.writeFloatLE(o[j], off);
      off += 4;
    }
  }
  for (let i = 0; i < n; i++) {
    buf.writeFloatLE(res.rewards[i], off);
    off += 4;
  }
  for (let i = 0; i < n; i++) {
    buf[off++] = res.dones[i] ? 1 : 0;
  }
  for (let i = 0; i < n; i++) {
    buf[off++] = res.truncated[i] ? 1 : 0;
  }
  buf.writeUInt32LE(finalObsPairs.length, off);
  off += 4;
  for (let k = 0; k < finalObsPairs.length; k++) {
    const pair = finalObsPairs[k];
    buf.writeUInt32LE(pair.idx, off);
    off += 4;
    for (let j = 0; j < OBS_DIM; j++) {
      buf.writeFloatLE(pair.obs[j], off);
      off += 4;
    }
  }
  buf.writeUInt32LE(infoBytes.length, off);
  off += 4;
  infoBytes.copy(buf, off);
  return buf;
}

if (USE_BINARY_IPC) {
  let rxBuf: Buffer = Buffer.alloc(0);
  process.stdin.on('data', (chunk: Buffer) => {
    rxBuf = rxBuf.length === 0 ? chunk : Buffer.concat([rxBuf, chunk]);
    while (rxBuf.length >= 8) {
      const msgType = rxBuf.readUInt32LE(0);
      const payloadLen = rxBuf.readUInt32LE(4);
      if (rxBuf.length < 8 + payloadLen) break;
      const payload = rxBuf.subarray(8, 8 + payloadLen);
      rxBuf = rxBuf.subarray(8 + payloadLen);

      if (msgType === 1) {
        const msg = JSON.parse(payload.toString('utf8'));
        handleMessage(msg);
      } else if (msgType === 2) {
        // Binary step request: [uint32 numEnvs][uint32 patchLen][patchJson][float32 actions (N*3)]
        const numEnvs = payload.readUInt32LE(0);
        const patchLen = payload.readUInt32LE(4);
        if (patchLen > 0) {
          const patch = JSON.parse(payload.subarray(8, 8 + patchLen).toString('utf8'));
          applyConfigPatch(patch, false);
        }
        const actOff = 8 + patchLen;
        const actBytes = payload.subarray(actOff, actOff + numEnvs * 3 * 4);
        const aligned = Buffer.from(actBytes);
        const actionsF32 = new Float32Array(aligned.buffer, aligned.byteOffset, numEnvs * 3);
        const res = runStepBatch(actionsF32);
        writeBinaryFrame(3, encodeBinaryStepResponse(res));
      }
    }
  });
} else {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    handleMessage(JSON.parse(line));
  });
}