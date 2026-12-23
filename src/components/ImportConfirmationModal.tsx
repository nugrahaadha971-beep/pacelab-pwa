import { AlertTriangle, CheckCircle2, FileText, Footprints, Info, Timer } from 'lucide-react';
import type { WorkoutType } from '../analytics/types';
import type { AnalyzedImport } from '../parsers/analyzeImport';
import type { DetectionBadgeLabel } from '../parsers/detectActivityCategory';
import { fmtDate, fmtHms } from './format';
import Sheet from './Sheet';
import { PrimaryButton } from './ui';

export type RunningWorkoutType = Exclude<WorkoutType, 'walk'>;

export interface PendingImportItem {
  id: string;
  fileName: string;
  analyzed: AnalyzedImport;
  selectedType: WorkoutType;
  lastRunType: RunningWorkoutType;
  rpe: number | null;
}

export interface ImportSkippedItem {
  fileName: string;
  reason: string;
}

const RUN_SUBTYPES: { id: RunningWorkoutType; label: string }[] = [
  { id: 'easy', label: 'Easy / Run-Walk' },
  { id: 'tempo', label: 'Tempo' },
  { id: 'interval', label: 'Interval' },
  { id: 'long_run', label: 'Long Run' },
  { id: 'race', label: 'Race' },
];

