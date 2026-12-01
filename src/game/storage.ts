/**
 * Unified localStorage access, schema-versioned save export/import, and optional cloud sync.
 */

export const APEX_STORAGE_KEYS = [
  'apex_game_settings_v2',
  'apex_hud_layout_v1',
  'apex_personal_records_v1',
  'apex_ghost_laps_v1',
  'apex_daily_challenge_v1',
  'apex_weekly_event_v1',
  'apex_last_race_config_v1',
  'apex_favorites_v1',
  'apex_rival_overrides_v1',
  'apex_locale_v1',
  'apex-miniature-online-profile-v1',
  'apex_championship_state_v1',
  'apex_career_profile_v1',
  'apex_custom_tracks_v1',
  'apex_car_setups_v1',
  'apex_saved_liveries_v1',
  'apex_sound_presets_v1',
] as const;

const CLOUD_SYNC_CODE_KEY = 'apex_cloud_sync_code_v1';

export interface SaveBundleEnvelope {
  schemaVersion: 1;
  exportedAt: number;
  keys: Record<string, unknown>;
}

export function readStorage<T>(key: string, fallback: T, validate?: (v: unknown) => v is T): T {
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (validate && !validate(parsed)) return fallback;
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function writeStorage<T>(key: string, value: T): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeStorage(key: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

export function getSavedCloudSyncCode(): string {
  if (typeof localStorage === 'undefined') return '';
  try {
    return localStorage.getItem(CLOUD_SYNC_CODE_KEY) || '';
  } catch {
    return '';
  }
}

export function exportSaveBundle(): SaveBundleEnvelope {
  const keys: Record<string, unknown> = {};
  if (typeof localStorage !== 'undefined') {
    for (const key of APEX_STORAGE_KEYS) {
      try {
        const raw = localStorage.getItem(key);
        if (raw !== null) {
          try {
            keys[key] = JSON.parse(raw);
          } catch {
            keys[key] = raw;
          }
        }
      } catch {
        // skip unreadable key
      }
    }
  }
  return {
    schemaVersion: 1,
    exportedAt: Date.now(),
    keys,
  };
}

export function importSaveBundle(raw: unknown): { ok: boolean; importedCount: number; error?: string } {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return { ok: false, importedCount: 0, error: 'Invalid JSON save file.' };
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, importedCount: 0, error: 'Malformed save bundle.' };
  }
  const env = obj as Partial<SaveBundleEnvelope>;
  const sourceKeys = env.keys && typeof env.keys === 'object' && !Array.isArray(env.keys)
    ? (env.keys as Record<string, unknown>)
    : (obj as Record<string, unknown>);

  const allowed = new Set<string>(APEX_STORAGE_KEYS);
  let importedCount = 0;
  for (const [key, val] of Object.entries(sourceKeys)) {
    if (!allowed.has(key)) continue;
    if (writeStorage(key, val)) {
      importedCount++;
    }
  }
  return { ok: importedCount > 0, importedCount };
}

function getApiBase(): string {
  if (typeof window === 'undefined') return '';
  const path = window.location.pathname || '/';
  return path.startsWith('/Apex-Miniature') ? '/Apex-Miniature' : '';
}

export async function pushSaveToCloud(
  existingCode?: string,
): Promise<{ ok: boolean; syncCode?: string; error?: string }> {
  try {
    const bundle = exportSaveBundle();
    const res = await fetch(`${getApiBase()}/api/saves`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        syncCode: existingCode || getSavedCloudSyncCode() || undefined,
        bundle: bundle.keys,
      }),
    });
    const data = (await res.json()) as { success?: boolean; syncCode?: string; error?: string };
    if (!res.ok || !data.syncCode) {
      return { ok: false, error: data.error || 'Failed to upload cloud save.' };
    }
    try {
      localStorage.setItem(CLOUD_SYNC_CODE_KEY, data.syncCode);
    } catch {
      // ignore
    }
    return { ok: true, syncCode: data.syncCode };
  } catch {
    return { ok: false, error: 'Cloud save server unreachable.' };
  }
}

export async function pullSaveFromCloud(
  syncCode: string,
): Promise<{ ok: boolean; importedCount: number; error?: string }> {
  const clean = syncCode.trim().toUpperCase();
  if (!clean) return { ok: false, importedCount: 0, error: 'Enter a sync code.' };
  try {
    const res = await fetch(`${getApiBase()}/api/saves/${encodeURIComponent(clean)}`);
    const data = (await res.json()) as { success?: boolean; bundle?: Record<string, unknown>; error?: string };
    if (!res.ok || !data.bundle) {
      return { ok: false, importedCount: 0, error: data.error || 'Cloud save not found.' };
    }
    const result = importSaveBundle({ schemaVersion: 1, exportedAt: Date.now(), keys: data.bundle });
    if (result.ok) {
      try {
        localStorage.setItem(CLOUD_SYNC_CODE_KEY, clean);
      } catch {
        // ignore
      }
    }
    return result;
  } catch {
    return { ok: false, importedCount: 0, error: 'Cloud save server unreachable.' };
  }
}
