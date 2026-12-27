import { Activity as ActivityIcon, HeartPulse, Route, Timer } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  ActivityChartPoint,
  ActivityInsightBadge,
  ActivityInsights,
} from '../analytics/activityInsights';
import { fmtPace } from '../plans/pace';
import { fmtHms } from './format';

interface Props {
  insights: ActivityInsights;
  fileName?: string;
  className?: string;
  hideRedundantMetrics?: boolean;
}

const BADGE_STYLE: Record<ActivityInsightBadge['tone'], string> = {
  good: 'border-accent/35 bg-accent/10 text-accent',
  warn: 'border-amber-400/35 bg-amber-400/10 text-amber-300',
  bad: 'border-rose-500/35 bg-rose-500/10 text-rose-400',
  info: 'border-sky-400/35 bg-sky-400/10 text-sky-300',
  neutral: 'border-white/15 bg-white/[0.04] text-zinc-300',
};

interface PaceTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: ActivityChartPoint }>;
}

function PaceChartTooltip({ active, payload }: PaceTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;
  const timeText = Number.isFinite(pt.timeMin) ? pt.timeMin.toFixed(1).replace('.', ',') : '–';

  return (
    <div className="min-w-[164px] rounded-xl border border-white/15 bg-[#121215]/95 px-3 py-2 text-xs shadow-xl backdrop-blur-md">
      <div className="font-mono text-[11px] font-bold tabular-nums text-zinc-300">
        {pt.label || '–'} · {timeText} mnt
      </div>
      <div className="mt-1.5 space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-3">
          <span className="text-zinc-400">Pace</span>
          <span className="font-mono font-bold text-accent">
            {pt.paceSecPerKm != null && Number.isFinite(pt.paceSecPerKm) ? `${fmtPace(pt.paceSecPerKm)} /km` : '–'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-zinc-400">GAP</span>
          <span className="font-mono font-bold text-[#38BDF8]">
            {pt.gapSecPerKm != null && Number.isFinite(pt.gapSecPerKm) ? `${fmtPace(pt.gapSecPerKm)} /km` : '–'}
          </span>
        </div>
      </div>
    </div>
  );
}

function HrChartTooltip({ active, payload }: PaceTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt || pt.hr == null || !Number.isFinite(pt.hr)) return null;
  const timeText = Number.isFinite(pt.timeMin) ? pt.timeMin.toFixed(1).replace('.', ',') : '–';

  return (
    <div className="rounded-xl border border-white/15 bg-[#121215]/95 px-3 py-2 text-xs shadow-xl backdrop-blur-md">
      <div className="font-mono text-[11px] tabular-nums text-zinc-300">
        {pt.label || '–'} · {timeText} mnt
      </div>
      <div className="mt-1 font-mono font-bold tabular-nums text-rose-400">
        {Math.round(pt.hr)} bpm
      </div>
    </div>
  );
}

