package com.focusflow.app;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "SleepBridge",
    permissions = {
        @Permission(strings = { "com.urbandroid.sleep.READ" }, alias = "sleepRead")
    }
)
public class SleepBridgePlugin extends Plugin {

    private static final String PREFS_NAME = "focusflow_sleep_bridge_prefs";
    private static final String KEY_PENDING_PAYLOADS = "pending_sleep_payloads_json";
    private static final String ACTION_IMPORT_SLEEP = "com.focusflow.app.ACTION_IMPORT_SLEEP";
    private static final int MAX_QUEUED_PAYLOADS = 20;

    private static final String SLEEP_PACKAGE = "com.urbandroid.sleep";
    private static final String SLEEP_READ_PERMISSION = "com.urbandroid.sleep.READ";
    private static final Uri SLEEP_RECORDS_URI = Uri.parse("content://com.urbandroid.sleep.history/records");
    private static final int MAX_RECORDS_PULL = 30;

    private static final Pattern HR_PATTERN = Pattern.compile("(?i)\\bHR\\s*\\(\\s*([0-9]+(?:\\.[0-9]+)?)\\s*\\)");
    private static final Pattern RR_PATTERN = Pattern.compile("(?i)\\bRR\\s*\\(\\s*([0-9]+(?:\\.[0-9]+)?)\\s*\\)");
    private static final Pattern SPO2_PATTERN = Pattern.compile("(?i)\\bSPO2\\s*\\(\\s*([0-9]+(?:\\.[0-9]+)?)\\s*\\)");
    private static final Pattern PHASE_TOKEN_PATTERN = Pattern.compile(
        "(?i)\\b(DEEP|LIGHT|REM|AWAKE)_(START|END)\\b(?:[^0-9\\n]*?([0-9]{10,16}))?"
    );
    private static final Pattern NUMBER_PATTERN = Pattern.compile("-?[0-9]+(?:\\.[0-9]+)?");

