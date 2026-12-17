import { useCallback, useEffect, useRef, useState } from "react";
import { RotateCcw, Timer, Zap } from "lucide-react";
import { useThemeStyles } from "@/lib/useThemeStyles";
import { toPersianDigits } from "@/lib/shamsi";

export interface ReactionTimeTestResult {
  avgMs: number;
  bestMs: number;
  lapses: number;
  roundsMs: number[];
}

interface ReactionTimeTestProps {
  totalRounds?: number;
  savedResult?: {
    avgMs?: number;
    bestMs?: number;
    lapses?: number;
  } | null;
  onComplete: (result: ReactionTimeTestResult) => void;
}

type TestPhase = "idle" | "waiting" | "ready" | "early" | "round_done" | "finished";

const DEFAULT_ROUNDS = 5;
const MIN_WAIT_MS = 1500;
const MAX_WAIT_MS = 4000;
const LAPSE_THRESHOLD_MS = 500;

export default function ReactionTimeTest({
  totalRounds = DEFAULT_ROUNDS,
  savedResult,
  onComplete,
}: ReactionTimeTestProps) {
  const { isDark, fg, fgMuted } = useThemeStyles();
  const hairline = isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.09)";
  const subSurface = isDark ? "rgba(255,255,255,0.025)" : "rgba(15,23,42,0.025)";

  const [phase, setPhase] = useState<TestPhase>("idle");
  const [roundIndex, setRoundIndex] = useState<number>(0);
  const [roundsMs, setRoundsMs] = useState<number[]>([]);
  const [lastRoundMs, setLastRoundMs] = useState<number | null>(null);
  const [earlyCount, setEarlyCount] = useState<number>(0);
  const [lastSummary, setLastSummary] = useState<ReactionTimeTestResult | null>(null);

  const timerRef = useRef<number | null>(null);
  const stimulusAtRef = useRef<number>(0);

  const clearScheduledTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearScheduledTimer();
    };
  }, [clearScheduledTimer]);

  const scheduleNextWait = useCallback(() => {
    clearScheduledTimer();
    setPhase("waiting");
    const delayMs =
      MIN_WAIT_MS + Math.floor(Math.random() * (MAX_WAIT_MS - MIN_WAIT_MS + 1));
    timerRef.current = window.setTimeout(() => {
      stimulusAtRef.current = performance.now();
      setPhase("ready");
    }, delayMs);
  }, [clearScheduledTimer]);

  const startTest = useCallback(() => {
    clearScheduledTimer();
    setRoundsMs([]);
    setRoundIndex(0);
    setLastRoundMs(null);
    setEarlyCount(0);
    setLastSummary(null);
    scheduleNextWait();
  }, [clearScheduledTimer, scheduleNextWait]);

  const handlePadPointerDown = useCallback(() => {
    if (phase === "idle" || phase === "finished") {
      startTest();
      return;
    }

    if (phase === "waiting") {
      clearScheduledTimer();
      setEarlyCount((c) => c + 1);
      setPhase("early");
      timerRef.current = window.setTimeout(() => {
        scheduleNextWait();
      }, 900);
      return;
    }

    if (phase === "ready") {
      const elapsed = Math.max(
        50,
        Math.round(performance.now() - stimulusAtRef.current)
      );
      const nextRounds = [...roundsMs, elapsed];
      setRoundsMs(nextRounds);
      setLastRoundMs(elapsed);

      if (nextRounds.length >= totalRounds) {
        const avgMs = Math.round(
          nextRounds.reduce((a, b) => a + b, 0) / nextRounds.length
        );
        const bestMs = Math.min(...nextRounds);
        const lapses = nextRounds.filter((ms) => ms >= LAPSE_THRESHOLD_MS).length;
        const summary: ReactionTimeTestResult = {
          avgMs,
          bestMs,
          lapses,
          roundsMs: nextRounds,
        };
        setLastSummary(summary);
        setPhase("finished");
        onComplete(summary);
      } else {
        setRoundIndex(nextRounds.length);
        setPhase("round_done");
        clearScheduledTimer();
        timerRef.current = window.setTimeout(() => {
          scheduleNextWait();
        }, 700);
      }
    }
  }, [
    clearScheduledTimer,
    onComplete,
    phase,
    roundsMs,
    scheduleNextWait,
    startTest,
    totalRounds,
  ]);

  const displayAvg = lastSummary?.avgMs ?? savedResult?.avgMs;
  const displayBest = lastSummary?.bestMs ?? savedResult?.bestMs;
  const displayLapses = lastSummary?.lapses ?? savedResult?.lapses;

  return (
    <div
      className="rounded-xl border p-3.5 space-y-3"
      style={{ borderColor: hairline, backgroundColor: subSurface }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Zap className="h-4 w-4 text-indigo-400 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs font-bold" style={{ color: fg }}>
              آزمایش واکنش مغز (PVT {toPersianDigits(totalRounds)} دور)
            </h3>
            <p className="text-[11px]" style={{ color: fgMuted }}>
              سنجش هوشیاری صبحگاهی با دقت میلی‌ثانیه
            </p>
          </div>
        </div>

        {(phase === "waiting" ||
          phase === "ready" ||
          phase === "early" ||
          phase === "round_done") && (
          <span
            className="text-xs font-mono tabular-nums font-semibold shrink-0"
            style={{ color: fgMuted }}
          >
            دور {toPersianDigits(Math.min(roundIndex + 1, totalRounds))} از{" "}
            {toPersianDigits(totalRounds)}
          </span>
        )}
      </div>

      {/* Interactive Touch/Click Stimulus Surface */}
      <button
        type="button"
        onPointerDown={handlePadPointerDown}
        className={`w-full min-h-[124px] rounded-xl border px-4 py-5 flex flex-col items-center justify-center gap-1.5 text-center transition-colors select-none cursor-pointer touch-manipulation ${
          phase === "ready"
            ? "bg-emerald-500 border-emerald-400 text-slate-950"
            : phase === "early"
              ? "bg-rose-500/15 border-rose-500/50 text-rose-400"
              : phase === "waiting"
                ? "bg-indigo-500/10 border-indigo-500/35"
                : "hover:bg-indigo-500/8"
        }`}
        style={
          phase === "ready" || phase === "early"
            ? undefined
            : { borderColor: phase === "waiting" ? "rgba(99,102,241,0.45)" : hairline, color: fg }
        }
      >
        {phase === "idle" && (
          <>
            <Timer className="h-5 w-5 text-indigo-400 mb-0.5" />
            <span className="text-xs font-bold">شروع آزمون واکنش ۵ مرحله‌ای</span>
            <span className="text-[11px]" style={{ color: fgMuted }}>
              هر زمان رنگ صفحه سبز شد، بلافاصله لمس یا کلیک کنید
            </span>
          </>
        )}

        {phase === "waiting" && (
          <>
            <span className="text-sm font-bold text-indigo-400">
              صبر کنید... آماده باشید
            </span>
            <span className="text-[11px]" style={{ color: fgMuted }}>
              قبل از تغییر رنگ کلیک نکنید (انتظار تصادفی ۱.۵ تا ۴ ثانیه)
            </span>
          </>
        )}

        {phase === "ready" && (
          <>
            <span className="text-lg font-extrabold tracking-tight">
              همین الان بزنید!
            </span>
            <span className="text-xs font-semibold opacity-80">
              ضربه سریع برای ثبت واکنش
            </span>
          </>
        )}

        {phase === "early" && (
          <>
            <span className="text-sm font-extrabold">کلیک زودهنگام!</span>
            <span className="text-[11px]">
              این دور از نو تکرار می‌شود — منتظر رنگ سبز بمانید
            </span>
          </>
        )}

        {phase === "round_done" && lastRoundMs !== null && (
          <>
            <span
              className="text-xl font-extrabold font-mono tabular-nums text-indigo-400"
              dir="ltr"
            >
              {lastRoundMs} ms
            </span>
            <span className="text-[11px]" style={{ color: fgMuted }}>
              ثبت شد — آماده‌سازی دور بعد...
            </span>
          </>
        )}

        {phase === "finished" && lastSummary && (
          <>
            <span
              className="text-xl font-extrabold font-mono tabular-nums text-emerald-400"
              dir="ltr"
            >
              {lastSummary.avgMs} ms
            </span>
            <span className="text-[11px]" style={{ color: fgMuted }}>
              آزمون تکمیل و روی رکورد شب ذخیره شد (برای تکرار دوباره بزنید)
            </span>
          </>
        )}
      </button>

      {/* Round breakdown & Saved Summary */}
      {roundsMs.length > 0 && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums pt-0.5"
          style={{ color: fgMuted }}
          dir="ltr"
        >
          <span>
            Rounds: {roundsMs.map((ms) => `${ms}ms`).join(" · ")}
          </span>
          {earlyCount > 0 && (
            <span className="text-rose-400">Early: {earlyCount}</span>
          )}
        </div>
      )}

      {displayAvg !== undefined && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t text-xs"
          style={{ borderColor: hairline }}
        >
          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
            <span style={{ color: fgMuted }}>میانگین:</span>
            <strong className="text-indigo-400" dir="ltr">
              {toPersianDigits(displayAvg)} ms
            </strong>
            {displayBest !== undefined && (
              <>
                <span style={{ color: fgMuted }}>· بهترین:</span>
                <strong className="text-emerald-400" dir="ltr">
                  {toPersianDigits(displayBest)} ms
                </strong>
              </>
            )}
            {displayLapses !== undefined && (
              <>
                <span style={{ color: fgMuted }}>· افت توجه:</span>
                <strong
                  className={displayLapses > 0 ? "text-amber-400" : ""}
                  style={displayLapses > 0 ? undefined : { color: fg }}
                >
                  {toPersianDigits(displayLapses)}
                </strong>
              </>
            )}
          </div>

          {phase !== "waiting" && phase !== "ready" && (
            <button
              type="button"
              onClick={startTest}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-400 hover:underline cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              <span>تکرار تست</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