export default function ActivityInsightsCard({
  insights,
  fileName,
  className = '',
  hideRedundantMetrics = false,
}: Props) {
  const chartSeries = Array.isArray(insights.chartSeries) ? insights.chartSeries : [];
  const splits = Array.isArray(insights.splits) ? insights.splits : [];
  const badges = Array.isArray(insights.badges) ? insights.badges : [];

  const pacePoints = chartSeries.filter(
    (p) => p.paceSecPerKm != null && Number.isFinite(p.paceSecPerKm),
  );
  const hrPoints = chartSeries.filter(
    (p) => p.hr != null && Number.isFinite(p.hr) && p.hr > 0,
  );

  const allPaceVals = pacePoints
    .flatMap((p) => [p.paceSecPerKm, p.gapSecPerKm])
    .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
  const minPace = allPaceVals.length > 0 ? Math.min(...allPaceVals) : 240;
  const maxPace = allPaceVals.length > 0 ? Math.max(...allPaceVals) : 480;
  const pacePad = Math.max(10, Math.round((maxPace - minPace) * 0.15));

  const hrVals = hrPoints.map((p) => p.hr as number);
  const minHr = hrVals.length > 0 ? Math.min(...hrVals) : 110;
  const maxHr = hrVals.length > 0 ? Math.max(...hrVals) : 185;
  const hrPad = Math.max(4, Math.round((maxHr - minHr) * 0.15));

  const driftPct = insights.hrDrift?.driftPct ?? null;
  const driftStatus = insights.hrDrift?.status ?? 'insufficient';
  const driftText =
    driftPct != null && Number.isFinite(driftPct)
      ? `${driftPct > 0 ? '+' : ''}${driftPct.toFixed(1).replace('.', ',')}%`
      : driftStatus === 'uncertain'
        ? 'Tidak pasti'
        : '–';

  const overallPace = Number.isFinite(insights.avgPaceSecPerKm) && insights.avgPaceSecPerKm > 0
    ? insights.avgPaceSecPerKm
    : null;
  const workPace = insights.workPaceSecPerKm != null && Number.isFinite(insights.workPaceSecPerKm) && insights.workPaceSecPerKm > 0
    ? insights.workPaceSecPerKm
    : null;
  const hasDistinctWorkPace = workPace != null && workPace !== overallPace;
  const avgGap = insights.avgGapSecPerKm != null && Number.isFinite(insights.avgGapSecPerKm) && insights.avgGapSecPerKm > 0
    ? insights.avgGapSecPerKm
    : null;
  const cadenceAvg = insights.cadence?.avgSpm != null && Number.isFinite(insights.cadence.avgSpm)
    ? insights.cadence.avgSpm
    : null;

  return (
    <section
      aria-label="Analisis Sesi Impor"
      className={`space-y-3 rounded-2xl border border-white/15 bg-[#18181D] p-4 ${className}`}
    >
      {/* Header & Badges */}
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-bold text-white">
              Analisis Sesi {(insights.source || 'FIT').toUpperCase()}
            </h3>
            {(fileName || insights.deviceName) && (
              <p className="mt-0.5 text-[11px] text-zinc-400">
                {[fileName, insights.deviceName].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
          <span className="rounded-lg border border-white/15 bg-[#121215] px-2 py-0.5 font-sans text-[11px] font-bold uppercase text-zinc-300">
            <span className="font-mono tabular-nums">{splits.length}</span> Split
          </span>
        </div>

        {badges.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {badges.map((b) => (
              <span
                key={`${b.key}-${b.label}`}
                className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${BADGE_STYLE[b.tone] ?? BADGE_STYLE.neutral}`}
              >
                {b.label}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Ringkasan Bahasa Indonesia */}
      {insights.summary && (
        <p className="rounded-xl border border-white/[0.08] bg-[#121215] px-3 py-2.5 text-xs leading-relaxed text-zinc-200">
          {insights.summary}
        </p>
      )}

      {/* Ringkasan Metrik Utama */}
      {!hideRedundantMetrics ? (
        <div className="grid grid-cols-2 gap-2 tabular-nums sm:grid-cols-3">
          <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-2.5">
            <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-400">
              <Route size={11} aria-hidden />
              Jarak
            </div>
            <div className="mt-1 font-mono text-sm font-extrabold text-white">
              {Number.isFinite(insights.distanceKm) ? insights.distanceKm.toFixed(2) : '–'}{' '}
              <span className="text-[11px] font-semibold text-zinc-400">km</span>
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-2.5">
            <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-400">
              <Timer size={11} aria-hidden />
              Gerak
            </div>
            <div className="mt-1 font-mono text-sm font-extrabold text-white">
              {Number.isFinite(insights.movingSec) && insights.movingSec > 0 ? fmtHms(insights.movingSec) : '–'}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-2.5">
            <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-400">
              <ActivityIcon size={11} aria-hidden />
              Pace keseluruhan
            </div>
            <div className="mt-1 font-mono text-xs font-extrabold text-accent">
              {overallPace != null ? fmtPace(overallPace) : '–'}
              {avgGap != null && (
                <span className="ml-1 text-[11px] font-semibold text-[#38BDF8]">
                  (GAP {fmtPace(avgGap)})
                </span>
              )}
            </div>
          </div>
          {hasDistinctWorkPace && workPace != null && (
            <div className="rounded-xl border border-sky-400/20 bg-sky-400/[0.06] p-2.5">
              <div className="flex items-center gap-1 text-[11px] font-medium text-sky-300">
                <ActivityIcon size={11} aria-hidden />
                Pace kerja
              </div>
              <div className="mt-1 font-mono text-sm font-extrabold text-white">
                {fmtPace(workPace)} <span className="text-[11px] font-semibold text-zinc-400">/km</span>
              </div>
            </div>
          )}
          <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-2.5">
            <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-400">
              <HeartPulse size={11} aria-hidden />
              HR Rata
            </div>
            <div className="mt-1 font-mono text-sm font-extrabold text-rose-400">
              {insights.avgHr != null && Number.isFinite(insights.avgHr) ? `${Math.round(insights.avgHr)}` : '–'}
              {insights.avgHr != null && Number.isFinite(insights.avgHr) && (
                <span className="ml-0.5 text-[11px] font-semibold text-zinc-400">bpm</span>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-2.5">
            <div className="text-[11px] font-medium text-zinc-400">Drift HR</div>
            <div className="mt-1 font-mono text-sm font-extrabold text-white">{driftText}</div>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-2.5">
            <div className="text-[11px] font-medium text-zinc-400">Kadens</div>
            <div className="mt-1 font-mono text-sm font-extrabold text-white">
              {cadenceAvg != null ? `${cadenceAvg}` : '–'}
              {cadenceAvg != null && <span className="ml-0.5 text-[11px] font-semibold text-zinc-400">spm</span>}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2 tabular-nums sm:grid-cols-2">
          <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-2.5">
            <div className="text-[11px] font-medium text-zinc-400">Drift HR</div>
            <div className="mt-1 font-mono text-sm font-extrabold text-white">{driftText}</div>
          </div>
          {avgGap != null && (
            <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-2.5">
              <div className="text-[11px] font-medium text-zinc-400">GAP Rata-rata</div>
              <div className="mt-1 font-mono text-sm font-extrabold text-[#38BDF8]">{fmtPace(avgGap)} /km</div>
            </div>
          )}
        </div>
      )}

      {/* Grafik Pace & GAP */}
      {pacePoints.length >= 2 && (
        <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-zinc-200">Grafik Pace &amp; GAP</span>
            <div className="flex items-center gap-3 text-[11px] text-zinc-400">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-accent" aria-hidden />
                Pace
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#38BDF8]" aria-hidden />
                GAP
              </span>
            </div>
          </div>
          <div className="h-[150px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={pacePoints} margin={{ top: 6, right: 6, left: -12, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis
                  dataKey="km"
                  stroke="#71717A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={22}
                  tickFormatter={(v: number) => `${Number(v).toFixed(1)}`}
                />
                <YAxis
                  reversed
                  domain={[Math.max(120, minPace - pacePad), maxPace + pacePad]}
                  stroke="#71717A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  width={46}
                  tickFormatter={(v: number) => fmtPace(v)}
                />
                <Tooltip content={<PaceChartTooltip />} />
                <Line
                  type="monotone"
                  dataKey="paceSecPerKm"
                  name="Pace"
                  stroke="#C6F432"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="gapSecPerKm"
                  name="GAP"
                  stroke="#38BDF8"
                  strokeWidth={1.75}
                  strokeDasharray="4 3"
                  dot={false}
                  connectNulls
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Grafik HR */}
      {hrPoints.length >= 2 && (
        <div className="rounded-xl border border-white/[0.08] bg-[#121215] p-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-zinc-200">Grafik Detak Jantung</span>
            <span className="font-mono text-[11px] text-rose-400">bpm</span>
          </div>
          <div className="h-[120px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={hrPoints} margin={{ top: 6, right: 6, left: -16, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis
                  dataKey="km"
                  stroke="#71717A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={22}
                  tickFormatter={(v: number) => `${Number(v).toFixed(1)}`}
                />
                <YAxis
                  domain={[Math.max(40, minHr - hrPad), maxHr + hrPad]}
                  stroke="#71717A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  width={36}
                  tickFormatter={(v: number) => `${Math.round(v)}`}
                />
                <Tooltip content={<HrChartTooltip />} />
                <Line
                  type="monotone"
                  dataKey="hr"
                  name="Heart Rate"
                  stroke="#fb7185"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Tabel Split per Km */}
      {splits.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#121215]">
          <div className="border-b border-white/[0.08] px-3 py-2 text-[11px] font-semibold text-zinc-200">
            Split per Kilometer
          </div>
          <div className="max-h-[190px] overflow-y-auto">
            <table className="w-full text-left text-[11px] tabular-nums">
              <thead className="sticky top-0 bg-[#121215] text-[11px] uppercase tracking-wider text-zinc-400">
                <tr>
                  <th className="px-3 py-1.5 font-semibold">KM</th>
                  <th className="px-2 py-1.5 font-semibold">Pace</th>
                  <th className="px-2 py-1.5 font-semibold">GAP</th>
                  <th className="px-2 py-1.5 font-semibold">HR</th>
                  <th className="px-3 py-1.5 text-right font-semibold">Elev</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] font-mono">
                {splits.map((s) => (
                  <tr key={s.km} className="text-zinc-200">
                    <td className="px-3 py-1.5 font-semibold text-zinc-300">
                      {Number.isFinite(s.distanceM) && s.distanceM < 950
                        ? `${s.km} (${(s.distanceM / 1000).toFixed(2)})`
                        : s.km}
                    </td>
                    <td className="px-2 py-1.5 font-bold text-accent">
                      {Number.isFinite(s.paceSecPerKm) && s.paceSecPerKm > 0 ? fmtPace(s.paceSecPerKm) : '–'}
                    </td>
                    <td className="px-2 py-1.5 text-[#38BDF8]">
                      {s.gapSecPerKm != null && Number.isFinite(s.gapSecPerKm) ? fmtPace(s.gapSecPerKm) : '–'}
                    </td>
                    <td className="px-2 py-1.5 text-rose-300">
                      {s.avgHr != null && Number.isFinite(s.avgHr) ? `${Math.round(s.avgHr)}` : '–'}
                    </td>
                    <td className="px-3 py-1.5 text-right text-zinc-400">
                      {s.elevGainM != null && Number.isFinite(s.elevGainM) ? `+${Math.round(s.elevGainM)}m` : '–'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