    private static volatile WeakReference<SleepBridgePlugin> activePluginRef = new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        activePluginRef = new WeakReference<>(this);
    }

    @Override
    protected void handleOnDestroy() {
        if (activePluginRef.get() == this) {
            activePluginRef = new WeakReference<>(null);
        }
        super.handleOnDestroy();
    }

    public static synchronized boolean handleIncomingIntent(Context context, Intent intent) {
        if (context == null || intent == null) return false;
        String payload = extractSleepPayloadFromIntent(intent);
        if (payload == null || payload.trim().isEmpty()) {
            return false;
        }

        Context appCtx = context.getApplicationContext();
        SharedPreferences prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        JSONArray queue;
        try {
            String raw = prefs.getString(KEY_PENDING_PAYLOADS, "[]");
            queue = new JSONArray(raw != null && !raw.trim().isEmpty() ? raw : "[]");
        } catch (Throwable ignored) {
            queue = new JSONArray();
        }

        queue.put(payload.trim());
        while (queue.length() > MAX_QUEUED_PAYLOADS) {
            queue.remove(0);
        }
        prefs.edit().putString(KEY_PENDING_PAYLOADS, queue.toString()).apply();

        SleepBridgePlugin plugin = activePluginRef.get();
        if (plugin != null) {
            try {
                JSObject ev = new JSObject();
                ev.put("count", queue.length());
                plugin.notifyListeners("nativeSleepImport", ev);
            } catch (Throwable ignored) {}
        }
        return true;
    }

    private static String extractSleepPayloadFromIntent(Intent intent) {
        try {
            Uri data = intent.getData();
            if (data != null
                && "focusflow".equalsIgnoreCase(data.getScheme())
                && "sleep".equalsIgnoreCase(data.getHost())) {
                String directPayload = firstNonEmpty(
                    data.getQueryParameter("payload"),
                    data.getQueryParameter("data"),
                    data.getQueryParameter("csv")
                );
                if (directPayload != null) {
                    return directPayload;
                }
                Set<String> names = data.getQueryParameterNames();
                if (names != null && !names.isEmpty()) {
                    JSONObject obj = new JSONObject();
                    for (String name : names) {
                        String val = data.getQueryParameter(name);
                        if (val != null && !val.trim().isEmpty()) {
                            obj.put(name, val.trim());
                        }
                    }
                    if (obj.length() > 0) {
                        if (!obj.has("source")) {
                            obj.put("source", "automate");
                        }
                        return obj.toString();
                    }
                }
            }

            String action = intent.getAction();
            Bundle extras = intent.getExtras();
            if (extras == null) return null;

            String explicitExtra = firstNonEmpty(
                extras.getString("focusflow_sleep_payload"),
                extras.getString("sleep_payload"),
                extras.getString("csv")
            );
            if (explicitExtra != null) {
                return explicitExtra;
            }

            if (ACTION_IMPORT_SLEEP.equals(action)
                || extras.containsKey("bedtime")
                || extras.containsKey("durationMinutes")
                || extras.containsKey("duration_minutes")) {
                String rawPayload = extras.getString("payload");
                if (rawPayload != null && !rawPayload.trim().isEmpty()) {
                    return rawPayload.trim();
                }
                JSONObject obj = new JSONObject();
                String[] keys = new String[] {
                    "date",
                    "bedtime",
                    "wakeTime",
                    "wake_time",
                    "durationMinutes",
                    "duration_minutes",
                    "hours",
                    "deepSleepMinutes",
                    "deep_sleep_minutes",
                    "cycles",
                    "sleepAsRating",
                    "rating",
                    "morningAlertness",
                    "morning_alertness",
                    "alertness",
                    "experimentGroup",
                    "note",
                    "source"
                };
                for (String key : keys) {
                    Object val = extras.get(key);
                    if (val != null && !String.valueOf(val).trim().isEmpty()) {
                        obj.put(key, val);
                    }
                }
                if (obj.length() > 0) {
                    if (!obj.has("source")) {
                        obj.put("source", "automate");
                    }
                    return obj.toString();
                }
            }
        } catch (Throwable ignored) {}
        return null;
    }

    private static String firstNonEmpty(String... values) {
        if (values == null) return null;
        for (String v : values) {
            if (v != null && !v.trim().isEmpty()) {
                return v.trim();
            }
        }
        return null;
    }

    @PluginMethod
    public synchronized void consumePendingSleepImport(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            JSObject ret = new JSObject();
            ret.put("payloadsJson", "[]");
            call.resolve(ret);
            return;
        }
        Context appCtx = context.getApplicationContext();
        SharedPreferences prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_PENDING_PAYLOADS, "[]");
        prefs.edit().remove(KEY_PENDING_PAYLOADS).apply();

        JSObject ret = new JSObject();
        ret.put("payloadsJson", raw != null && !raw.trim().isEmpty() ? raw : "[]");
        call.resolve(ret);
    }

    @PluginMethod
    public void checkHealthConnectAvailability(PluginCall call) {
        Context context = getContext();
        boolean sdkSupported = Build.VERSION.SDK_INT >= 34;
        boolean frameworkAvailable = false;
        boolean providerInstalled = false;

        if (context != null) {
            if (sdkSupported) {
                try {
                    Object mgr = context.getSystemService("healthconnect");
                    frameworkAvailable = mgr != null;
                } catch (Throwable ignored) {}
            }

            PackageManager pm = context.getPackageManager();
            if (pm != null) {
                String[] knownPackages = new String[] {
                    "com.google.android.apps.healthdata",
                    "com.android.healthconnect.controller"
                };
                for (String pkg : knownPackages) {
                    if (isPackageInstalled(pm, pkg)) {
                        providerInstalled = true;
                        break;
                    }
                }
            }
        }

        boolean available = frameworkAvailable || providerInstalled;
        String status = frameworkAvailable
            ? "framework_available"
            : providerInstalled
                ? "app_installed"
                : "not_installed";

        JSObject ret = new JSObject();
        ret.put("available", available);
        ret.put("sdkSupported", sdkSupported);
        ret.put("providerInstalled", providerInstalled);
        ret.put("status", status);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncFromSleepAsAndroid(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            resolveSyncResult(call, "app_not_installed", new JSArray(), "Context unavailable");
            return;
        }

        if (!isPackageInstalled(context.getPackageManager(), SLEEP_PACKAGE)) {
            resolveSyncResult(call, "app_not_installed", new JSArray(), null);
            return;
        }

        if (hasSleepReadPermission(context)) {
            executeSleepProviderQuery(call, context);
            return;
        }

        requestPermissionForAlias("sleepRead", call, "sleepReadPermissionCallback");
    }

    @PermissionCallback
    private void sleepReadPermissionCallback(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            resolveSyncResult(call, "app_not_installed", new JSArray(), "Context unavailable");
            return;
        }
        if (hasSleepReadPermission(context)) {
            executeSleepProviderQuery(call, context);
        } else {
            resolveSyncResult(call, "permission_denied", new JSArray(), null);
        }
    }

    private boolean hasSleepReadPermission(Context context) {
        if (ContextCompat.checkSelfPermission(context, SLEEP_READ_PERMISSION) == PackageManager.PERMISSION_GRANTED) {
            return true;
        }
        try {
            return getPermissionState("sleepRead") == PermissionState.GRANTED;
        } catch (Throwable ignored) {
            return false;
        }
    }

    @SuppressWarnings("deprecation")
    private static boolean isPackageInstalled(PackageManager pm, String packageName) {
        if (pm == null || packageName == null) return false;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0));
            } else {
                pm.getPackageInfo(packageName, 0);
            }
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private void executeSleepProviderQuery(PluginCall call, Context context) {
        ContentResolver resolver = context.getContentResolver();
        if (resolver == null) {
            resolveSyncResult(call, "no_records", new JSArray(), null);
            return;
        }

        Cursor cursor = null;
        try {
            try {
                cursor = resolver.query(SLEEP_RECORDS_URI, null, null, null, "startTime DESC");
            } catch (SecurityException se) {
                resolveSyncResult(call, "permission_denied", new JSArray(), se.getMessage());
                return;
            } catch (Throwable ignored) {
                cursor = resolver.query(SLEEP_RECORDS_URI, null, null, null, null);
            }

            if (cursor == null) {
                resolveSyncResult(call, "no_records", new JSArray(), null);
                return;
            }

            JSArray records = new JSArray();
            SimpleDateFormat dateFmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            SimpleDateFormat timeFmt = new SimpleDateFormat("HH:mm", Locale.US);
            TimeZone tz = TimeZone.getDefault();
            dateFmt.setTimeZone(tz);
            timeFmt.setTimeZone(tz);

            int idxId = cursor.getColumnIndex("_id");
            int idxStart = cursor.getColumnIndex("startTime");
            int idxTo = cursor.getColumnIndex("toTime");
            int idxLatestTo = cursor.getColumnIndex("latestToTime");
            int idxLength = cursor.getColumnIndex("length");
            int idxLenAdjust = cursor.getColumnIndex("lenAdjust");
            int idxRating = cursor.getColumnIndex("rating");
            int idxComment = cursor.getColumnIndex("comment");
            int idxCycles = cursor.getColumnIndex("cycles");
            int idxQuality = cursor.getColumnIndex("quality");
            int idxSnore = cursor.getColumnIndex("snore");
            int idxNoiseLevel = cursor.getColumnIndex("noiseLevel");
            int idxRecordData = cursor.getColumnIndex("recordData");
            int idxRecordNoiseData = cursor.getColumnIndex("recordNoiseData");
            int idxEvents = cursor.getColumnIndex("events");
            int idxEventLabels = cursor.getColumnIndex("eventLabels");

            int count = 0;
            while (cursor.moveToNext() && count < MAX_RECORDS_PULL) {
                long startMs = readCursorLong(cursor, idxStart, 0L);
                long toMs = readCursorLong(cursor, idxTo, 0L);
                long latestToMs = readCursorLong(cursor, idxLatestTo, 0L);
                long endMs = toMs > 0L ? toMs : latestToMs;
                long lengthVal = readCursorLong(cursor, idxLength, 0L);
                int lenAdjustMin = (int) Math.round(readCursorDouble(cursor, idxLenAdjust, 0.0));

                long durationMinutes = 0L;
                if (lengthVal > 1440L) {
                    durationMinutes = Math.round(lengthVal / 60000.0);
                } else if (lengthVal > 0L) {
                    durationMinutes = lengthVal;
                }
                if (durationMinutes <= 0L && startMs > 0L && endMs > startMs) {
                    durationMinutes = Math.round((endMs - startMs) / 60000.0);
                }
                if (durationMinutes <= 0L || durationMinutes > 1440L) {
                    continue;
                }

                if (endMs <= 0L && startMs > 0L) {
                    endMs = startMs + durationMinutes * 60000L;
                } else if (startMs <= 0L && endMs > 0L) {
                    startMs = endMs - durationMinutes * 60000L;
                }
                if (startMs <= 0L || endMs <= 0L) {
                    continue;
                }

                String wakeDate = dateFmt.format(new Date(endMs));
                String bedtime = timeFmt.format(new Date(startMs));
                String wakeTime = timeFmt.format(new Date(endMs));

                JSObject rec = new JSObject();
                String rowId = readCursorString(cursor, idxId);
                if (rowId != null && !rowId.isEmpty()) {
                    rec.put("_id", rowId);
                }
                rec.put("startTime", startMs);
                rec.put("toTime", toMs > 0L ? toMs : endMs);
                if (latestToMs > 0L) {
                    rec.put("latestToTime", latestToMs);
                }
                rec.put("length", lengthVal);
                rec.put("lenAdjust", lenAdjustMin);
                rec.put("date", wakeDate);
                rec.put("bedtime", bedtime);
                rec.put("wakeTime", wakeTime);
                rec.put("durationMinutes", (int) durationMinutes);
                rec.put("source", "sleep_as_android_provider");

                Double rating = readCursorNullableDouble(cursor, idxRating);
                if (rating != null && rating >= 0.0 && rating <= 10.0) {
                    rec.put("rating", Math.round(rating * 100.0) / 100.0);
                }

                String comment = readCursorString(cursor, idxComment);
                if (comment != null && !comment.trim().isEmpty()) {
                    rec.put("comment", comment.trim());
                }

                Double cycles = readCursorNullableDouble(cursor, idxCycles);
                if (cycles != null && cycles >= 0.0) {
                    rec.put("cycles", (int) Math.round(cycles));
                }

                Double quality = readCursorNullableDouble(cursor, idxQuality);
                if (quality != null && quality >= 0.0) {
                    int qualityPct = quality <= 1.0
                        ? (int) Math.round(quality * 100.0)
                        : (int) Math.min(100L, Math.round(quality));
                    rec.put("quality", quality);
                    rec.put("sleepQualityScore", qualityPct);
                }

                Double snore = readCursorNullableDouble(cursor, idxSnore);
                if (snore != null && snore >= 0.0) {
                    rec.put("snore", snore);
                    int snoreMinutes = snore > 180.0
                        ? (int) Math.round(snore / 60.0)
                        : (int) Math.round(snore);
                    rec.put("snoreMinutes", Math.min((int) durationMinutes, Math.max(0, snoreMinutes)));
                }

                Double noiseLevel = readCursorNullableDouble(cursor, idxNoiseLevel);
                if (noiseLevel != null && noiseLevel >= 0.0) {
                    double roundedNoise = Math.round(noiseLevel * 100.0) / 100.0;
                    rec.put("noiseLevel", roundedNoise);
                    rec.put("noiseAvg", roundedNoise);
                }

                String recordData = readCursorString(cursor, idxRecordData);
                if (recordData != null && !recordData.trim().isEmpty()) {
                    parseActigraphySummary(recordData, rec);
                }

                String recordNoiseData = readCursorString(cursor, idxRecordNoiseData);
                if (recordNoiseData != null && !recordNoiseData.trim().isEmpty() && !rec.has("noiseAvg")) {
                    double noiseMean = computeNumericMean(recordNoiseData);
                    if (noiseMean >= 0.0) {
                        rec.put("noiseAvg", Math.round(noiseMean * 100.0) / 100.0);
                    }
                }

                String eventsStr = readCursorString(cursor, idxEvents);
                String eventLabelsStr = readCursorString(cursor, idxEventLabels);
                parseEventsAndLabels(eventsStr, eventLabelsStr, rec, (int) durationMinutes);

                records.put(rec);
                count++;
            }

            resolveSyncResult(call, records.length() > 0 ? "ok" : "no_records", records, null);
        } catch (SecurityException se) {
            resolveSyncResult(call, "permission_denied", new JSArray(), se.getMessage());
        } catch (Throwable err) {
            resolveSyncResult(call, "no_records", new JSArray(), err.getMessage());
        } finally {
            if (cursor != null) {
                try {
                    cursor.close();
                } catch (Throwable ignored) {}
            }
        }
    }

    private static void resolveSyncResult(PluginCall call, String status, JSArray records, String errorMessage) {
        JSObject ret = new JSObject();
        ret.put("status", status);
        ret.put("records", records != null ? records : new JSArray());
        if (errorMessage != null && !errorMessage.trim().isEmpty()) {
            ret.put("error", errorMessage.trim());
        }
        call.resolve(ret);
    }

    private static String readCursorString(Cursor cursor, int idx) {
        if (idx < 0 || cursor.isNull(idx)) return null;
        try {
            int type = cursor.getType(idx);
            if (type == Cursor.FIELD_TYPE_BLOB) {
                byte[] blob = cursor.getBlob(idx);
                return blob != null ? new String(blob, StandardCharsets.UTF_8) : null;
            }
            if (type == Cursor.FIELD_TYPE_INTEGER) {
                return String.valueOf(cursor.getLong(idx));
            }
            if (type == Cursor.FIELD_TYPE_FLOAT) {
                return String.valueOf(cursor.getDouble(idx));
            }
            return cursor.getString(idx);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static long readCursorLong(Cursor cursor, int idx, long fallback) {
        if (idx < 0 || cursor.isNull(idx)) return fallback;
        try {
            int type = cursor.getType(idx);
            if (type == Cursor.FIELD_TYPE_INTEGER) return cursor.getLong(idx);
            if (type == Cursor.FIELD_TYPE_FLOAT) return Math.round(cursor.getDouble(idx));
            if (type == Cursor.FIELD_TYPE_STRING) {
                String s = cursor.getString(idx);
                if (s != null && !s.trim().isEmpty()) {
                    return Math.round(Double.parseDouble(s.trim()));
                }
            }
        } catch (Throwable ignored) {}
        return fallback;
    }

    private static double readCursorDouble(Cursor cursor, int idx, double fallback) {
        Double val = readCursorNullableDouble(cursor, idx);
        return val != null ? val : fallback;
    }

    private static Double readCursorNullableDouble(Cursor cursor, int idx) {
        if (idx < 0 || cursor.isNull(idx)) return null;
        try {
            int type = cursor.getType(idx);
            if (type == Cursor.FIELD_TYPE_FLOAT) return cursor.getDouble(idx);
            if (type == Cursor.FIELD_TYPE_INTEGER) return (double) cursor.getLong(idx);
            if (type == Cursor.FIELD_TYPE_STRING) {
                String s = cursor.getString(idx);
                if (s != null && !s.trim().isEmpty()) {
                    return Double.parseDouble(s.trim().replace(",", "."));
                }
            }
        } catch (Throwable ignored) {}
        return null;
    }

    private static List<Double> extractNumericSamples(String raw) {
        List<Double> samples = new ArrayList<>();
        if (raw == null || raw.trim().isEmpty()) return samples;
        Matcher m = NUMBER_PATTERN.matcher(raw);
        while (m.find()) {
            try {
                double v = Double.parseDouble(m.group());
                if (!Double.isNaN(v) && !Double.isInfinite(v)) {
                    samples.add(v);
                }
            } catch (Throwable ignored) {}
        }
        return samples;
    }

    private static double computeNumericMean(String raw) {
        List<Double> samples = extractNumericSamples(raw);
        if (samples.isEmpty()) return -1.0;
        double sum = 0.0;
        for (double v : samples) {
            sum += v;
        }
        return sum / samples.size();
    }

    private static void parseActigraphySummary(String recordData, JSObject out) {
        List<Double> samples = extractNumericSamples(recordData);
        if (samples.isEmpty()) return;

        double sum = 0.0;
        double max = 0.0;
        for (double v : samples) {
            double abs = Math.max(0.0, v);
            sum += abs;
            if (abs > max) max = abs;
        }
        double avg = sum / samples.size();
        double calmThreshold = max <= 1.5 ? 0.25 : (max <= 20.0 ? 1.0 : 10.0);
        int calmCount = 0;
        for (double v : samples) {
            if (Math.max(0.0, v) <= calmThreshold) {
                calmCount++;
            }
        }
        int calmPct = (int) Math.round((calmCount * 100.0) / samples.size());
        out.put("actigraphyAvg", Math.round(avg * 100.0) / 100.0);
        out.put("calmSleepPct", Math.max(0, Math.min(100, calmPct)));
    }

    private static void parseEventsAndLabels(
        String eventsStr,
        String eventLabelsStr,
        JSObject out,
        int totalDurationMinutes
    ) {
        String combined = (eventsStr != null ? eventsStr : "") + "\n" + (eventLabelsStr != null ? eventLabelsStr : "");
        if (combined.trim().isEmpty()) return;

        // 1. HR(...)
        List<Double> hrs = new ArrayList<>();
        Matcher hrMatcher = HR_PATTERN.matcher(combined);
        while (hrMatcher.find()) {
            try {
                double bpm = Double.parseDouble(hrMatcher.group(1));
                if (bpm >= 30.0 && bpm <= 220.0) {
                    hrs.add(bpm);
                }
            } catch (Throwable ignored) {}
        }
        if (!hrs.isEmpty()) {
            double sum = 0.0;
            double min = hrs.get(0);
            double max = hrs.get(0);
            for (double v : hrs) {
                sum += v;
                if (v < min) min = v;
                if (v > max) max = v;
            }
            out.put("heartRateAvg", (int) Math.round(sum / hrs.size()));
            out.put("heartRateMin", (int) Math.round(min));
            out.put("heartRateMax", (int) Math.round(max));
        }

        // 2. RR(...)
        List<Double> rrs = new ArrayList<>();
        Matcher rrMatcher = RR_PATTERN.matcher(combined);
        while (rrMatcher.find()) {
            try {
                double rpm = Double.parseDouble(rrMatcher.group(1));
                if (rpm >= 4.0 && rpm <= 60.0) {
                    rrs.add(rpm);
                }
            } catch (Throwable ignored) {}
        }
        if (!rrs.isEmpty()) {
            double sum = 0.0;
            for (double v : rrs) sum += v;
            out.put("respiratoryRateAvg", Math.round((sum / rrs.size()) * 10.0) / 10.0);
        }

        // 3. SPO2(...)
        List<Double> spo2s = new ArrayList<>();
        Matcher spo2Matcher = SPO2_PATTERN.matcher(combined);
        while (spo2Matcher.find()) {
            try {
                double pct = Double.parseDouble(spo2Matcher.group(1));
                if (pct >= 60.0 && pct <= 100.0) {
                    spo2s.add(pct);
                }
            } catch (Throwable ignored) {}
        }
        if (!spo2s.isEmpty()) {
            double sum = 0.0;
            for (double v : spo2s) sum += v;
            out.put("spo2Avg", Math.round((sum / spo2s.size()) * 10.0) / 10.0);
        }

        // 4. Sleep Phases: DEEP_START/END, LIGHT_START/END, REM_START/END, AWAKE_START/END
        double deepMin = 0.0;
        double lightMin = 0.0;
        double remMin = 0.0;
        double awakeMin = 0.0;

        long deepStart = -1L;
        long lightStart = -1L;
        long remStart = -1L;
        long awakeStart = -1L;

        // First try embedded timestamps on tokens (e.g. DEEP_START-1700000000000)
        boolean foundEmbeddedTimestamps = false;
        Matcher phaseMatcher = PHASE_TOKEN_PATTERN.matcher(combined);
        while (phaseMatcher.find()) {
            String tsStr = phaseMatcher.group(3);
            if (tsStr == null || tsStr.isEmpty()) continue;
            long tsMs = normalizeEpochMs(Long.parseLong(tsStr));
            if (tsMs <= 0L) continue;
            foundEmbeddedTimestamps = true;
            String phase = phaseMatcher.group(1).toUpperCase(Locale.US);
            String edge = phaseMatcher.group(2).toUpperCase(Locale.US);
            if ("DEEP".equals(phase)) {
                if ("START".equals(edge)) deepStart = tsMs;
                else if (deepStart > 0L && tsMs > deepStart) {
                    deepMin += (tsMs - deepStart) / 60000.0;
                    deepStart = -1L;
                }
            } else if ("LIGHT".equals(phase)) {
                if ("START".equals(edge)) lightStart = tsMs;
                else if (lightStart > 0L && tsMs > lightStart) {
                    lightMin += (tsMs - lightStart) / 60000.0;
                    lightStart = -1L;
                }
            } else if ("REM".equals(phase)) {
                if ("START".equals(edge)) remStart = tsMs;
                else if (remStart > 0L && tsMs > remStart) {
                    remMin += (tsMs - remStart) / 60000.0;
                    remStart = -1L;
                }
            } else if ("AWAKE".equals(phase)) {
                if ("START".equals(edge)) awakeStart = tsMs;
                else if (awakeStart > 0L && tsMs > awakeStart) {
                    awakeMin += (tsMs - awakeStart) / 60000.0;
                    awakeStart = -1L;
                }
            }
        }

        // Second fallback: parallel events (timestamps) and eventLabels arrays
        if (!foundEmbeddedTimestamps && eventsStr != null && eventLabelsStr != null) {
            List<Double> timestamps = extractNumericSamples(eventsStr);
            String[] labels = splitEventLabelTokens(eventLabelsStr);
            if (timestamps.size() == labels.length && !labels.isEmpty()) {
                for (int i = 0; i < labels.length; i++) {
                    String lbl = labels[i].trim().toUpperCase(Locale.US);
                    long tsMs = normalizeEpochMs(Math.round(timestamps.get(i)));
                    if (tsMs <= 0L) continue;
                    if (lbl.contains("DEEP_START")) deepStart = tsMs;
                    else if (lbl.contains("DEEP_END") && deepStart > 0L && tsMs > deepStart) {
                        deepMin += (tsMs - deepStart) / 60000.0;
                        deepStart = -1L;
                    } else if (lbl.contains("LIGHT_START")) lightStart = tsMs;
                    else if (lbl.contains("LIGHT_END") && lightStart > 0L && tsMs > lightStart) {
                        lightMin += (tsMs - lightStart) / 60000.0;
                        lightStart = -1L;
                    } else if (lbl.contains("REM_START")) remStart = tsMs;
                    else if (lbl.contains("REM_END") && remStart > 0L && tsMs > remStart) {
                        remMin += (tsMs - remStart) / 60000.0;
                        remStart = -1L;
                    } else if (lbl.contains("AWAKE_START")) awakeStart = tsMs;
                    else if (lbl.contains("AWAKE_END") && awakeStart > 0L && tsMs > awakeStart) {
                        awakeMin += (tsMs - awakeStart) / 60000.0;
                        awakeStart = -1L;
                    }
                }
            }
        }

        if (deepMin > 0.0) out.put("deepSleepMinutes", Math.min(totalDurationMinutes, (int) Math.round(deepMin)));
        if (lightMin > 0.0) out.put("lightSleepMinutes", Math.min(totalDurationMinutes, (int) Math.round(lightMin)));
        if (remMin > 0.0) out.put("remSleepMinutes", Math.min(totalDurationMinutes, (int) Math.round(remMin)));
        if (awakeMin > 0.0) out.put("awakeMinutes", Math.min(totalDurationMinutes, (int) Math.round(awakeMin)));
    }

    private static long normalizeEpochMs(long raw) {
        if (raw <= 0L) return -1L;
        if (raw < 100_000_000_000L) {
            return raw * 1000L;
        }
        return raw;
    }

    private static String[] splitEventLabelTokens(String raw) {
        String cleaned = raw.trim();
        if (cleaned.startsWith("[") && cleaned.endsWith("]")) {
            cleaned = cleaned.substring(1, cleaned.length() - 1);
        }
        if (cleaned.isEmpty()) return new String[0];
        String[] parts = cleaned.split("[,;\\n|]+");
        for (int i = 0; i < parts.length; i++) {
            parts[i] = parts[i].replaceAll("^\"+|\"+$", "").trim();
        }
        return parts;
    }
}
