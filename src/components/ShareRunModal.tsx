import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share as NativeShare } from '@capacitor/share';
import { Check, Download, Loader2, Share2, X } from 'lucide-react';
import { calcZoneWeightedTrimpV2, resolveHrBoundsV2 } from '../analytics/engineV2';
import type { UserProfile, Workout } from '../analytics/types';
import { fmtPace } from '../plans/pace';
import { useDialog } from './useDialog';
import { ToggleSwitch } from './ui';
import {
  buildWorkoutSplitAnalysis,
  fmtCompactDuration,
  fmtFullDateId,
  formatWorkoutDisplayTitle,
} from './statistikHelpers';

export type PosterTheme = 'oled' | 'story' | 'fire';
export type PosterRatio = '4:5' | '9:16';

const THEME_OPTIONS: ReadonlyArray<{ id: PosterTheme; label: string }> = [
  { id: 'oled', label: 'Gelap Neon' },
  { id: 'story', label: 'Transparan Story' },
  { id: 'fire', label: 'Energi Api' },
];

const RATIO_OPTIONS: ReadonlyArray<{ id: PosterRatio; label: string }> = [
  { id: '4:5', label: '4:5 Feed' },
  { id: '9:16', label: '9:16 Story' },
];

interface ShareRunModalProps {
  workout: Workout;
  profile: UserProfile;
  allWorkouts?: ReadonlyArray<Workout>;
  onClose: () => void;
}

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export default function ShareRunModal({
  workout,
  profile,
  allWorkouts = [],
  onClose,
}: ShareRunModalProps) {
  const dialogRef = useDialog<HTMLDivElement>(onClose, true);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [theme, setTheme] = useState<PosterTheme>('oled');
  const [ratio, setRatio] = useState<PosterRatio>('4:5');
  const [showSplits, setShowSplits] = useState(true);
  const [showHr, setShowHr] = useState(true);
  const [busyMode, setBusyMode] = useState<'download' | 'share' | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const splitAnalysis = useMemo(() => buildWorkoutSplitAnalysis(workout), [workout]);
  const title = useMemo(() => formatWorkoutDisplayTitle(workout), [workout]);
  const dateLabel = useMemo(() => fmtFullDateId(workout.date), [workout.date]);
  const durationLabel = useMemo(() => fmtCompactDuration(workout.durationSec), [workout.durationSec]);
  const avgPaceNumStr = useMemo(() => fmtPace(workout.avgPaceSecPerKm), [workout.avgPaceSecPerKm]);
  const trimpPts = useMemo(() => {
    const hrBounds = resolveHrBoundsV2(profile, [...allWorkouts]);
    return Math.round(calcZoneWeightedTrimpV2(workout, hrBounds));
  }, [workout, profile, allWorkouts]);
  const cadenceVal = useMemo(() => {
    const c = workout.runAvgCadence ?? workout.avgCadence;
    return c != null && Number.isFinite(c) && c > 0 ? `${Math.round(c)} spm` : '–';
  }, [workout]);
  const hrVal = useMemo(
    () => (workout.avgHr != null && workout.avgHr > 0 ? `${Math.round(workout.avgHr)} bpm` : '–'),
    [workout.avgHr],
  );

  const accentHex = theme === 'fire' ? '#FACC15' : '#C6F432';
  const previewBgStyle =
    theme === 'story'
      ? {
          background:
            'linear-gradient(180deg, rgba(9,9,11,0.72) 0%, rgba(9,9,11,0.35) 50%, rgba(9,9,11,0.82) 100%)',
        }
      : theme === 'fire'
        ? {
            background: 'radial-gradient(circle at 50% 105%, #7C2D12, #180C09 55%, #09090B 100%)',
          }
        : {
            background: 'radial-gradient(circle at top right, #1D2614, #09090B 62%)',
          };

  const isTall = ratio === '9:16';
  const displaySplits = splitAnalysis.blocks.slice(0, isTall ? 8 : 6);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 3400);
  };

  const renderCanvasAndExport = async (mode: 'download' | 'share') => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    setBusyMode(mode);
    try {
      const W = 1080;
      const H = ratio === '9:16' ? 1920 : 1350;
      canvas.width = W;
      canvas.height = H;
      ctx.clearRect(0, 0, W, H);

      // Background
      if (theme === 'oled') {
        const grad = ctx.createRadialGradient(W * 0.85, H * 0.1, 60, W * 0.5, H * 0.5, H * 0.85);
        grad.addColorStop(0, '#1B2918');
        grad.addColorStop(0.55, '#09090B');
        grad.addColorStop(1, '#050507');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      } else if (theme === 'fire') {
        const grad = ctx.createRadialGradient(W * 0.5, H * 1.05, 80, W * 0.5, H * 0.5, H * 0.9);
        grad.addColorStop(0, '#9A3412');
        grad.addColorStop(0.55, '#1C0D0A');
        grad.addColorStop(1, '#09090B');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      } else {
        // Transparan Story PNG (latar transparan + vignette halus untuk overlay IG Story)
        const grad = ctx.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0, 'rgba(9, 9, 11, 0.78)');
        grad.addColorStop(0.5, 'rgba(9, 9, 11, 0.24)');
        grad.addColorStop(1, 'rgba(9, 9, 11, 0.86)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      }

      // Outer border
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 4;
      drawRoundRect(ctx, 24, 24, W - 48, H - 48, 44);
      ctx.stroke();

      const topPad = ratio === '9:16' ? 110 : 72;

      // Brand Header
      ctx.fillStyle = accentHex;
      drawRoundRect(ctx, 72, topPad, 64, 64, 16);
      ctx.fill();
      ctx.fillStyle = '#09090B';
      ctx.font = '800 38px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('L', 104, topPad + 45);

      ctx.fillStyle = accentHex;
      ctx.font = 'italic 800 42px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('LAJU', 154, topPad + 46);

      ctx.fillStyle = '#D4D4D8';
      ctx.font = '600 28px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(dateLabel, W - 72, topPad + 42);

      // Subtitle & Workout Title
      const titleY = topPad + 152;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#A1A1AA';
      ctx.font = '700 26px "Plus Jakarta Sans", sans-serif';
      const targetBadge = profile.targetDistance ? `PROGRAM ${profile.targetDistance}` : 'SESI LARI LAJU';
      ctx.fillText(targetBadge, 72, titleY);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 46px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(title.slice(0, 32), 72, titleY + 64);

      // 3 Hero Metrics
      const metricsY = titleY + 162;
      const metrics = [
        { label: 'JARAK', val: `${workout.distanceKm.toFixed(2)} km`, color: '#FFFFFF' },
        { label: 'WAKTU', val: durationLabel, color: '#FFFFFF' },
        { label: 'RATA-RATA PACE', val: `${avgPaceNumStr} /km`, color: accentHex },
      ];
      metrics.forEach((m, idx) => {
        const colX = 72 + idx * 320;
        ctx.fillStyle = '#A1A1AA';
        ctx.font = '700 24px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(m.label, colX, metricsY);

        ctx.fillStyle = m.color;
        ctx.font = '800 52px "JetBrains Mono", monospace';
        ctx.fillText(m.val, colX, metricsY + 66);
      });

      // Split Pace Blocks (Electric Green-Blue Gradient)
      if (showSplits && displaySplits.length > 0) {
        const boxY = metricsY + 134;
        const boxH = ratio === '9:16' ? 920 : 540;
        ctx.fillStyle = 'rgba(18, 18, 22, 0.9)';
        drawRoundRect(ctx, 72, boxY, W - 144, boxH, 32);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = '#A1A1AA';
        ctx.font = '700 24px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('GRAFIK BLOK SPLIT PACE /KM', 112, boxY + 54);

        ctx.fillStyle = accentHex;
        ctx.font = '800 24px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(splitAnalysis.strategyLabel, W - 112, boxY + 54);

        const maxRows = displaySplits.length;
        const rowGap = (boxH - 110) / maxRows;
        displaySplits.forEach((s, idx) => {
          const ry = boxY + 95 + idx * rowGap;
          const barH = Math.min(48, rowGap - 18);
          const pct = s.widthPct / 100;
          const trackX = 215;
          const trackW = W - 460;
          const barW = Math.max(44, trackW * pct);

          ctx.fillStyle = '#E4E4E7';
          ctx.font = '800 26px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText(s.kmLabel, 112, ry + barH * 0.72);

          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          drawRoundRect(ctx, trackX, ry, trackW, barH, 12);
          ctx.fill();

          const barGrad = ctx.createLinearGradient(trackX, ry, trackX + barW, ry);
          if (s.isFastest) {
            barGrad.addColorStop(0, '#38BDF8');
            barGrad.addColorStop(1, '#C6F432');
          } else {
            barGrad.addColorStop(0, '#0EA5E9');
            barGrad.addColorStop(1, '#C6F432');
          }
          ctx.fillStyle = barGrad;
          drawRoundRect(ctx, trackX, ry, barW, barH, 12);
          ctx.fill();

          ctx.fillStyle = '#FFFFFF';
          ctx.font = '800 26px "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          ctx.fillText(`${s.paceStr}/km`, W - 112, ry + barH * 0.72);
        });
      }

      // Footer HR & Cadence
      if (showHr) {
        const footY = H - (ratio === '9:16' ? 230 : 210);
        ctx.strokeStyle = 'rgba(255,255,255,0.14)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(72, footY);
        ctx.lineTo(W - 72, footY);
        ctx.stroke();

        const footStats = [
          { label: 'RATA-RATA HR', val: hrVal, color: '#F43F5E' },
          { label: 'RATA-RATA KADENS', val: cadenceVal, color: '#38BDF8' },
          { label: 'BEBAN TRIMP', val: `${trimpPts} pts`, color: accentHex },
        ];
        footStats.forEach((f, idx) => {
          const fx = 72 + idx * 320;
          ctx.textAlign = 'left';
          ctx.fillStyle = '#A1A1AA';
          ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
          ctx.fillText(f.label, fx, footY + 54);

          ctx.fillStyle = f.color;
          ctx.font = '800 40px "JetBrains Mono", monospace';
          ctx.fillText(f.val, fx, footY + 106);
        });
      }

      const fileName = `LAJU-${workout.id ?? workout.date}-${theme}-${ratio === '9:16' ? '9x16' : '4x5'}.png`;

      // Jalur Native APK Capacitor
      if (Capacitor.isNativePlatform() && mode === 'share') {
        const dataUrl = canvas.toDataURL('image/png');
        const base64Data = dataUrl.split(',')[1] ?? '';
        const { uri } = await Filesystem.writeFile({
          path: fileName,
          data: base64Data,
          directory: Directory.Cache,
        });
        await NativeShare.share({
          title: `LAJU • ${title}`,
          text: `${workout.distanceKm.toFixed(2)} km dalam ${durationLabel} (${avgPaceNumStr} /km)`,
          url: uri,
          dialogTitle: 'Bagikan Kartu Lari LAJU',
        });
        showToast('Kartu poster siap dibagikan!');
        return;
      }

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png'),
      );
      if (!blob) {
        showToast('Gagal merender gambar PNG.');
        return;
      }

      if (mode === 'share' && typeof navigator !== 'undefined' && navigator.share && navigator.canShare) {
        const file = new File([blob], fileName, { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({
              title: `LAJU • ${title}`,
              text: `${workout.distanceKm.toFixed(2)} km dalam ${durationLabel} (${avgPaceNumStr} /km)`,
              files: [file],
            });
            showToast('Kartu poster berhasil dibagikan!');
            return;
          } catch (err) {
            // Jika user membatalkan dialog share secara eksplisit, jangan unduh paksa
            if (err instanceof DOMException && err.name === 'AbortError') {
              return;
            }
          }
        }
      }

      // Fallback otomatis ke Unduh PNG
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(
        mode === 'share'
          ? `Share file belum didukung di browser ini — poster (${fileName}) otomatis diunduh!`
          : `Berhasil mengunduh poster resolusi tinggi (${fileName})!`,
      );
    } finally {
      setBusyMode(null);
    }
  };

  const modalContent = (
    <div
      className="sheet-backdrop-in fixed inset-0 z-[100] flex flex-col justify-end bg-black/85 sm:items-center sm:justify-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-poster-judul"
        onClick={(e) => e.stopPropagation()}
        className="sheet-panel-in flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[28px] border-t border-white/[0.08] bg-[#151518] shadow-2xl sm:rounded-[28px] sm:border"
      >
        {/* Header Modal */}
        <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] px-5 pb-3 pt-3.5">
          <div className="min-w-0">
            <span className="font-sans text-[11px] font-extrabold uppercase tracking-wider text-accent">
              Poster Generator •{' '}
              <span className="font-mono tabular-nums">
                {ratio === '9:16' ? '1080×1920' : '1080×1350'}
              </span>{' '}
              PNG
            </span>
            <h3 id="share-poster-judul" className="truncate font-display text-base font-extrabold text-white">
              Bagikan Kartu Hasil Lari
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup share poster"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/[0.08] bg-[#0C0C0E] text-zinc-300 transition hover:text-white active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X size={18} strokeWidth={1.75} aria-hidden />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-5 py-3.5">
          {toastMsg && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2 rounded-xl border border-accent/40 bg-accent/10 px-3.5 py-2.5 text-xs font-semibold text-white"
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent text-[#0C0C0E]">
                <Check size={12} strokeWidth={1.75} aria-hidden />
              </span>
              <span>{toastMsg}</span>
            </div>
          )}

          {/* Theme Selector Pills */}
          <div
            role="group"
            aria-label="Pilih tema kartu poster"
            className="grid grid-cols-3 gap-1.5 rounded-xl border border-white/15 bg-[#09090B] p-1"
          >
            {THEME_OPTIONS.map((t) => {
              const active = theme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTheme(t.id)}
                  className={`min-h-[44px] rounded-lg px-2 text-[11px] transition active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    active
                      ? 'bg-accent font-extrabold text-[#0C0C0E]'
                      : 'font-bold text-zinc-400 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          {/* Aspect Ratio Selector (4:5 vs 9:16) */}
          <div
            role="group"
            aria-label="Pilih rasio kartu poster"
            className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.08] bg-[#0C0C0E] p-1"
          >
            {RATIO_OPTIONS.map((r) => {
              const active = ratio === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRatio(r.id)}
                  className={`min-h-[44px] rounded-lg px-2 font-mono text-[11px] tabular-nums transition active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    active
                      ? 'bg-sky-400 font-extrabold text-[#0C0C0E]'
                      : 'font-bold text-zinc-400 hover:text-white'
                  }`}
                >
                  {r.label}
                </button>
              );
            })}
          </div>

          {/* Element Toggles */}
          <div className="grid grid-cols-2 gap-2">
            <div className="flex min-h-[44px] items-center justify-between gap-2 rounded-[14px] border border-white/15 bg-[#09090B] px-3 py-2">
              <span className="text-[11px] font-bold text-zinc-200">Blok Split /km</span>
              <ToggleSwitch
                checked={showSplits}
                onChange={setShowSplits}
                label="Tampilkan Blok Split per km"
              />
            </div>
            <div className="flex min-h-[44px] items-center justify-between gap-2 rounded-[14px] border border-white/15 bg-[#09090B] px-3 py-2">
              <span className="text-[11px] font-bold text-zinc-200">HR &amp; Kadens</span>
              <ToggleSwitch
                checked={showHr}
                onChange={setShowHr}
                label="Tampilkan HR & Kadens"
              />
            </div>
          </div>

          {/* Live Poster Preview (4:5 or 9:16) */}
          <div
            className={`mx-auto w-full overflow-hidden rounded-2xl border border-white/15 shadow-2xl ${
              isTall ? 'aspect-[9/16] max-w-[235px]' : 'aspect-[4/5] max-w-[295px]'
            }`}
            style={
              theme === 'story'
                ? {
                    backgroundColor: '#141418',
                    backgroundImage:
                      'linear-gradient(45deg, #1d1d24 25%, transparent 25%), linear-gradient(-45deg, #1d1d24 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1d1d24 75%), linear-gradient(-45deg, transparent 75%, #1d1d24 75%)',
                    backgroundSize: '16px 16px',
                    backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0',
                  }
                : undefined
            }
          >
            <div
              className="relative flex h-full w-full flex-col justify-between p-4 text-white"
              style={previewBgStyle}
            >
              {/* Brand Top */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <span
                    className="flex h-5 w-5 items-center justify-center rounded-md text-[11px] font-extrabold text-[#09090B]"
                    style={{ backgroundColor: accentHex }}
                  >
                    L
                  </span>
                  <span
                    className="text-xs font-extrabold italic tracking-wider"
                    style={{ color: accentHex }}
                  >
                    LAJU
                  </span>
                </div>
                <span className="shrink-0 font-mono text-[11px] font-semibold text-zinc-300">{dateLabel}</span>
              </div>

              {/* Hero Metrics + Split Preview */}
              <div className="my-auto space-y-2 py-1">
                <div>
                  <p className="truncate text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    {profile.targetDistance ? `PROGRAM ${profile.targetDistance}` : 'SESI LARI LAJU'}
                  </p>
                  <h4 className="mt-0.5 truncate text-sm font-extrabold leading-tight text-white">
                    {title}
                  </h4>
                </div>

                <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                  <div className="min-w-0">
                    <p className="truncate font-sans text-[11px] text-zinc-400">Jarak</p>
                    <p className="truncate text-base font-extrabold leading-tight text-white">
                      {workout.distanceKm.toFixed(2)}
                      <span className="text-[11px] font-normal">km</span>
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-sans text-[11px] text-zinc-400">Waktu</p>
                    <p className="truncate text-base font-extrabold leading-tight text-white">{durationLabel}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-sans text-[11px] text-zinc-400">Pace</p>
                    <p
                      className="truncate text-base font-extrabold leading-tight"
                      style={{ color: accentHex }}
                    >
                      {avgPaceNumStr}
                    </p>
                  </div>
                </div>

                {showSplits && displaySplits.length > 0 && (
                  <div className="space-y-1.5 rounded-xl border border-white/15 bg-[#09090B]/75 p-2.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                      <span className="truncate">Split Pace /km</span>
                      <span className="shrink-0 whitespace-nowrap" style={{ color: accentHex }}>
                        {splitAnalysis.strategyLabel}
                      </span>
                    </div>
                    <div className="space-y-1">
                      {displaySplits.map((s) => (
                        <div key={s.kmNum} className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
                          <span className="w-9 shrink-0 font-bold text-zinc-300">{s.kmLabel}</span>
                          <div className="h-3 flex-1 overflow-hidden rounded bg-white/10">
                            <div
                              className={`h-full rounded bg-gradient-to-r transition-[width] duration-300 ease-out ${
                                s.isFastest
                                  ? 'from-[#38BDF8] to-accent'
                                  : 'from-[#0EA5E9] to-accent'
                              }`}
                              style={{ width: `${s.widthPct}%` }}
                            />
                          </div>
                          <span className="w-11 shrink-0 text-right font-extrabold text-white">
                            {s.paceStr}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Footer HR, Cadence, TRIMP */}
              <div>
                {showHr && (
                  <div className="grid grid-cols-3 gap-1.5 border-t border-white/15 pt-2 text-center font-mono tabular-nums">
                    <div className="min-w-0">
                      <p className="truncate font-sans text-[11px] uppercase text-zinc-400">HR</p>
                      <p className="text-[11px] font-extrabold text-[#F43F5E]">{hrVal}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-sans text-[11px] uppercase text-zinc-400">Kadens</p>
                      <p className="text-[11px] font-extrabold text-[#38BDF8]">{cadenceVal}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-sans text-[11px] uppercase text-zinc-400">TRIMP</p>
                      <p className="text-[11px] font-extrabold" style={{ color: accentHex }}>
                        {trimpPts} pts
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

        </div>

        {/* Sticky Footer: 2 Action Buttons (Unduh PNG & Share Sheet) */}
        <div className="grid shrink-0 grid-cols-2 gap-2.5 border-t border-white/[0.08] bg-[#151518] px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            disabled={busyMode !== null}
            onClick={() => void renderCanvasAndExport('download')}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0C0C0E] px-3 py-2.5 text-xs font-extrabold text-white transition hover:bg-white/10 active:scale-[0.97] disabled:opacity-50"
          >
            {busyMode === 'download' ? (
              <Loader2 size={14} strokeWidth={2.2} className="animate-spin" aria-hidden />
            ) : (
              <Download size={15} strokeWidth={1.75} aria-hidden />
            )}
            <span>{busyMode === 'download' ? 'Menyimpan…' : 'Unduh PNG'}</span>
          </button>

          <button
            type="button"
            disabled={busyMode !== null}
            onClick={() => void renderCanvasAndExport('share')}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-accent px-3 py-2.5 text-xs font-extrabold text-[#0C0C0E] transition hover:bg-accent/90 active:scale-[0.97] disabled:opacity-50"
          >
            {busyMode === 'share' ? (
              <Loader2 size={14} strokeWidth={2.2} className="animate-spin" aria-hidden />
            ) : (
              <Share2 size={15} strokeWidth={2.2} aria-hidden />
            )}
            <span>{busyMode === 'share' ? 'Membuka…' : 'Bagikan'}</span>
          </button>
        </div>

        {/* Hidden High-Res Offscreen Canvas (1080×1350 atau 1080×1920) */}
        <canvas
          ref={canvasRef}
          width={1080}
          height={isTall ? 1920 : 1350}
          className="hidden"
          aria-hidden="true"
        />
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
