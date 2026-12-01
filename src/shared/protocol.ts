/**
 * Shared client/server multiplayer & REST protocol types and strict payload validators.
 */
import type {
  CarClassId,
  DecalLayer,
  DecalShape,
  HeadlightTint,
  LiveryConfig,
  LiveryTemplate,
  NumberPlateStyle,
  PaintFinish,
  RimFinish,
  RoomPeer,
  WindowTint,
} from '../game/types';

export interface GhostTraceSample {
  time: number;
  trackT: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  pitch: number;
  roll: number;
}

export interface VerifiedGhostEntry {
  id: string;
  trackId: string;
  classId: string;
  carId: string;
  driverName: string;
  lapTimeSeconds: number;
  recordedAt: number;
  samples: GhostTraceSample[];
}

export interface SharedLeaderboardEntry {
  trackId: string;
  classId?: CarClassId | string;
  eventId?: string;
  peerId: string;
  driverName: string;
  carId: string;
  lapTimeSeconds: number;
  trackLengthMeters: number;
  recordedAt: number;
  verifiedGhost?: boolean;
}

export interface CloudSaveRecord {
  syncCode: string;
  updatedAt: number;
  bundle: Record<string, unknown>;
}

export interface PeerDeltaMessage {
  type: 'room:peer_delta';
  peer: RoomPeer;
}

export interface VotesDeltaMessage {
  type: 'room:votes_delta';
  trackVotes: Record<string, string>;
}

export type ServerDeltaWsMessage = PeerDeltaMessage | VotesDeltaMessage;

const VALID_RIM_FINISHES: ReadonlySet<RimFinish> = new Set([
  'gloss-black',
  'silver',
  'gold-bronze',
  'white',
  'body-matched',
]);

const VALID_TEMPLATES: ReadonlySet<LiveryTemplate> = new Set([
  'racing-stripes',
  'two-tone',
  'geometric',
  'heritage',
]);

const VALID_PLATE_STYLES: ReadonlySet<NumberPlateStyle> = new Set([
  'auto',
  'gtp-red',
  'lmp2-blue',
  'gt3-green',
  'gt4-cyan',
  'gtd-amber',
  'formula-white',
  'none',
]);

const VALID_HEADLIGHT_TINTS: ReadonlySet<HeadlightTint> = new Set([
  'crystal-white',
  'endurance-yellow',
  'ice-blue',
]);

const VALID_PAINT_FINISHES: ReadonlySet<PaintFinish> = new Set([
  'gloss',
  'metallic',
  'matte',
  'satin',
  'chrome',
  'carbon-weave',
  'pearlescent',
]);

const VALID_WINDOW_TINTS: ReadonlySet<WindowTint> = new Set([
  'clear',
  'smoke',
  'dark',
  'mirror',
]);

const VALID_DECAL_SHAPES: ReadonlySet<DecalShape> = new Set([
  'stripe',
  'chevron',
  'star',
  'circle',
  'diamond',
  'checkered',
  'lightning',
  'number-plate',
  'text',
]);

const COLOR_RE = /^#[0-9a-fA-F]{3,8}$|^(?:rgb|hsl)a?\([0-9.,%\s]+\)$/;

function cleanColor(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().slice(0, 32);
  return COLOR_RE.test(trimmed) ? trimmed : undefined;
}

