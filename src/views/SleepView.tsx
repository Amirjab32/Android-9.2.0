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
  SLEEP_DATA_UPDATED_EVENT,
  SleepExperimentGroup,
  SleepLog,
  SleepStore,
  classifySleepExperimentGroup,
  computeSleepExperimentCorrelation,
  computeWakeTimeFromBedtimeAndDuration,
  findMatchingNightLogForQuickSave,
  formatSleepDurationCompact,
  formatSleepDurationPersian,
  normalizeHHmm,
  parseAutomateSleepPayload,
  parseSleepAsAndroidCsv,
  parseSleepDurationInput,
} from "@/lib/sleepTracking";
import {
  SleepAsAndroidNativeSyncResult,
  syncFromSleepAsAndroidNative,
} from "@/lib/sleepBridgeNative";
import ReactionTimeTest, { ReactionTimeTestResult } from "@/components/sleep/ReactionTimeTest";

const SOURCE_LABELS: Record<SleepLog["source"], string> = {
  manual: "ثبت دستی",
  sleep_as_android_provider: "Sleep as Android",
  sleep_as_android_csv: "CSV",
  automate: "Automate",
  health_connect: "Health Connect",
};

const LATENCY_PRESETS = [5, 10, 15, 20, 30, 45];

export default function SleepView() {
  const { isDark, fg, fgMuted, cardBg, inputBg } = useThemeStyles();
  const hairline = isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.09)";
  const surfaceBg = isDark ? "#111114" : cardBg;
  const subSurfaceBg = isDark ? "rgba(255,255,255,0.025)" : "rgba(15,23,42,0.025)";

  const [logs, setLogs] = useState<SleepLog[]>(() => SleepStore.list());
  const [selectedDate, setSelectedDate] = useState<string>(() => getGregorianToday());

  // Morning check-in form state
  const [bedtime, setBedtime] = useState<string>("23:30");
  const [durationInput, setDurationInput] = useState<string>("6:30");
  const [applyManualTiming, setApplyManualTiming] = useState<boolean>(false);
  const [sleepLatencyInput, setSleepLatencyInput] = useState<string>("");
  const [morningAlertness, setMorningAlertness] = useState<number>(7);
  const [groupOverride, setGroupOverride] = useState<"auto" | SleepExperimentGroup>("auto");
  const [noteText, setNoteText] = useState<string>("");
  const [pvtDraft, setPvtDraft] = useState<ReactionTimeTestResult | null>(null);

  // 1-Click native pull & CSV fallback state
  const [isSyncingNative, setIsSyncingNative] = useState<boolean>(false);
  const [showCsvFallback, setShowCsvFallback] = useState<boolean>(false);
  const [rawImportText, setRawImportText] = useState<string>("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshLogs = useCallback(() => {
    setLogs(SleepStore.list());
  }, []);

  useEffect(() => {
    window.addEventListener(SLEEP_DATA_UPDATED_EVENT, refreshLogs);
    window.addEventListener("focusflow-data-changed", refreshLogs);
    window.addEventListener("focusflow-db-synced", refreshLogs);
    return () => {
      window.removeEventListener(SLEEP_DATA_UPDATED_EVENT, refreshLogs);
      window.removeEventListener("focusflow-data-changed", refreshLogs);
      window.removeEventListener("focusflow-db-synced", refreshLogs);
    };
  }, [refreshLogs]);

  const parsedDuration = useMemo(() => parseSleepDurationInput(durationInput), [durationInput]);
  const normalizedBedtime = useMemo(() => normalizeHHmm(bedtime, ""), [bedtime]);
  const computedWakeTime = useMemo(() => {
    if (!normalizedBedtime || !parsedDuration) return "—";
    return computeWakeTimeFromBedtimeAndDuration(normalizedBedtime, parsedDuration);
  }, [normalizedBedtime, parsedDuration]);

  const existingNightForDate = useMemo(
    () => findMatchingNightLogForQuickSave(logs, selectedDate, normalizedBedtime || undefined),
    [logs, selectedDate, normalizedBedtime]
  );

  // Hydrate check-in fields when switching dates or finding an existing record
  useEffect(() => {
    if (existingNightForDate) {
      setBedtime(existingNightForDate.bedtime);
      setDurationInput(formatSleepDurationCompact(existingNightForDate.durationMinutes));
      setApplyManualTiming(false);
      setMorningAlertness(existingNightForDate.morningAlertness);
      setSleepLatencyInput(
        existingNightForDate.sleepLatencyMinutes !== undefined
          ? String(existingNightForDate.sleepLatencyMinutes)
          : ""
      );
      setGroupOverride("auto");
      setPvtDraft(null);
    } else {
      setApplyManualTiming(true);
      setSleepLatencyInput("");
      setMorningAlertness(7);
      setGroupOverride("auto");
      setPvtDraft(null);
    }
  }, [selectedDate, existingNightForDate?.id]);

  const previewDurationMinutes =
    existingNightForDate && !applyManualTiming
      ? existingNightForDate.durationMinutes
      : parsedDuration;

  const previewWakeTime =
    existingNightForDate && !applyManualTiming
      ? existingNightForDate.wakeTime
      : computedWakeTime;

  const autoGroup = useMemo(() => {
    if (!previewDurationMinutes) return "other" as SleepExperimentGroup;
    return classifySleepExperimentGroup(previewDurationMinutes);
  }, [previewDurationMinutes]);

  const effectiveGroup = groupOverride === "auto" ? autoGroup : groupOverride;

  const correlation = useMemo(() => computeSleepExperimentCorrelation({ logs }), [logs]);

  const handleNativeOneClickSync = async () => {
    if (isSyncingNative) return;
    setIsSyncingNative(true);
    setFeedback(null);
    try {
      const res: SleepAsAndroidNativeSyncResult = await syncFromSleepAsAndroidNative();
      setLogs(SleepStore.list());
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
          text: "اپلیکیشن Sleep as Android روی این دستگاه نصب نیست. می‌توانید از بخش ایمپورت CSV در پایین استفاده کنید.",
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

  const parseLatencyMinutes = (): number | undefined => {
    const trimmed = sleepLatencyInput.trim();
    if (!trimmed) return undefined;
    const val = Math.round(Number(trimmed.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))));
    if (!Number.isFinite(val) || val < 0 || val > 360) return undefined;
    return val;
  };

  const handleSaveMorningCheckIn = (e: React.FormEvent) => {
    e.preventDefault();
    const needsManualTiming = !existingNightForDate || applyManualTiming;

    if (needsManualTiming && !normalizedBedtime) {
      setFeedback({ ok: false, text: "ساعت به خواب رفتن باید در قالب ۲۳:۳۰ باشد." });
      return;
    }
    if (needsManualTiming && (!parsedDuration || parsedDuration <= 0)) {
      setFeedback({
        ok: false,
        text: "مدت خواب نامعتبر است (مثال: ۶:۳۰، ۶.۵ یا ۳۹۰ دقیقه).",
      });
      return;
    }

    const latencyMinutes = parseLatencyMinutes();
    if (sleepLatencyInput.trim() && latencyMinutes === undefined) {
      setFeedback({
        ok: false,
        text: "زمان تا به خواب رفتن باید عددی بین ۰ تا ۳۶۰ دقیقه باشد.",
      });
      return;
    }

    const saved = SleepStore.saveMorningCheckIn({
      date: selectedDate,
      bedtime: needsManualTiming ? normalizedBedtime : undefined,
      wakeTime:
        needsManualTiming && computedWakeTime !== "—" ? computedWakeTime : undefined,
      durationMinutes: needsManualTiming && parsedDuration ? parsedDuration : undefined,
      applyManualTiming: Boolean(existingNightForDate && applyManualTiming),
      sleepLatencyMinutes: latencyMinutes,
      morningAlertness,
      reactionTimeAvgMs: pvtDraft?.avgMs,
      reactionTimeBestMs: pvtDraft?.bestMs,
      reactionTimeLapses: pvtDraft?.lapses,
      experimentGroup: groupOverride,
      note: noteText.trim() || undefined,
    });

    if (!saved) {
      setFeedback({ ok: false, text: "ذخیره اطلاعات صبحگاهی با خطا مواجه شد." });
      return;
    }

    setLogs(SleepStore.list());
    setNoteText("");
    setApplyManualTiming(false);
    setFeedback({
      ok: true,
      text: existingNightForDate
        ? `چک‌این صبحگاهی (${toShamsiShort(saved.date)}) بدون ساخت ردیف تکراری روی رکورد ${SOURCE_LABELS[saved.source]} ادغام شد.`
        : `رکورد خواب ${toShamsiShort(saved.date)} و وضعیت صبحگاهی با موفقیت ثبت شد.`,
    });
  };

  const handleReactionTestComplete = useCallback(
    (result: ReactionTimeTestResult) => {
      setPvtDraft(result);
      const latencyMinutes = parseLatencyMinutes();
      const saved = SleepStore.saveMorningCheckIn({
        date: selectedDate,
        bedtime: existingNightForDate ? undefined : normalizedBedtime || "23:30",
        durationMinutes: existingNightForDate ? undefined : parsedDuration || 390,
        applyManualTiming: false,
        sleepLatencyMinutes: latencyMinutes,
        morningAlertness,
        reactionTimeAvgMs: result.avgMs,
        reactionTimeBestMs: result.bestMs,
        reactionTimeLapses: result.lapses,
        experimentGroup: groupOverride,
      });

      if (saved) {
        setLogs(SleepStore.list());
        setFeedback({
          ok: true,
          text: `نتیجه تست واکنش مغز (${toPersianDigits(result.avgMs)} میلی‌ثانیه) روی شب ${toShamsiShort(saved.date)} ذخیره شد.`,
        });
      }
    },
    [
      existingNightForDate,
      groupOverride,
      morningAlertness,
      normalizedBedtime,
      parsedDuration,
      selectedDate,
      sleepLatencyInput,
    ]
  );

  const handleImportPayload = () => {
    const raw = rawImportText.trim();
    if (!raw) {
      setFeedback({ ok: false, text: "ابتدا فایل CSV یا متن JSON را انتخاب یا جای‌گذاری کنید." });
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
    setLogs(result.logs);
    setRawImportText("");
    setFeedback({
      ok: true,
      text: `${toPersianDigits(result.added)} شب جدید و ${toPersianDigits(result.updated)} شب به‌روزرسانی شد (${toPersianDigits(result.skipped)} تکراری بدون تغییر).`,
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
        setLogs(SleepStore.list());
      }
    );
  };

  const savedPvtForDate = existingNightForDate
    ? {
        avgMs: existingNightForDate.reactionTimeAvgMs,
        bestMs: existingNightForDate.reactionTimeBestMs,
        lapses: existingNightForDate.reactionTimeLapses,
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
                خواب، ریکاوری و تست واکنش صبحگاهی
              </h1>
            </div>
            <p className="text-xs leading-relaxed" style={{ color: fgMuted }}>
              همگام‌سازی آفلاین ۱۰۰٪ با Sleep as Android · ثبت تاخیر به خواب رفتن و تست واکنش مغز (PVT) برای تحلیل ۲۸ روزه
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
              <span>ایمپورت CSV / جایگزین</span>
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

        {/* Secondary Collapsible CSV / Automate Fallback */}
        {showCsvFallback && (
          <div
            className="rounded-xl border p-3.5 space-y-2.5"
            style={{ borderColor: hairline, backgroundColor: subSurfaceBg }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold" style={{ color: fg }}>
                ایمپورت دستی خروجی Sleep as Android (CSV چندخطی و تک‌خطی) یا Automate (JSON)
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
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-white/5 cursor-pointer"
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
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 text-xs font-bold text-white transition-colors cursor-pointer"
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
        {/* Left/Right (RTL first): Morning Check-In & Reaction Time Test */}
        <section
          className="lg:col-span-5 rounded-2xl border p-4 sm:p-5 space-y-4"
          style={{ backgroundColor: surfaceBg, borderColor: hairline }}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: fg }}>
              <Clock className="h-4 w-4 text-indigo-400" />
              <span>چک‌این صبحگاهی و آزمایش واکنش</span>
            </h2>
            <button
              type="button"
              onClick={() => setSelectedDate(getGregorianToday())}
              className="text-[11px] font-medium text-indigo-400 hover:underline cursor-pointer"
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

          {/* Existing Night Match Banner */}
          {existingNightForDate && (
            <div
              className="rounded-xl border border-indigo-500/35 bg-indigo-500/8 p-3 space-y-2"
            >
              <div className="text-xs leading-relaxed" style={{ color: fg }}>
                رکورد{" "}
                <strong className="text-indigo-400">
                  {SOURCE_LABELS[existingNightForDate.source]}
                </strong>{" "}
                برای این شب موجود است:{" "}
                <span className="font-mono tabular-nums" dir="ltr">
                  {toPersianDigits(existingNightForDate.bedtime)} →{" "}
                  {toPersianDigits(existingNightForDate.wakeTime)}
                </span>{" "}
                ({formatSleepDurationPersian(existingNightForDate.durationMinutes)})
              </div>
              <label
                className="flex items-center gap-2 text-[11px] cursor-pointer select-none"
                style={{ color: fgMuted }}
              >
                <input
                  type="checkbox"
                  checked={applyManualTiming}
                  onChange={(e) => setApplyManualTiming(e.target.checked)}
                  className="accent-indigo-600 rounded"
                />
                <span>ویرایش دستی ساعت خواب و مدت روی همین رکورد</span>
              </label>
            </div>
          )}

          {/* Embedded 5-Round PVT Reaction Time Test */}
          <ReactionTimeTest
            key={selectedDate}
            savedResult={savedPvtForDate}
            onComplete={handleReactionTestComplete}
          />

          <form onSubmit={handleSaveMorningCheckIn} className="space-y-4">
            {/* Manual Timing (Always shown if no record exists, or when user opts to edit) */}
            {(!existingNightForDate || applyManualTiming) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold" style={{ color: fg }}>
                    ساعت به خواب رفتن
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={bedtime}
                    onChange={(e) => setBedtime(e.target.value)}
                    placeholder="23:30"
                    className="w-full rounded-xl border px-3 py-2 text-sm font-mono tabular-nums text-center focus:outline-none focus:border-indigo-500"
                    style={{ backgroundColor: inputBg, borderColor: hairline, color: fg }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold" style={{ color: fg }}>
                    مدت خواب (مثل ۶:۳۰)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={durationInput}
                    onChange={(e) => setDurationInput(e.target.value)}
                    placeholder="6:30"
                    className="w-full rounded-xl border px-3 py-2 text-sm font-mono tabular-nums text-center focus:outline-none focus:border-indigo-500"
                    style={{ backgroundColor: inputBg, borderColor: hairline, color: fg }}
                  />
                </div>
              </div>
            )}

            {/* Sleep Latency (Minutes to fall asleep) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-semibold" style={{ color: fg }}>
                  زمان تا به خواب رفتن (دقیقه)
                </label>
                <span className="text-[11px]" style={{ color: fgMuted }}>
                  فاصله دراز کشیدن تا خواب واقعی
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

            {/* Morning Alertness 1..10 */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold" style={{ color: fg }}>
                  امتیاز سرحالی صبح (۱ تا ۱۰)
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

            {/* Timing preview strip */}
            <div
              className="rounded-xl border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
              style={{ borderColor: hairline, backgroundColor: subSurfaceBg }}
            >
              <span className="font-mono tabular-nums" style={{ color: fgMuted }}>
                بیداری:{" "}
                <strong style={{ color: fg }}>{toPersianDigits(previewWakeTime)}</strong>
                {previewDurationMinutes
                  ? ` · ${formatSleepDurationPersian(previewDurationMinutes)}`
                  : ""}
              </span>
              <span
                className={`font-semibold ${
                  effectiveGroup === "6h"
                    ? "text-amber-400"
                    : effectiveGroup === "7h"
                      ? "text-emerald-400"
                      : "text-zinc-400"
                }`}
              >
                {effectiveGroup === "6h"
                  ? "گروه ۶ ساعته"
                  : effectiveGroup === "7h"
                    ? "گروه ۷ ساعته"
                    : "گروه سایر"}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-medium" style={{ color: fgMuted }}>
                  گروه آزمایش ۲۸ روزه
                </label>
                <select
                  value={groupOverride}
                  onChange={(e) =>
                    setGroupOverride(e.target.value as "auto" | SleepExperimentGroup)
                  }
                  className="w-full rounded-xl border px-3 py-2 text-xs focus:outline-none focus:border-indigo-500"
                  style={{ backgroundColor: inputBg, borderColor: hairline, color: fg }}
                >
                  <option value="auto">خودکار (بر اساس مدت خواب)</option>
                  <option value="6h">گروه ۶ ساعته</option>
                  <option value="7h">گروه ۷ ساعته</option>
                  <option value="other">سایر</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-medium" style={{ color: fgMuted }}>
                  یادداشت کوتاه (اختیاری)
                </label>
                <input
                  type="text"
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="کافئین دیرهنگام، بیداری راحت..."
                  className="w-full rounded-xl border px-3 py-2 text-xs focus:outline-none focus:border-indigo-500"
                  style={{ backgroundColor: inputBg, borderColor: hairline, color: fg }}
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2.5 text-xs font-bold text-white transition-colors cursor-pointer"
            >
              <Check className="h-4 w-4" />
              <span>
                {existingNightForDate
                  ? "ادغام چک‌این صبحگاهی روی رکورد این شب"
                  : "ثبت خواب و چک‌این صبحگاهی"}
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
                برای ویرایش روی هر شب کلیک کنید
              </span>
            </div>

            {logs.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-xs font-medium" style={{ color: fgMuted }}>
                  هنوز هیچ رکورد خوابی ثبت نشده است.
                </p>
                <p className="text-[11px]" style={{ color: fgMuted }}>
                  روی دکمه «دریافت خودکار از Sleep as Android» بزنید یا اولین شب خود را در فرم کنار ثبت کنید.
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

                        {/* Morning Check-in Metrics */}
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
