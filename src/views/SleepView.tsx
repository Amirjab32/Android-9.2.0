import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  FileSpreadsheet,
  HeartPulse,
  Moon,
  RefreshCw,
  Smartphone,
  Trash2,
  Upload,
  Wind,
} from "lucide-react";
import { confirmAndDelete } from "@/lib/store";
import { useThemeStyles } from "@/lib/useThemeStyles";
import { addDays, getGregorianToday, toPersianDigits, toShamsiShort } from "@/lib/shamsi";
import {
  DailyMorningCheckIn,
  SLEEP_DATA_UPDATED_EVENT,
  SleepDailyCheckInStore,
  SleepLog,
  SleepStore,
  computeSleepExperimentCorrelation,
  findImportedSleepLogForDate,
  formatSleepDurationCompact,
  formatSleepDurationPersian,
  parseAutomateSleepPayload,
  parseSleepAsAndroidCsv,
} from "@/lib/sleepTracking";
import {
  SleepAsAndroidNativeSyncResult,
  syncFromSleepAsAndroidNative,
} from "@/lib/sleepBridgeNative";
import ReactionTimeTest, { ReactionTimeTestResult } from "@/components/sleep/ReactionTimeTest";

const SOURCE_LABELS: Record<SleepLog["source"], string> = {
  manual: "ثبت قدیمی",
  sleep_as_android_provider: "Sleep as Android",
  sleep_as_android_csv: "CSV Sleep as Android",
  automate: "Automate (Sleep as Android)",
  health_connect: "Health Connect",
};

const LATENCY_PRESETS = [5, 10, 15, 20, 30, 45];