const RPE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function fmtPace(secPerKm: number): string {
  if (!Number.isFinite(secPerKm) || secPerKm <= 0) return '–';
  const r = Math.round(secPerKm);
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`;
}

function fmtDateTime(ts: number): string {
  const d = new Date(ts);
  const time = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  return `${fmtDate(ts)} · ${time}`;
}

function badgeClass(label: DetectionBadgeLabel): string {
  switch (label) {
    case 'Jalan Kaki':
      return 'border-amber-400/40 bg-amber-400/15 text-amber-300';
    case 'Run-Walk':
      return 'border-sky-400/40 bg-sky-400/15 text-sky-300';
    case 'Perlu Cek':
      return 'border-rose-500/45 bg-rose-500/15 text-rose-300';
    default:
      return 'border-[#A3E635]/40 bg-[#A3E635]/15 text-[#BEF264]';
  }
}

function MissingHrRpePicker({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (v: number) => void;
}) {
  return (
    <div className="rounded-2xl border border-amber-400/35 bg-amber-400/10 p-3">
      <div className="flex items-start gap-2 text-xs font-semibold text-amber-200">
        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-300" aria-hidden />
        <span>File tidak memiliki data HR. Pilih RPE (1–10) agar beban sesi tetap akurat:</span>
      </div>
      <div className="mt-2.5 grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Pilih RPE sesi impor">
        {RPE_VALUES.map((n) => {
          const on = value === n;
          return (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(n)}
              className={`min-h-[44px] rounded-xl border font-mono text-sm font-bold tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                on
                  ? 'border-transparent bg-[#BEF264] text-[#09090B]'
                  : 'border-white/10 bg-[#121215] text-zinc-200 hover:border-white/25'
              }`}
            >
              {n}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function ImportConfirmationModal({
  items,
  skipped,
  saving,
  onChangeItem,
  onConfirm,
  onCancel,
  z = 'z-[60]',
}: {
  items: PendingImportItem[];
  skipped: ImportSkippedItem[];
  saving: boolean;
  onChangeItem: (id: string, next: Partial<Pick<PendingImportItem, 'selectedType' | 'lastRunType' | 'rpe'>>) => void;
  onConfirm: () => void;
  onCancel: () => void;
  z?: string;
}) {
  const isBatch = items.length > 1;
  const missingRpeItems = items.filter((it) => it.analyzed.draft.avgHr == null && it.rpe == null);
  const hasMissingRpe = missingRpeItems.length > 0;

  const setAsRun = (item: PendingImportItem, subType?: RunningWorkoutType) => {
    const nextRun = subType ?? item.lastRunType;
    onChangeItem(item.id, { selectedType: nextRun, lastRunType: nextRun });
  };

  const setAsWalk = (item: PendingImportItem) => {
    onChangeItem(item.id, { selectedType: 'walk' });
  };

  const walkCount = items.filter((it) => it.selectedType === 'walk').length;
  const runCount = items.length - walkCount;

  const footer = (
    <div className="space-y-2.5">
      {hasMissingRpe && (
        <p role="alert" className="text-xs font-medium text-amber-300">
          Lengkapi RPE (1–10) pada {missingRpeItems.length} berkas tanpa data HR sebelum menyimpan.
        </p>
      )}
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="min-h-[48px] flex-1 rounded-2xl border border-white/15 bg-[#18181D] px-4 py-2 font-display text-sm font-bold text-zinc-200 transition hover:border-white/30 hover:text-white disabled:opacity-50"
        >
          Batal
        </button>
        <div className="flex-[1.6]">
          <PrimaryButton type="button" onClick={onConfirm} disabled={saving || hasMissingRpe || items.length === 0}>
            {saving
              ? 'Menyimpan...'
              : isBatch
                ? `Konfirmasi & Simpan Semua (${items.length})`
                : 'Simpan Sesi'}
          </PrimaryButton>
        </div>
      </div>
    </div>
  );

  return (
    <Sheet
      title={isBatch ? `Konfirmasi Impor (${items.length} Berkas)` : 'Konfirmasi Data Impor'}
      titleId="import-confirm-title"
      onClose={onCancel}
      footer={footer}
      wide={isBatch}
      z={z}
    >
      <div className="space-y-4">
        {skipped.length > 0 && (
          <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
            <div className="font-semibold text-rose-300">
              {skipped.length} berkas dilewati:
            </div>
            <ul className="mt-1.5 space-y-1 text-rose-200/90">
              {skipped.map((s, idx) => (
                <li key={`${s.fileName}-${idx}`} className="flex items-start justify-between gap-2">
                  <span className="truncate font-medium">{s.fileName}</span>
                  <span className="shrink-0 text-rose-300">{s.reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {!isBatch && items[0] ? (() => {
          const item = items[0];
          const { draft, detection } = item.analyzed;
          const isWalkSelected = item.selectedType === 'walk';

          return (
            <div className="space-y-4">
              {/* Header file & badge deteksi */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#18181D] px-3.5 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <FileText size={18} className="shrink-0 text-[#BEF264]" aria-hidden />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-white">{item.fileName}</div>
                    <div className="text-xs text-zinc-400">
                      {draft.source.toUpperCase()} · {fmtDateTime(draft.date)}
                    </div>
                  </div>
                </div>
                <span className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-xs font-bold ${badgeClass(detection.badgeLabel)}`}>
                  {detection.badgeLabel}
                </span>
              </div>

              {/* Ringkasan metrik sesi */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-2xl border border-white/10 bg-[#18181D] p-3">
                  <div className="text-[11px] font-medium text-zinc-400">Jarak</div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-white">
                    {draft.distanceKm.toFixed(2)} <span className="text-xs font-normal text-zinc-400">km</span>
                  </div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-[#18181D] p-3">
                  <div className="text-[11px] font-medium text-zinc-400">Durasi</div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-white">
                    {fmtHms(draft.durationSec)}
                  </div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-[#18181D] p-3">
                  <div className="text-[11px] font-medium text-zinc-400">Pace rata-rata</div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-white">
                    {fmtPace(draft.avgPaceSecPerKm)} <span className="text-xs font-normal text-zinc-400">/km</span>
                  </div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-[#18181D] p-3">
                  <div className="text-[11px] font-medium text-zinc-400">HR rata-rata</div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-white">
                    {draft.avgHr != null ? `${Math.round(draft.avgHr)} bpm` : 'Tanpa HR'}
                  </div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-[#18181D] p-3">
                  <div className="text-[11px] font-medium text-zinc-400">Kadens</div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-white">
                    {draft.avgCadence != null ? `${Math.round(draft.avgCadence)} spm` : '–'}
                  </div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-[#18181D] p-3">
                  <div className="text-[11px] font-medium text-zinc-400">Elevasi</div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-white">
                    {draft.elevationGain != null ? `+${Math.round(draft.elevationGain)} m` : '–'}
                  </div>
                </div>
              </div>

              {/* Banner peringatan deteksi Jalan Kaki / Run-Walk */}
              {(detection.category === 'walk' || detection.category === 'run_walk') && detection.warningBanner && (
                <div className="rounded-2xl border border-amber-400/35 bg-amber-400/10 p-3.5 text-xs leading-relaxed text-amber-100">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-300" aria-hidden />
                    <div className="space-y-1.5">
                      <div className="font-semibold text-amber-200">{detection.warningBanner}</div>
                      {detection.walkIndicators.length > 0 && (
                        <div className="text-[11px] text-amber-200/85">
                          Indikator terdeteksi: {detection.walkIndicators.join(' · ')}.
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Banner peringatan anomali data */}
              {detection.anomalies.length > 0 && (
                <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs leading-relaxed text-rose-100">
                  <div className="flex items-start gap-2.5">
                    <Info size={18} className="mt-0.5 shrink-0 text-rose-300" aria-hidden />
                    <div className="space-y-1">
                      <div className="font-semibold text-rose-200">Perlu dicek sebelum disimpan:</div>
                      <ul className="list-disc space-y-0.5 pl-4 text-rose-100/90">
                        {detection.anomalies.map((a, idx) => (
                          <li key={idx}>{a}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {/* Opsi Override Jenis Aktivitas */}
              <div className="space-y-2.5">
                <div className="text-sm font-semibold text-zinc-200">Simpan sesi ini sebagai:</div>
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Pilih kategori penyimpanan sesi">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!isWalkSelected}
                    onClick={() => setAsRun(item)}
                    className={`flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border px-3 py-2 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                      !isWalkSelected
                        ? 'border-[#BEF264]/70 bg-[#BEF264]/15 text-[#BEF264]'
                        : 'border-white/10 bg-[#18181D] text-zinc-300 hover:border-white/25'
                    }`}
                  >
                    <Timer size={16} aria-hidden />
                    <span>Simpan sebagai Lari</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isWalkSelected}
                    onClick={() => setAsWalk(item)}
                    className={`flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border px-3 py-2 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
                      isWalkSelected
                        ? 'border-amber-400/70 bg-amber-400/15 text-amber-300'
                        : 'border-white/10 bg-[#18181D] text-zinc-300 hover:border-white/25'
                    }`}
                  >
                    <Footprints size={16} aria-hidden />
                    <span>Jalan Kaki (Walk)</span>
                  </button>
                </div>

                {!isWalkSelected ? (
                  <div className="rounded-2xl border border-white/10 bg-[#18181D] p-3">
                    <div className="mb-2 text-xs font-medium text-zinc-400">Sub-tipe sesi lari</div>
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3" role="radiogroup" aria-label="Sub-tipe lari">
                      {RUN_SUBTYPES.map((sub) => {
                        const active = item.selectedType === sub.id;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => setAsRun(item, sub.id)}
                            className={`min-h-[44px] rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                              active
                                ? 'border-[#BEF264]/70 bg-[#BEF264] text-[#09090B]'
                                : 'border-white/10 bg-[#121215] text-zinc-300 hover:border-white/25'
                            }`}
                          >
                            {sub.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-2 rounded-2xl border border-white/10 bg-[#18181D] px-3.5 py-2.5 text-xs text-zinc-300">
                    <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-amber-300" aria-hidden />
                    <span>
                      Disimpan sebagai <strong>Jalan Kaki (Walk)</strong>: beban TRIMP & ACWR tetap tercatat, sementara tren pace lari, EF, prediksi lomba, dan badge lari tetap bersih.
                    </span>
                  </div>
                )}
              </div>

              {draft.avgHr == null && (
                <MissingHrRpePicker
                  value={item.rpe}
                  onChange={(v) => onChangeItem(item.id, { rpe: v })}
                />
              )}
            </div>
          );
        })() : (
          /* Batch Upload Preview List */
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#18181D] px-3.5 py-2.5 text-xs text-zinc-300">
              <span>
                <strong className="text-white">{items.length}</strong> berkas siap dikonfirmasi
              </span>
              <span className="font-mono tabular-nums text-zinc-400">
                {runCount} Lari · {walkCount} Jalan Kaki
              </span>
            </div>

            <div className="space-y-2.5">
              {items.map((item) => {
                const { draft, detection } = item.analyzed;
                const isWalkSelected = item.selectedType === 'walk';

                return (
                  <div
                    key={item.id}
                    className="space-y-2.5 rounded-2xl border border-white/10 bg-[#18181D] p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-zinc-300">
                            {draft.source.toUpperCase()}
                          </span>
                          <span className="truncate text-sm font-semibold text-white">{item.fileName}</span>
                        </div>
                        <div className="mt-1 font-mono text-xs tabular-nums text-zinc-400">
                          {fmtDateTime(draft.date)} · {draft.distanceKm.toFixed(2)} km · {fmtHms(draft.durationSec)} · {fmtPace(draft.avgPaceSecPerKm)}/km
                          {draft.avgHr != null ? ` · ${Math.round(draft.avgHr)} bpm` : ' · Tanpa HR'}
                          {draft.avgCadence != null ? ` · ${Math.round(draft.avgCadence)} spm` : ''}
                        </div>
                      </div>
                      <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${badgeClass(detection.badgeLabel)}`}>
                        {detection.badgeLabel}
                      </span>
                    </div>

                    {(detection.category === 'walk' || detection.category === 'run_walk' || detection.anomalies.length > 0) && (
                      <div className="rounded-xl border border-amber-400/25 bg-amber-400/10 px-2.5 py-2 text-[11px] leading-snug text-amber-200">
                        {detection.anomalies[0] ?? detection.warningBanner}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="grid flex-1 grid-cols-2 gap-1.5" role="radiogroup" aria-label={`Jenis sesi ${item.fileName}`}>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={!isWalkSelected}
                          onClick={() => setAsRun(item)}
                          className={`min-h-[44px] rounded-xl border px-2.5 text-xs font-bold transition ${
                            !isWalkSelected
                              ? 'border-[#BEF264]/70 bg-[#BEF264]/15 text-[#BEF264]'
                              : 'border-white/10 bg-[#121215] text-zinc-300 hover:border-white/25'
                          }`}
                        >
                          Lari
                        </button>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={isWalkSelected}
                          onClick={() => setAsWalk(item)}
                          className={`min-h-[44px] rounded-xl border px-2.5 text-xs font-bold transition ${
                            isWalkSelected
                              ? 'border-amber-400/70 bg-amber-400/15 text-amber-300'
                              : 'border-white/10 bg-[#121215] text-zinc-300 hover:border-white/25'
                          }`}
                        >
                          Jalan Kaki
                        </button>
                      </div>

                      {!isWalkSelected && (
                        <select
                          aria-label={`Sub-tipe lari untuk ${item.fileName}`}
                          value={item.selectedType}
                          onChange={(e) => setAsRun(item, e.target.value as RunningWorkoutType)}
                          className="min-h-[44px] rounded-xl border border-white/10 bg-[#121215] px-2.5 text-xs font-semibold text-white focus:border-[#BEF264] focus:outline-none"
                        >
                          {RUN_SUBTYPES.map((sub) => (
                            <option key={sub.id} value={sub.id}>
                              {sub.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    {draft.avgHr == null && (
                      <MissingHrRpePicker
                        value={item.rpe}
                        onChange={(v) => onChangeItem(item.id, { rpe: v })}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
