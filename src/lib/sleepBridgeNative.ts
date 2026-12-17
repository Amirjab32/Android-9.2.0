import { registerPlugin } from "@capacitor/core";
import { isAndroidNativeCallRuntime } from "./callScenarios";
import {
  ImportSleepLogsResult,
  SleepLogInput,
  SleepStore,
  classifySleepExperimentGroup,
  parseAutomateSleepPayload,
  parseSleepAsAndroidCsv,
} from "./sleepTracking";

export interface HealthConnectAvailability {
  available: boolean;
  sdkSupported: boolean;
  providerInstalled: boolean;
  status: "framework_available" | "app_installed" | "not_installed" | "web_runtime";
}

export type SleepAsAndroidSyncStatus =
  | "ok"
  | "permission_denied"
  | "app_not_installed"
  | "no_records"
  | "web_runtime"
  | "error";

export interface NativeSleepProviderRecord {
  _id?: string;
  startTime?: number;
  toTime?: number;
  latestToTime?: number;
  length?: number;
  lenAdjust?: number;
  date?: string;
  bedtime?: string;
  wakeTime?: string;
  durationMinutes?: number;
  rating?: number;
  comment?: string;
  cycles?: number;
  quality?: number;
  sleepQualityScore?: number;
  snore?: number;
  snoreMinutes?: number;
  noiseLevel?: number;
  noiseAvg?: number;
  actigraphyAvg?: number;
  calmSleepPct?: number;
  heartRateAvg?: number;
  heartRateMin?: number;
  heartRateMax?: number;
  respiratoryRateAvg?: number;
  spo2Avg?: number;
  deepSleepMinutes?: number;
  lightSleepMinutes?: number;
  remSleepMinutes?: number;
  awakeMinutes?: number;
  source?: string;
}

export interface SleepAsAndroidNativeSyncResult {
  status: SleepAsAndroidSyncStatus;
  pulledCount: number;
  added: number;
  updated: number;
  skipped: number;
  error?: string;
}

interface SleepBridgeNativePlugin {
  consumePendingSleepImport: () => Promise<{ payloadsJson?: string }>;
  checkHealthConnectAvailability: () => Promise<Partial<HealthConnectAvailability>>;
  syncFromSleepAsAndroid: () => Promise<{
    status?: string;
    records?: NativeSleepProviderRecord[];
    error?: string;
  }>;
  addListener?: (
    eventName: "nativeSleepImport",
    listenerFunc: (payload: { count?: number }) => void
  ) => Promise<{ remove: () => Promise<void> }>;
}

const SleepBridge = registerPlugin<SleepBridgeNativePlugin>("SleepBridge");

export async function checkNativeHealthConnectAvailability(): Promise<HealthConnectAvailability> {
  if (!isAndroidNativeCallRuntime()) {
    return {
      available: false,
      sdkSupported: false,
      providerInstalled: false,
      status: "web_runtime",
    };
  }
  try {
    const res = await SleepBridge.checkHealthConnectAvailability();
    return {
      available: Boolean(res?.available),
      sdkSupported: Boolean(res?.sdkSupported),
      providerInstalled: Boolean(res?.providerInstalled),
      status:
        res?.status === "framework_available" ||
        res?.status === "app_installed" ||
        res?.status === "not_installed"
          ? res.status
          : "not_installed",
    };
  } catch {
    return {
      available: false,
      sdkSupported: false,
      providerInstalled: false,
      status: "not_installed",
    };
  }
}