export default function SleepView() {
  const { isDark, fg, fgMuted, cardBg, inputBg } = useThemeStyles();
  const hairline = isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.09)";
  const surfaceBg = isDark ? "#111114" : cardBg;
  const subSurfaceBg = isDark ? "rgba(255,255,255,0.025)" : "rgba(15,23,42,0.025)";

  const [logs, setLogs] = useState<SleepLog[]>(() => SleepStore.list());
  const [pendingCheckIns, setPendingCheckIns] = useState<DailyMorningCheckIn[]>(() =>
    SleepDailyCheckInStore.list()
  );
  const [selectedDate, setSelectedDate] = useState<string>(() => getGregorianToday());

  // Daily manual metrics NOT present in Sleep as Android
  const [sleepLatencyInput, setSleepLatencyInput] = useState<string>("");
  const [morningAlertness, setMorningAlertness] = useState<number>(7);
  const [noteText, setNoteText] = useState<string>("");
  const [pvtDraft, setPvtDraft] = useState<ReactionTimeTestResult | null>(null);

  // 1-Click native pull & Sleep as Android CSV/Automate import state
  const [isSyncingNative, setIsSyncingNative] = useState<boolean>(false);
  const [showCsvFallback, setShowCsvFallback] = useState<boolean>(false);
  const [rawImportText, setRawImportText] = useState<string>("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshAll = useCallback(() => {
    setLogs(SleepStore.list());
    setPendingCheckIns(SleepDailyCheckInStore.list());
  }, []);

  useEffect(() => {
    window.addEventListener(SLEEP_DATA_UPDATED_EVENT, refreshAll);
    window.addEventListener("focusflow-data-changed", refreshAll);
    window.addEventListener("focusflow-db-synced", refreshAll);
    return () => {
      window.removeEventListener(SLEEP_DATA_UPDATED_EVENT, refreshAll);
      window.removeEventListener("focusflow-data-changed", refreshAll);
      window.removeEventListener("focusflow-db-synced", refreshAll);
    };
  }, [refreshAll]);

  const importedNightForDate = useMemo(
    () => findImportedSleepLogForDate(logs, selectedDate),
    [logs, selectedDate]
  );

  const pendingCheckInForDate = useMemo(
    () => pendingCheckIns.find((c) => c.date === selectedDate) || null,
    [pendingCheckIns, selectedDate]
  );

  // Hydrate daily manual fields when switching date or when Sleep as Android / pending state changes
  useEffect(() => {
    if (importedNightForDate) {
      setMorningAlertness(importedNightForDate.morningAlertness);
      setSleepLatencyInput(
        importedNightForDate.sleepLatencyMinutes !== undefined
          ? String(importedNightForDate.sleepLatencyMinutes)
          : ""
      );
      setNoteText("");
      setPvtDraft(null);
    } else if (pendingCheckInForDate) {
      setMorningAlertness(pendingCheckInForDate.morningAlertness);
      setSleepLatencyInput(
        pendingCheckInForDate.sleepLatencyMinutes !== undefined
          ? String(pendingCheckInForDate.sleepLatencyMinutes)
          : ""
      );
      setNoteText("");
      setPvtDraft(null);
    } else {
      setSleepLatencyInput("");
      setMorningAlertness(7);
      setNoteText("");
      setPvtDraft(null);
    }
  }, [selectedDate, importedNightForDate?.id, pendingCheckInForDate?.id]);

  const correlation = useMemo(() => computeSleepExperimentCorrelation({ logs }), [logs]);

  const handleNativeOneClickSync = async () => {
    if (isSyncingNative) return;
    setIsSyncingNative(true);
    setFeedback(null);
    try {
      const res: SleepAsAndroidNativeSyncResult = await syncFromSleepAsAndroidNative();
      refreshAll();
      if (res.status === "ok") {
        setFeedback({
          ok: true,
          text: `${toPersianDigits(res.pulledCount)} شب از Sleep as Android خوانده شد (${toPersianDigits(res.added)} جدید، ${toPersianDigits(res.updated)} به‌روزرسانی).`,
        });
      } else if (res.status === "permission_denied") {
        setFeedback({
          ok: false,
          text: "دسترسی خواندن داده‌های Sleep as Android رد شد. از تنظیمات اندروید مجوز com.urbandroid.sleep.READ را فعال کنید.",
        });
      } else if (res.status === "app_not_installed") {
        setFeedback({
          ok: false,
          text: "اپلیکیشن Sleep as Android روی این دستگاه نصب نیست. می‌توانید از بخش ایمپورت CSV خروجی Sleep as Android استفاده کنید.",
        });
      } else if (res.status === "web_runtime") {
        setFeedback({
          ok: false,
          text: "دریافت مستقیم فقط روی نسخه اندروید فعال است؛ در نسخه وب می‌توانید فایل CSV خروجی Sleep as Android را وارد کنید.",
        });
        setShowCsvFallback(true);
      } else if (res.status === "no_records") {
        setFeedback({
          ok: false,
          text: "هیچ رکورد خوابی در دیتابیس Sleep as Android پیدا نشد.",
        });
      } else {
        setFeedback({
          ok: false,
          text: res.error || "خطا در خواندن داده‌ها از Sleep as Android.",
        });
      }
    } finally {
      setIsSyncingNative(false);
    }
  };

  const parseLatencyMinutes = (): { valid: boolean; value: number | undefined } => {
    const trimmed = sleepLatencyInput.trim();
    if (!trimmed) return { valid: true, value: undefined };
    const english = trimmed.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
    const val = Math.round(Number(english));
    if (!Number.isFinite(val) || val < 0 || val > 360) {
      return { valid: false, value: undefined };
    }
    return { valid: true, value: val };
  };

  const handleSaveDailyCheckIn = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedLatency = parseLatencyMinutes();
    if (!parsedLatency.valid) {
      setFeedback({
        ok: false,
        text: "مدت زمان تا به خواب رفتن باید عددی بین ۰ تا ۳۶۰ دقیقه باشد.",
      });
      return;
    }

    const res = SleepStore.saveDailyCheckIn({
      date: selectedDate,
      sleepLatencyMinutes: parsedLatency.value ?? null,
      morningAlertness,
      reactionTimeAvgMs: pvtDraft?.avgMs,
      reactionTimeBestMs: pvtDraft?.bestMs,
      reactionTimeLapses: pvtDraft?.lapses,
      note: noteText.trim() || undefined,
    });

    if (!res) {
      setFeedback({ ok: false, text: "ذخیره اطلاعات روزانه با خطا مواجه شد." });
      return;
    }

    refreshAll();
    setNoteText("");
    if (res.status === "merged") {
      setFeedback({
        ok: true,
        text: `معیارهای روزانه (${toShamsiShort(res.log.date)}) روی رکورد Sleep as Android ذخیره شد.`,
      });
    } else {
      setFeedback({
        ok: true,
        text: `اطلاعات روزانه ${toShamsiShort(res.checkIn.date)} ذخیره شد و به‌محض دریافت از Sleep as Android روی رکورد خواب ادغام می‌شود.`,
      });
    }
  };

  const handleReactionTestComplete = useCallback(
    (result: ReactionTimeTestResult) => {
      setPvtDraft(result);
      const parsedLatency = parseLatencyMinutes();
      const res = SleepStore.saveDailyCheckIn({
        date: selectedDate,
        sleepLatencyMinutes: parsedLatency.valid ? parsedLatency.value : undefined,
        morningAlertness,
        reactionTimeAvgMs: result.avgMs,
        reactionTimeBestMs: result.bestMs,
        reactionTimeLapses: result.lapses,
      });

      if (res) {
        refreshAll();
        setFeedback({
          ok: true,
          text:
            res.status === "merged"
              ? `نتیجه تاخیر واکنش صبحگاهی (${toPersianDigits(result.avgMs)} میلی‌ثانیه) روی رکورد Sleep as Android ذخیره شد.`
              : `نتیجه تاخیر واکنش صبحگاهی (${toPersianDigits(result.avgMs)} میلی‌ثانیه) برای ${toShamsiShort(selectedDate)} در انتظار همگام‌سازی Sleep as Android ذخیره شد.`,
        });
      }
    },
    [morningAlertness, refreshAll, selectedDate, sleepLatencyInput]
  );

  const handleImportPayload = () => {
    const raw = rawImportText.trim();
    if (!raw) {
      setFeedback({ ok: false, text: "ابتدا فایل CSV یا متن خروجی Sleep as Android را انتخاب یا جای‌گذاری کنید." });
      return;
    }

    const trimmedStart = raw.replace(/^\uFEFF/, "").trim();
    let parsedRes =
      trimmedStart.startsWith("{") ||
      trimmedStart.startsWith("[") ||
      (!trimmedStart.includes("\n") && trimmedStart.includes("=") && !trimmedStart.includes(","))
        ? parseAutomateSleepPayload(trimmedStart)
        : parseSleepAsAndroidCsv(trimmedStart);

    if (parsedRes.logs.length === 0) {
      const alt =
        trimmedStart.startsWith("{") || trimmedStart.startsWith("[")
          ? parseSleepAsAndroidCsv(trimmedStart)
          : parseAutomateSleepPayload(trimmedStart);
      if (alt.logs.length > 0) {
        parsedRes = alt;
      }
    }

    if (parsedRes.logs.length === 0) {
      setFeedback({
        ok: false,
        text: parsedRes.errors[0] || "هیچ ردیف خواب معتبری در ورودی پیدا نشد.",
      });
      return;
    }

    const result = SleepStore.importLogs(parsedRes.logs);
    refreshAll();
    setRawImportText("");
    setFeedback({
      ok: true,
      text: `${toPersianDigits(result.added)} شب جدید و ${toPersianDigits(result.updated)} شب از Sleep as Android به‌روزرسانی شد (${toPersianDigits(result.skipped)} تکراری بدون تغییر).`,
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setRawImportText(reader.result);
        setFeedback(null);
      }
    };
    reader.readAsText(file, "utf-8");
    e.target.value = "";
  };

  const handleDeleteLog = (log: SleepLog) => {
    confirmAndDelete(
      `رکورد خواب ${toShamsiShort(log.date)} (${toPersianDigits(log.bedtime)})`,
      () => {
        SleepStore.delete(log.id);
        refreshAll();
      }
    );
  };

  const handleDeletePendingCheckIn = (checkIn: DailyMorningCheckIn) => {
    confirmAndDelete(
      `اطلاعات روزانه در انتظار همگام‌سازی ${toShamsiShort(checkIn.date)}`,
      () => {
        SleepDailyCheckInStore.deleteByDate(checkIn.date);
        refreshAll();
      }
    );
  };

  const savedPvtForDate = importedNightForDate
    ? {
        avgMs: importedNightForDate.reactionTimeAvgMs,
        bestMs: importedNightForDate.reactionTimeBestMs,
        lapses: importedNightForDate.reactionTimeLapses,
      }
    : pendingCheckInForDate
      ? {
          avgMs: pendingCheckInForDate.reactionTimeAvgMs,
          bestMs: pendingCheckInForDate.reactionTimeBestMs,
          lapses: pendingCheckInForDate.reactionTimeLapses,
        }
      : pvtDraft;

  return (
    <div dir="rtl" className="space-y-6 pb-8">
      {/* Top Action Header */}
      <section
        className="rounded-2xl border p-4 sm:p-5 space-y-4"
        style={{ backgroundColor: surfaceBg, borderColor: hairline }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-xl bg-indigo-500/12 border border-indigo-500/25 flex items-center justify-center shrink-0">
                <Moon className="h-4.5 w-4.5 text-indigo-400" />
              </div>
              <h1 className="text-lg sm:text-xl font-extrabold tracking-tight" style={{ color: fg }}>
                خواب، ریکاوری و چک‌این روزانه
              </h1>
            </div>
            <p className="text-xs leading-relaxed" style={{ color: fgMuted }}>
              ورود ساعت و داده‌های خواب فقط از Sleep as Android · ثبت دستی موارد خارج از Sleep as Android (دیلی واکنش صبحگاهی، دیوریشن به خواب رفتن و امتیاز سرحالی روز)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleNativeOneClickSync()}
              disabled={isSyncingNative}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 px-4 py-2.5 text-xs font-bold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${isSyncingNative ? "animate-spin" : ""}`} />
              <span>
                {isSyncingNative
                  ? "در حال دریافت..."
                  : "دریافت خودکار از Sleep as Android"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowCsvFallback((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-medium hover:bg-white/5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              style={{ borderColor: hairline, backgroundColor: subSurfaceBg, color: fgMuted }}
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-indigo-400" />
              <span>ایمپورت خروجی Sleep as Android</span>
              {showCsvFallback ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
              feedback.ok
                ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-400"
                : "bg-rose-500/10 border-rose-500/35 text-rose-400"
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Secondary Collapsible Sleep as Android CSV / Automate Import */}
        {showCsvFallback && (
          <div
            className="rounded-xl border p-3.5 space-y-2.5"
            style={{ borderColor: hairline, backgroundColor: subSurfaceBg }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold" style={{ color: fg }}>
                ایمپورت فایل یا متن خروجی Sleep as Android (CSV چندخطی و تک‌خطی) یا پل Automate
              </span>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.txt,.json,text/csv,application/json"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-white/5 cursor-pointer whitespace-nowrap shrink-0"
                  style={{ borderColor: hairline, color: fg }}
                >
                  <Upload className="h-3.5 w-3.5 text-indigo-400" />
                  <span>انتخاب فایل CSV</span>
                </button>
              </div>
            </div>

            <textarea
              dir="ltr"
              rows={4}
              value={rawImportText}
              onChange={(e) => setRawImportText(e.target.value)}
              placeholder='Id,Tz,From,To,Sched,Hours,Rating,Comment,Framerate,Snore,Noise,Cycles,DeepSleep,LenAdjust,Geo,... یا JSON'
              className="w-full rounded-xl border p-2.5 text-[11px] font-mono focus:outline-none focus:border-indigo-500"
              style={{ backgroundColor: inputBg, borderColor: hairline, color: fg }}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: fgMuted }}>
                <Smartphone className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                <span>تمام پردازش سنسورها (ضربان قلب، تنفس، اکتیوگرافی، مراحل خواب) کاملاً آفلاین انجام می‌شود.</span>
              </div>

              <button
                type="button"
                onClick={handleImportPayload}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 text-xs font-bold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Check className="h-3.5 w-3.5" />
                <span>پردازش و ذخیره</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* RTL First Column: Daily Manual Check-In (Non-Sleep-as-Android Fields Only) */}
        <section
          className="lg:col-span-5 rounded-2xl border p-4 sm:p-5 space-y-4"
          style={{ backgroundColor: surfaceBg, borderColor: hairline }}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: fg }}>
              <Clock className="h-4 w-4 text-indigo-400" />
              <span>ثبت دستی معیارهای خارج از Sleep as Android</span>
            </h2>
            <button
              type="button"
              onClick={() => setSelectedDate(getGregorianToday())}
              className="text-[11px] font-medium text-indigo-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              امروز
            </button>
          </div>

          {/* Date Selector */}
          <div
            className="rounded-xl border px-3 py-2 flex items-center justify-between gap-2"
            style={{ borderColor: hairline, backgroundColor: subSurfaceBg }}
          >
            <span className="text-xs font-medium" style={{ color: fgMuted }}>
              تاریخ بیداری:
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedDate((d) => addDays(d, 1))}
                className="p-1 rounded-md border hover:bg-white/5 cursor-pointer"
                style={{ borderColor: hairline, color: fgMuted }}
                aria-label="روز بعد"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <span className="text-xs font-bold font-mono tabular-nums px-2" style={{ color: fg }}>
                {toShamsiShort(selectedDate)} ({selectedDate})
              </span>
              <button
                type="button"
                onClick={() => setSelectedDate((d) => addDays(d, -1))}
                className="p-1 rounded-md border hover:bg-white/5 cursor-pointer"
                style={{ borderColor: hairline, color: fgMuted }}
                aria-label="روز قبل"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Read-only Sleep as Android Status Block */}
          {importedNightForDate ? (
            <div className="rounded-xl border border-indigo-500/35 bg-indigo-500/8 p-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-indigo-400">
                  داده خواب از {SOURCE_LABELS[importedNightForDate.source]}
                </span>
                <span
                  className={`text-[11px] font-semibold ${
                    importedNightForDate.experimentGroup === "6h"
                      ? "text-amber-400"
                      : importedNightForDate.experimentGroup === "7h"
                        ? "text-emerald-400"
                        : "text-zinc-400"
                  }`}
                >
                  {importedNightForDate.experimentGroup === "6h"
                    ? "گروه ۶ ساعته"
                    : importedNightForDate.experimentGroup === "7h"
                      ? "گروه ۷ ساعته"
                      : "گروه سایر"}
                </span>
              </div>
              <div className="text-xs font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1" style={{ color: fg }}>
                <span dir="ltr">
                  {toPersianDigits(importedNightForDate.bedtime)} →{" "}
                  {toPersianDigits(importedNightForDate.wakeTime)}
                </span>
                <span style={{ color: fgMuted }}>·</span>
                <span className="font-bold">
                  {formatSleepDurationPersian(importedNightForDate.durationMinutes)}
                </span>
              </div>
              {importedNightForDate.note && (
                <p className="text-[11px] leading-relaxed" style={{ color: fgMuted }}>
                  یادداشت ثبت‌شده: {importedNightForDate.note}
                </p>
              )}
              <p className="text-[11px]" style={{ color: fgMuted }}>
                زمان و مدت خواب فقط از Sleep as Android خوانده می‌شود.
              </p>
            </div>
          ) : (
            <div
              className="rounded-xl border p-3 space-y-2"
              style={{ borderColor: hairline, backgroundColor: subSurfaceBg }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="text-xs font-semibold" style={{ color: fg }}>
                    رکورد خواب این تاریخ هنوز از Sleep as Android وارد نشده است
                  </p>
                  <p className="text-[11px] leading-relaxed" style={{ color: fgMuted }}>
                    ورود ساعت و مدت خواب دستی غیرفعال است. می‌توانید همین الان معیارهای روزانه را ثبت کنید تا به‌محض همگام‌سازی Sleep as Android خودکار به شب این تاریخ وصل شوند.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => void handleNativeOneClickSync()}
                  disabled={isSyncingNative}
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-400 hover:underline cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`h-3 w-3 ${isSyncingNative ? "animate-spin" : ""}`} />
                  <span>دریافت از Sleep as Android</span>
                </button>

                {pendingCheckInForDate && (
                  <div className="inline-flex items-center gap-1.5 text-[11px] text-amber-400">
                    <span>چک‌این در انتظار ادغام</span>
                    <button
                      type="button"
                      onClick={() => handleDeletePendingCheckIn(pendingCheckInForDate)}
                      aria-label={`حذف چک‌این در انتظار ${toShamsiShort(pendingCheckInForDate.date)}`}
                      className="p-1 rounded hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400 transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 1. Morning Reaction Time Test (PVT / دیلی صبحگاه) */}
          <ReactionTimeTest
            key={selectedDate}
            savedResult={savedPvtForDate}
            onComplete={handleReactionTestComplete}
          />

          <form onSubmit={handleSaveDailyCheckIn} className="space-y-4">
            {/* 2. Sleep Onset Latency Duration (دیوریشن به خواب رفتن) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-semibold" style={{ color: fg }}>
                  دیوریشن به خواب رفتن (دقیقه)
                </label>
                <span className="text-[11px]" style={{ color: fgMuted }}>
                  فاصله دراز کشیدن تا به خواب رفتن
                </span>
              </div>
              <input
                type="number"
                min={0}
                max={360}
                dir="ltr"
                value={sleepLatencyInput}
                onChange={(e) => setSleepLatencyInput(e.target.value)}
                placeholder="مثلاً 15"
                className="w-full rounded-xl border px-3 py-2 text-sm font-mono tabular-nums text-center focus:outline-none focus:border-indigo-500"
                style={{ backgroundColor: inputBg, borderColor: hairline, color: fg }}
              />
              <div className="flex flex-wrap gap-1.5">
                {LATENCY_PRESETS.map((mins) => {
                  const active = sleepLatencyInput.trim() === String(mins);
                  return (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setSleepLatencyInput(String(mins))}
                      className="px-2.5 py-1 rounded-lg border text-[11px] font-mono tabular-nums hover:bg-white/5 cursor-pointer"
                      style={{
                        borderColor: active ? "#6366f1" : hairline,
                        color: active ? "#818cf8" : fgMuted,
                      }}
                    >
                      {toPersianDigits(mins)} دقیقه
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. Daily Alertness Score 1..10 (امتیاز سرحالی روز) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold" style={{ color: fg }}>
                  امتیاز سرحالی روز (۱ تا ۱۰)
                </span>
                <span className="font-mono tabular-nums font-bold text-indigo-400">
                  {toPersianDigits(morningAlertness)} از ۱۰
                </span>
              </div>
              <div className="grid grid-cols-10 gap-1" dir="ltr">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((val) => {
                  const active = morningAlertness === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setMorningAlertness(val)}
                      className={`py-2 rounded-lg border text-xs font-mono tabular-nums font-bold transition-colors cursor-pointer ${
                        active
                          ? "bg-indigo-600 border-indigo-500 text-white"
                          : "hover:bg-white/5"
                      }`}
                      style={active ? undefined : { borderColor: hairline, color: fgMuted }}
                    >
                      {toPersianDigits(val)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4. Optional Daily Note */}
            <div className="space-y-1">
              <label className="block text-[11px] font-medium" style={{ color: fgMuted }}>
                یادداشت کوتاه روزانه (اختیاری)
              </label>
              <input
                type="text"
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="کافئین دیرهنگام، بیداری راحت، خستگی صبح..."
                className="w-full rounded-xl border px-3 py-2 text-xs focus:outline-none focus:border-indigo-500"
                style={{ backgroundColor: inputBg, borderColor: hairline, color: fg }}
              />
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2.5 text-xs font-bold text-white transition-colors cursor-pointer"
            >
              <Check className="h-4 w-4" />
              <span>
                {importedNightForDate
                  ? "ثبت معیارهای روزانه روی رکورد Sleep as Android"
                  : "ثبت معیارهای روزانه (در انتظار Sleep as Android)"}
              </span>
            </button>
          </form>
        </section>

        {/* Analytics & Night History Ledger */}
        <section className="lg:col-span-7 space-y-5">
          {/* 28-Day 6h vs 7h Comparison */}
          <div
            className="rounded-2xl border p-4 sm:p-5 space-y-3.5"
            style={{ backgroundColor: surfaceBg, borderColor: hairline }}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: fg }}>
                <Activity className="h-4 w-4 text-indigo-400" />
                <span>مقایسه ۲۸ روزه: خواب ۶ ساعته در برابر ۷ ساعته</span>
              </h2>
              <span className="text-xs font-mono tabular-nums" style={{ color: fgMuted }}>
                {toPersianDigits(correlation.windowLogsCount)} شب
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* 6h Group */}
              <div
                className="rounded-xl border p-3.5 space-y-2"
                style={{ borderColor: hairline, backgroundColor: subSurfaceBg }}
              >
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-amber-400">گروه ۶ ساعته (&le; ۶.۵ ساعت)</span>
                  <span className="font-mono tabular-nums" style={{ color: fg }}>
                    {toPersianDigits(correlation.group6h.nights)} شب
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-y-1.5 text-[11px] font-mono tabular-nums" style={{ color: fgMuted }}>
                  <span>
                    میانگین خواب:{" "}
                    <strong style={{ color: fg }}>
                      {correlation.group6h.nights > 0
                        ? toPersianDigits(
                            formatSleepDurationCompact(correlation.group6h.avgDurationMinutes)
                          )
                        : "—"}
                    </strong>
                  </span>
                  <span>
                    سرحالی:{" "}
                    <strong style={{ color: fg }}>
                      {correlation.group6h.nights > 0
                        ? `${toPersianDigits(correlation.group6h.avgAlertness)}/۱۰`
                        : "—"}
                    </strong>
                  </span>
                  <span>
                    مطالعه اصلی:{" "}
                    <strong style={{ color: fg }}>
                      {toPersianDigits(correlation.group6h.avgActualMain)}د
                    </strong>
                  </span>
                  <span>
                    تحقق پلنر:{" "}
                    <strong style={{ color: fg }}>
                      {correlation.group6h.avgAdherencePct !== null
                        ? `${toPersianDigits(correlation.group6h.avgAdherencePct)}٪`
                        : "—"}
                    </strong>
                  </span>
                </div>
              </div>

              {/* 7h Group */}
              <div
                className="rounded-xl border p-3.5 space-y-2"
                style={{ borderColor: hairline, backgroundColor: subSurfaceBg }}
              >
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-emerald-400">گروه ۷ ساعته (&gt; ۶.۵ تا ۸ ساعت)</span>
                  <span className="font-mono tabular-nums" style={{ color: fg }}>
                    {toPersianDigits(correlation.group7h.nights)} شب
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-y-1.5 text-[11px] font-mono tabular-nums" style={{ color: fgMuted }}>
                  <span>
                    میانگین خواب:{" "}
                    <strong style={{ color: fg }}>
                      {correlation.group7h.nights > 0
                        ? toPersianDigits(
                            formatSleepDurationCompact(correlation.group7h.avgDurationMinutes)
                          )
                        : "—"}
                    </strong>
                  </span>
                  <span>
                    سرحالی:{" "}
                    <strong style={{ color: fg }}>
                      {correlation.group7h.nights > 0
                        ? `${toPersianDigits(correlation.group7h.avgAlertness)}/۱۰`
                        : "—"}
                    </strong>
                  </span>
                  <span>
                    مطالعه اصلی:{" "}
                    <strong style={{ color: fg }}>
                      {toPersianDigits(correlation.group7h.avgActualMain)}د
                    </strong>
                  </span>
                  <span>
                    تحقق پلنر:{" "}
                    <strong style={{ color: fg }}>
                      {correlation.group7h.avgAdherencePct !== null
                        ? `${toPersianDigits(correlation.group7h.avgAdherencePct)}٪`
                        : "—"}
                    </strong>
                  </span>
                </div>
              </div>
            </div>

            <p className="text-xs leading-relaxed" style={{ color: fgMuted }}>
              {correlation.verdict}
            </p>
          </div>

          {/* Pending Daily Check-Ins awaiting Sleep as Android sync */}
          {pendingCheckIns.length > 0 && (
            <div
              className="rounded-2xl border overflow-hidden"
              style={{ backgroundColor: surfaceBg, borderColor: hairline }}
            >
              <div
                className="px-4 sm:px-5 py-3 border-b flex items-center justify-between gap-2"
                style={{ borderColor: hairline }}
              >
                <h2 className="text-xs font-bold text-amber-400">
                  ثبت‌های روزانه در انتظار دریافت Sleep as Android ({toPersianDigits(pendingCheckIns.length)})
                </h2>
                <span className="text-[11px]" style={{ color: fgMuted }}>
                  به‌محض دریافت از Sleep as Android خودکار ادغام می‌شوند
                </span>
              </div>
              <div className="divide-y" style={{ borderColor: hairline }}>
                {pendingCheckIns.map((c) => {
                  const isSelected = c.date === selectedDate;
                  return (
                    <div
                      key={c.id}
                      onClick={() => setSelectedDate(c.date)}
                      className={`px-4 sm:px-5 py-3 flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                        isSelected ? "bg-indigo-500/8" : "hover:bg-white/[0.025]"
                      }`}
                      style={{ borderColor: hairline }}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                          <span className="font-bold" style={{ color: fg }}>
                            {toShamsiShort(c.date)}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums" style={{ color: fgMuted }}>
                            سرحالی: {toPersianDigits(c.morningAlertness)}/۱۰
                          </span>
                          {c.sleepLatencyMinutes !== undefined && (
                            <span className="text-[11px] font-mono tabular-nums" style={{ color: fgMuted }}>
                              · تاخیر خواب: {toPersianDigits(c.sleepLatencyMinutes)} دقیقه
                            </span>
                          )}
                          {c.reactionTimeAvgMs !== undefined && (
                            <span className="text-[11px] font-mono tabular-nums text-emerald-400">
                              · واکنش: {toPersianDigits(c.reactionTimeAvgMs)}ms
                            </span>
                          )}
                        </div>
                        {c.note && (
                          <p className="text-[11px]" style={{ color: fgMuted }}>
                            {c.note}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeletePendingCheckIn(c);
                        }}
                        aria-label={`حذف ثبت روزانه ${toShamsiShort(c.date)}`}
                        className="p-1.5 rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400 transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Recorded Nights Ledger */}
          <div
            className="rounded-2xl border overflow-hidden"
            style={{ backgroundColor: surfaceBg, borderColor: hairline }}
          >
            <div
              className="px-4 sm:px-5 py-3.5 border-b flex items-center justify-between gap-2"
              style={{ borderColor: hairline }}
            >
              <h2 className="text-sm font-bold" style={{ color: fg }}>
                فهرست شب‌های ثبت‌شده ({toPersianDigits(logs.length)})
              </h2>
              <span className="text-[11px]" style={{ color: fgMuted }}>
                برای ویرایش معیارهای روزانه روی هر شب کلیک کنید
              </span>
            </div>

            {logs.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-xs font-medium" style={{ color: fgMuted }}>
                  هنوز هیچ رکورد خوابی از Sleep as Android وارد نشده است.
                </p>
                <p className="text-[11px]" style={{ color: fgMuted }}>
                  روی دکمه «دریافت خودکار از Sleep as Android» بزنید یا خروجی CSV/Automate را ایمپورت کنید.
                </p>
              </div>
            ) : (
              <div className="divide-y max-h-[640px] overflow-y-auto" style={{ borderColor: hairline }}>
                {logs.map((log) => {
                  const isSelected = log.date === selectedDate;
                  const hasSensors =
                    log.heartRateAvg !== undefined ||
                    log.respiratoryRateAvg !== undefined ||
                    log.spo2Avg !== undefined ||
                    log.calmSleepPct !== undefined ||
                    log.deepSleepMinutes !== undefined ||
                    log.remSleepMinutes !== undefined;

                  return (
                    <div
                      key={log.id}
                      onClick={() => setSelectedDate(log.date)}
                      className={`px-4 sm:px-5 py-3.5 flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                        isSelected ? "bg-indigo-500/8" : "hover:bg-white/[0.025]"
                      }`}
                      style={{ borderColor: hairline }}
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        {/* Primary line */}
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                          <span className="font-bold" style={{ color: fg }}>
                            {toShamsiShort(log.date)}
                          </span>
                          <span className="font-mono tabular-nums" dir="ltr" style={{ color: fgMuted }}>
                            {toPersianDigits(log.bedtime)} → {toPersianDigits(log.wakeTime)}
                          </span>
                          <span className="font-mono tabular-nums font-bold text-indigo-400">
                            {toPersianDigits(formatSleepDurationCompact(log.durationMinutes))}
                          </span>
                          <span
                            className={`font-semibold ${
                              log.experimentGroup === "6h"
                                ? "text-amber-400"
                                : log.experimentGroup === "7h"
                                  ? "text-emerald-400"
                                  : "text-zinc-400"
                            }`}
                          >
                            {log.experimentGroup === "6h"
                              ? "۶ ساعته"
                              : log.experimentGroup === "7h"
                                ? "۷ ساعته"
                                : "سایر"}
                          </span>
                          <span className="text-[11px]" style={{ color: fgMuted }}>
                            · {SOURCE_LABELS[log.source]}
                          </span>
                        </div>

                        {/* Daily Check-in Metrics */}
                        <div
                          className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums"
                          style={{ color: fgMuted }}
                        >
                          <span>سرحالی: {toPersianDigits(log.morningAlertness)}/۱۰</span>
                          {log.sleepLatencyMinutes !== undefined && (
                            <span>· تاخیر خواب: {toPersianDigits(log.sleepLatencyMinutes)} دقیقه</span>
                          )}
                          {log.reactionTimeAvgMs !== undefined && (
                            <span className="text-emerald-400">
                              · واکنش: {toPersianDigits(log.reactionTimeAvgMs)}ms
                              {log.reactionTimeBestMs !== undefined
                                ? ` (بهترین ${toPersianDigits(log.reactionTimeBestMs)}ms)`
                                : ""}
                            </span>
                          )}
                          {log.cycles !== undefined && (
                            <span>· {toPersianDigits(log.cycles)} چرخه</span>
                          )}
                          {log.sleepQualityScore !== undefined && (
                            <span>· کیفیت: {toPersianDigits(log.sleepQualityScore)}٪</span>
                          )}
                        </div>

                        {/* Sleep as Android Sensor Line */}
                        {hasSensors && (
                          <div
                            className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-mono tabular-nums"
                            style={{ color: fgMuted }}
                          >
                            {log.heartRateAvg !== undefined && (
                              <span className="inline-flex items-center gap-1 text-rose-400">
                                <HeartPulse className="h-3 w-3" />
                                <span>
                                  {toPersianDigits(log.heartRateAvg)} BPM
                                  {log.heartRateMin !== undefined && log.heartRateMax !== undefined
                                    ? ` (${toPersianDigits(log.heartRateMin)}-${toPersianDigits(log.heartRateMax)})`
                                    : ""}
                                </span>
                              </span>
                            )}
                            {log.respiratoryRateAvg !== undefined && (
                              <span className="inline-flex items-center gap-1">
                                <Wind className="h-3 w-3 text-sky-400" />
                                <span>تنفس {toPersianDigits(log.respiratoryRateAvg)} RPM</span>
                              </span>
                            )}
                            {log.spo2Avg !== undefined && (
                              <span>SpO2 {toPersianDigits(log.spo2Avg)}٪</span>
                            )}
                            {log.calmSleepPct !== undefined && (
                              <span>آرامش حرکتی {toPersianDigits(log.calmSleepPct)}٪</span>
                            )}
                            {log.deepSleepMinutes !== undefined && (
                              <span>عمیق {toPersianDigits(log.deepSleepMinutes)}د</span>
                            )}
                            {log.remSleepMinutes !== undefined && (
                              <span>REM {toPersianDigits(log.remSleepMinutes)}د</span>
                            )}
                            {log.lightSleepMinutes !== undefined && (
                              <span>سبک {toPersianDigits(log.lightSleepMinutes)}د</span>
                            )}
                          </div>
                        )}

                        {log.note && (
                          <p className="text-[11px] leading-relaxed" style={{ color: fgMuted }}>
                            {log.note}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteLog(log);
                        }}
                        aria-label={`حذف رکورد خواب ${toShamsiShort(log.date)}`}
                        className="p-1.5 rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400 transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