function clampNum(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export const MAX_LIVERY_RAW_BYTES = 24_576;
export const MAX_LIVERY_DECALS = 24;
export const MAX_LIVERY_TEXTURE_CHARS = 16_384;

export function sanitizeLiveryConfig(raw: unknown): {
  ok: boolean;
  livery: Partial<LiveryConfig>;
  error?: string;
} {
  if (raw === undefined || raw === null) {
    return { ok: true, livery: {} };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, livery: {}, error: 'INVALID_LIVERY' };
  }

  let serializedLen = 0;
  try {
    serializedLen = JSON.stringify(raw).length;
  } catch {
    return { ok: false, livery: {}, error: 'INVALID_LIVERY' };
  }
  if (serializedLen > MAX_LIVERY_RAW_BYTES) {
    return { ok: false, livery: {}, error: 'INVALID_LIVERY' };
  }

  const obj = raw as Record<string, unknown>;
  const out: Partial<LiveryConfig> = {};

  const primary = cleanColor(obj.primaryColor);
  if (primary) out.primaryColor = primary;
  const secondary = cleanColor(obj.secondaryColor);
  if (secondary) out.secondaryColor = secondary;
  const tertiary = cleanColor(obj.tertiaryColor);
  if (tertiary) out.tertiaryColor = tertiary;
  const caliper = cleanColor(obj.caliperColor);
  if (caliper) out.caliperColor = caliper;

  if (typeof obj.rimFinish === 'string' && VALID_RIM_FINISHES.has(obj.rimFinish as RimFinish)) {
    out.rimFinish = obj.rimFinish as RimFinish;
  }
  if (typeof obj.template === 'string' && VALID_TEMPLATES.has(obj.template as LiveryTemplate)) {
    out.template = obj.template as LiveryTemplate;
  }
  if (
    typeof obj.numberPlateStyle === 'string' &&
    VALID_PLATE_STYLES.has(obj.numberPlateStyle as NumberPlateStyle)
  ) {
    out.numberPlateStyle = obj.numberPlateStyle as NumberPlateStyle;
  }
  if (
    typeof obj.headlightTint === 'string' &&
    VALID_HEADLIGHT_TINTS.has(obj.headlightTint as HeadlightTint)
  ) {
    out.headlightTint = obj.headlightTint as HeadlightTint;
  }
  if (
    typeof obj.paintFinish === 'string' &&
    VALID_PAINT_FINISHES.has(obj.paintFinish as PaintFinish)
  ) {
    out.paintFinish = obj.paintFinish as PaintFinish;
  }
  if (
    typeof obj.windowTint === 'string' &&
    VALID_WINDOW_TINTS.has(obj.windowTint as WindowTint)
  ) {
    out.windowTint = obj.windowTint as WindowTint;
  }

  if (typeof obj.carbonHood === 'boolean') out.carbonHood = obj.carbonHood;
  if (typeof obj.carbonWing === 'boolean') out.carbonWing = obj.carbonWing;
  if (typeof obj.carbonSplitter === 'boolean') out.carbonSplitter = obj.carbonSplitter;

  if (typeof obj.driverNumber === 'string') {
    out.driverNumber = obj.driverNumber.replace(/[^0-9A-Za-z]/g, '').slice(0, 4);
  }
  if (typeof obj.windshieldBanner === 'string') {
    out.windshieldBanner = obj.windshieldBanner.replace(/[\r\n\t<>]/g, '').trim().slice(0, 24);
  }

  if (obj.customTexture !== undefined) {
    if (
      typeof obj.customTexture !== 'string' ||
      obj.customTexture.length > MAX_LIVERY_TEXTURE_CHARS ||
      !obj.customTexture.startsWith('data:image/')
    ) {
      return { ok: false, livery: {}, error: 'INVALID_LIVERY' };
    }
    out.customTexture = obj.customTexture;
  }

  if (obj.decals !== undefined) {
    if (!Array.isArray(obj.decals) || obj.decals.length > MAX_LIVERY_DECALS) {
      return { ok: false, livery: {}, error: 'INVALID_LIVERY' };
    }
    const cleanDecals: DecalLayer[] = [];
    for (let i = 0; i < obj.decals.length; i++) {
      const d = obj.decals[i];
      if (!d || typeof d !== 'object' || Array.isArray(d)) {
        return { ok: false, livery: {}, error: 'INVALID_LIVERY' };
      }
      const rec = d as Record<string, unknown>;
      const shape =
        typeof rec.shape === 'string' && VALID_DECAL_SHAPES.has(rec.shape as DecalShape)
          ? (rec.shape as DecalShape)
          : 'stripe';
      cleanDecals.push({
        id:
          typeof rec.id === 'string' && rec.id.trim()
            ? rec.id.trim().slice(0, 24)
            : `d-${i}`,
        shape,
        x: clampNum(rec.x, 0, 1, 0.5),
        y: clampNum(rec.y, 0, 1, 0.5),
        scale: clampNum(rec.scale, 0.02, 1, 0.2),
        rotation: clampNum(rec.rotation, -360, 360, 0),
        color: cleanColor(rec.color) ?? '#ffffff',
        mirror: Boolean(rec.mirror),
        text:
          typeof rec.text === 'string'
            ? rec.text.replace(/[\r\n\t<>]/g, '').trim().slice(0, 16)
            : undefined,
        opacity: rec.opacity !== undefined ? clampNum(rec.opacity, 0, 1, 1) : undefined,
      });
    }
    out.decals = cleanDecals;
  }

  return { ok: true, livery: out };
}