function mapProviderRecordToSleepLogInput(
  rec: NativeSleepProviderRecord
): SleepLogInput | null {
  if (!rec || typeof rec !== "object") return null;
  const durationMinutes =
    typeof rec.durationMinutes === "number" && Number.isFinite(rec.durationMinutes)
      ? Math.round(rec.durationMinutes)
      : 0;
  if (!rec.date || !rec.bedtime || durationMinutes <= 0) return null;

  return {
    date: rec.date,
    bedtime: rec.bedtime,
    wakeTime: rec.wakeTime,
    durationMinutes,
    ...(rec.deepSleepMinutes !== undefined ? { deepSleepMinutes: rec.deepSleepMinutes } : {}),
    ...(rec.lightSleepMinutes !== undefined ? { lightSleepMinutes: rec.lightSleepMinutes } : {}),
    ...(rec.remSleepMinutes !== undefined ? { remSleepMinutes: rec.remSleepMinutes } : {}),
    ...(rec.awakeMinutes !== undefined ? { awakeMinutes: rec.awakeMinutes } : {}),
    ...(rec.cycles !== undefined ? { cycles: rec.cycles } : {}),
    ...(rec.rating !== undefined ? { sleepAsRating: rec.rating } : {}),
    ...(rec.sleepQualityScore !== undefined ? { sleepQualityScore: rec.sleepQualityScore } : {}),
    ...(rec.heartRateAvg !== undefined ? { heartRateAvg: rec.heartRateAvg } : {}),
    ...(rec.heartRateMin !== undefined ? { heartRateMin: rec.heartRateMin } : {}),
    ...(rec.heartRateMax !== undefined ? { heartRateMax: rec.heartRateMax } : {}),
    ...(rec.respiratoryRateAvg !== undefined
      ? { respiratoryRateAvg: rec.respiratoryRateAvg }
      : {}),
    ...(rec.spo2Avg !== undefined ? { spo2Avg: rec.spo2Avg } : {}),
    ...(rec.actigraphyAvg !== undefined ? { actigraphyAvg: rec.actigraphyAvg } : {}),
    ...(rec.calmSleepPct !== undefined ? { calmSleepPct: rec.calmSleepPct } : {}),
    ...(rec.snoreMinutes !== undefined ? { snoreMinutes: rec.snoreMinutes } : {}),
    ...(rec.noiseAvg !== undefined ? { noiseAvg: rec.noiseAvg } : {}),
    morningAlertness: 5,
    source: "sleep_as_android_provider",
    experimentGroup: classifySleepExperimentGroup(durationMinutes),
    ...(rec.comment ? { note: rec.comment } : {}),
  };
}

export async function syncFromSleepAsAndroidNative(): Promise<SleepAsAndroidNativeSyncResult> {
  if (!isAndroidNativeCallRuntime()) {
    return {
      status: "web_runtime",
      pulledCount: 0,
      added: 0,
      updated: 0,
      skipped: 0,
    };
  }

  try {
    const res = await SleepBridge.syncFromSleepAsAndroid();
    const rawStatus = res?.status;
    if (
      rawStatus === "permission_denied" ||
      rawStatus === "app_not_installed" ||
      rawStatus === "no_records"
    ) {
      return {
        status: rawStatus,
        pulledCount: 0,
        added: 0,
        updated: 0,
        skipped: 0,
        ...(res?.error ? { error: res.error } : {}),
      };
    }

    const rawRecords = Array.isArray(res?.records) ? res.records : [];
    const parsedInputs: SleepLogInput[] = [];
    for (const r of rawRecords) {
      const mapped = mapProviderRecordToSleepLogInput(r);
      if (mapped) parsedInputs.push(mapped);
    }

    if (parsedInputs.length === 0) {
      return {
        status: "no_records",
        pulledCount: 0,
        added: 0,
        updated: 0,
        skipped: 0,
      };
    }

    const importRes = SleepStore.importLogs(parsedInputs);
    return {
      status: "ok",
      pulledCount: parsedInputs.length,
      added: importRes.added,
      updated: importRes.updated,
      skipped: importRes.skipped,
    };
  } catch (err) {
    return {
      status: "error",
      pulledCount: 0,
      added: 0,
      updated: 0,
      skipped: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function drainPendingNativeSleepImports(): Promise<ImportSleepLogsResult | null> {
  if (!isAndroidNativeCallRuntime()) return null;
  try {
    const res = await SleepBridge.consumePendingSleepImport();
    const rawJson = typeof res?.payloadsJson === "string" ? res.payloadsJson : "[]";
    const payloads = JSON.parse(rawJson);
    if (!Array.isArray(payloads) || payloads.length === 0) return null;

    const collectedLogs: SleepLogInput[] = [];
    for (const entry of payloads) {
      if (typeof entry !== "string" || !entry.trim()) continue;
      const trimmed = entry.trim();
      const autoRes = parseAutomateSleepPayload(trimmed);
      if (autoRes.logs.length > 0) {
        collectedLogs.push(...autoRes.logs);
        continue;
      }
      const csvRes = parseSleepAsAndroidCsv(trimmed);
      if (csvRes.logs.length > 0) {
        collectedLogs.push(...csvRes.logs);
      }
    }

    if (collectedLogs.length === 0) return null;
    return SleepStore.importLogs(collectedLogs);
  } catch {
    return null;
  }
}

export async function addNativeSleepImportListener(
  onImported: () => void
): Promise<() => void> {
  if (!isAndroidNativeCallRuntime() || typeof SleepBridge.addListener !== "function") {
    return () => {};
  }
  try {
    const handle = await SleepBridge.addListener("nativeSleepImport", () => {
      onImported();
    });
    return () => {
      void handle.remove();
    };
  } catch {
    return () => {};
  }
}