export function validateGhostTrace(
  rawSamples: unknown,
  lapTimeSeconds: number,
  trackLengthMeters: number,
): { ok: boolean; samples?: GhostTraceSample[]; reason?: string } {
  if (!Array.isArray(rawSamples) || rawSamples.length < 4 || rawSamples.length > 600) {
    return { ok: false, reason: 'Ghost trace must contain between 4 and 600 samples.' };
  }
  if (!Number.isFinite(lapTimeSeconds) || lapTimeSeconds <= 0 || trackLengthMeters <= 0) {
    return { ok: false, reason: 'Invalid lap time or track length.' };
  }

  const clean: GhostTraceSample[] = [];
  let minT = 1;
  let maxT = 0;

  for (let i = 0; i < rawSamples.length; i++) {
    const s = rawSamples[i] as Record<string, unknown> | null;
    if (!s || typeof s !== 'object') {
      return { ok: false, reason: 'Malformed ghost sample.' };
    }
    const time = Number(s.time);
    const trackT = Number(s.trackT);
    const x = Number(s.x);
    const y = Number(s.y);
    const z = Number(s.z);
    const heading = Number(s.heading);
    const pitch = Number(s.pitch ?? 0);
    const roll = Number(s.roll ?? 0);

    if (
      !Number.isFinite(time) ||
      !Number.isFinite(trackT) ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(z) ||
      !Number.isFinite(heading) ||
      !Number.isFinite(pitch) ||
      !Number.isFinite(roll)
    ) {
      return { ok: false, reason: 'Non-finite ghost sample values.' };
    }
    if (trackT < -0.05 || trackT > 1.05) {
      return { ok: false, reason: 'Ghost sample trackT out of bounds.' };
    }
    if (i > 0) {
      const prev = clean[i - 1];
      if (time < prev.time) {
        return { ok: false, reason: 'Ghost sample timestamps must be monotonic.' };
      }
      const dt = time - prev.time;
      if (dt >= 0.05) {
        const dist = Math.hypot(x - prev.x, y - prev.y, z - prev.z);
        if (dist / dt > 160) {
          return { ok: false, reason: 'Ghost trace exceeded maximum physical speed.' };
        }
      }
    }
    minT = Math.min(minT, trackT);
    maxT = Math.max(maxT, trackT);

    clean.push({
      time: Number(time.toFixed(3)),
      trackT: Number(Math.max(0, Math.min(1, trackT)).toFixed(4)),
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      z: Number(z.toFixed(2)),
      heading: Number(heading.toFixed(3)),
      pitch: Number(pitch.toFixed(3)),
      roll: Number(roll.toFixed(3)),
    });
  }

  if (clean[0].time > 1.2) {
    return { ok: false, reason: 'Ghost trace must start near t=0.' };
  }
  if (Math.abs(clean[clean.length - 1].time - lapTimeSeconds) > 1.5) {
    return { ok: false, reason: 'Ghost trace duration does not match submitted lap time.' };
  }
  if (minT > 0.15 || maxT < 0.85) {
    return { ok: false, reason: 'Ghost trace does not cover a complete lap.' };
  }

  return { ok: true, samples: clean };
}
