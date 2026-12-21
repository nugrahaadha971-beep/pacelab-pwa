import { useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { db } from '../db/database';
import type { StandardRaceDistance, UserProfile } from '../analytics/types';
import {
  defaultWeeklyKmFor,
  distanceToKm,
  formatRaceDistanceLabel,
  isStandardRaceDistance,
  MAX_CUSTOM_RACE_KM,
  MIN_CUSTOM_RACE_KM,
  parseCustomDistanceKm,
} from '../analytics/predictor';
import {
  formatRaceDateInput,
  formatTargetTimeInput,
  mergeProfileTarget,
  parseRaceDateInput,
  parseTargetTimeInput,
} from '../db/profileUpdates';
import { fmtPace } from '../plans/pace';
import { recalculateCheckpointPredictions } from '../plans/raceCheckpoints';
import { isValidIso } from '../plans/schedule';
import { getLastScheduleSaveError, loadScheduleState, saveScheduleState } from '../plans/scheduleStore';
import { useDialog } from './useDialog';
import { Button, Field, PrimaryButton } from './ui';

const TARGET_DISTANCES: ReadonlyArray<{ id: StandardRaceDistance; label: string; sub: string }> = [
  { id: '5K', label: '5K', sub: '5 km' },
  { id: '10K', label: '10K', sub: '10 km' },
  { id: '21.1K', label: 'Half Marathon', sub: '21,1 km' },
  { id: '42.2K', label: 'Marathon', sub: '42,2 km' },
];

type DistanceChoice = StandardRaceDistance | 'custom';

interface TargetRaceModalProps {
  profile: UserProfile;
  onClose: () => void;
  onSaved?: () => void | Promise<void>;
}

export default function TargetRaceModal({ profile, onClose, onSaved }: TargetRaceModalProps) {
  const ref = useDialog<HTMLDivElement>(onClose);
  const initialIsStd = isStandardRaceDistance(profile.targetDistance);
  const [choice, setChoice] = useState<DistanceChoice>(() =>
    isStandardRaceDistance(profile.targetDistance) ? profile.targetDistance : 'custom',
  );
  const [customKmText, setCustomKmText] = useState(() =>
    !initialIsStd
      ? String(profile.customDistanceKm ?? distanceToKm(profile.targetDistance))
      : profile.customDistanceKm != null
        ? String(profile.customDistanceKm)
        : '',
  );
  const [raceDateIso, setRaceDateIso] = useState(() =>
    formatRaceDateInput(profile.targetRaceDate),
  );
  const [explicitClearDate, setExplicitClearDate] = useState(false);
  const [targetTimeText, setTargetTimeText] = useState(() =>
    profile.targetTimeSec > 0 ? formatTargetTimeInput(profile.targetTimeSec) : '',
  );
  const [weeklyKmText, setWeeklyKmText] = useState(() =>
    profile.weeklyTargetKm != null ? String(profile.weeklyTargetKm) : '',
  );
  const [errs, setErrs] = useState<{
    customKm?: string;
    raceDate?: string;
    targetTime?: string;
    weeklyTargetKm?: string;
  }>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const parsedCustomKm = parseCustomDistanceKm(customKmText);
  const effectiveKm = choice === 'custom' ? parsedCustomKm : distanceToKm(choice);
  const effectiveLabel =
    choice === 'custom'
      ? parsedCustomKm != null
        ? formatRaceDistanceLabel(parsedCustomKm)
        : 'jarak kustom'
      : choice;
  const suggestedWeeklyKm = defaultWeeklyKmFor(
    effectiveLabel,
    effectiveKm ?? undefined,
  );

  const parsedTargetSec = parseTargetTimeInput(targetTimeText);
  const targetPacePreview =
    parsedTargetSec != null && parsedTargetSec > 0
      ? effectiveKm != null && effectiveKm > 0
        ? `Pace target: ${fmtPace(parsedTargetSec / effectiveKm)} /km`
        : `Isi jarak lomba (${MIN_CUSTOM_RACE_KM}–${MAX_CUSTOM_RACE_KM} km) untuk menghitung pace target`
      : 'Format MM:SS atau HH:MM:SS, contoh 49:00 atau 1:20:00';

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedDate = raceDateIso.trim();
    const trimmedWeekly = weeklyKmText.trim().replace(',', '.');
    const weekly = trimmedWeekly === '' ? undefined : Number(trimmedWeekly);

    const nextErrs: {
      customKm?: string;
      raceDate?: string;
      targetTime?: string;
      weeklyTargetKm?: string;
    } = {};

    if (choice === 'custom' && parsedCustomKm == null) {
      nextErrs.customKm = `Isi jarak lomba antara ${MIN_CUSTOM_RACE_KM} hingga ${MAX_CUSTOM_RACE_KM} km.`;
    }
    if (trimmedDate !== '' && !isValidIso(trimmedDate)) {
      nextErrs.raceDate = 'Tanggal lomba tidak valid.';
    }
    if (parsedTargetSec == null || parsedTargetSec <= 0) {
      nextErrs.targetTime = 'Format MM:SS atau HH:MM:SS, contoh 49:00 atau 1:20:00.';
    }
    if (weekly !== undefined && (!Number.isFinite(weekly) || weekly <= 0)) {
      nextErrs.weeklyTargetKm = 'Isi angka lebih dari 0, atau kosongkan.';
    }

    setErrs(nextErrs);
    setSaveError(null);
    if (Object.keys(nextErrs).length > 0 || parsedTargetSec == null) return;

    const finalDistance =
      choice === 'custom' && parsedCustomKm != null
        ? formatRaceDistanceLabel(parsedCustomKm)
        : (choice as StandardRaceDistance);

    setSaving(true);
    try {
      const latest = (await db.userProfile.get('default')) ?? profile;
      const updated = mergeProfileTarget(latest, {
        targetDistance: finalDistance,
        customDistanceKm: choice === 'custom' && parsedCustomKm != null ? parsedCustomKm : undefined,
        targetRaceDate: explicitClearDate
          ? 0
          : trimmedDate
            ? parseRaceDateInput(trimmedDate)
            : latest.targetRaceDate,
        targetTimeSec: parsedTargetSec,
        weeklyTargetKm: weekly,
      });
      await db.userProfile.put(updated);
      const nextKm = distanceToKm(updated.targetDistance, updated.customDistanceKm);
      const allWorkouts = await db.workouts.toArray();
      const curSchedule = loadScheduleState();
      const recalc = recalculateCheckpointPredictions(curSchedule, nextKm, allWorkouts);
      if (recalc !== curSchedule && !saveScheduleState(recalc)) {
        setSaveError(getLastScheduleSaveError() ?? 'Gagal menyimpan prediksi checkpoint ke jadwal.');
        return;
      }
      await onSaved?.();
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Gagal menyimpan target lomba.');
    } finally {
      setSaving(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="target-race-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-white/10 bg-[#121215] shadow-2xl sm:rounded-3xl"
      >
        <div className="shrink-0 px-5 pt-3 pb-3 sm:pt-5">
          <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-full bg-[#27272E] sm:hidden" />
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 id="target-race-modal-title" className="font-display text-base font-bold text-white">
                Atur Target Lomba
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                Langsung memperbarui jadwal, target mingguan, dan analisa D-Day.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pengatur target lomba"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <X size={20} aria-hidden />
            </button>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col" noValidate>
          <div className="flex-1 space-y-4 overflow-y-auto px-5 pb-4">
            <div className="space-y-2.5">
              <span className="text-sm font-semibold text-zinc-200">Jarak Lomba</span>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Pilih jarak lomba">
                {TARGET_DISTANCES.map((d) => {
                  const active = choice === d.id;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setChoice(d.id)}
                      className={`flex min-h-[44px] flex-col items-start justify-center rounded-2xl border px-3.5 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                        active
                          ? 'border-[#BEF264] bg-[#BEF264]/15 text-white'
                          : 'border-white/10 bg-[#18181D] text-zinc-300 hover:border-white/20 hover:text-white'
                      }`}
                    >
                      <span className={`font-display text-xs font-bold ${active ? 'text-[#BEF264]' : 'text-zinc-100'}`}>
                        {d.label}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-zinc-400">{d.sub}</span>
                    </button>
                  );
                })}

                <button
                  type="button"
                  aria-pressed={choice === 'custom'}
                  onClick={() => setChoice('custom')}
                  className={`col-span-2 flex min-h-[44px] flex-col items-start justify-center rounded-2xl border px-3.5 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                    choice === 'custom'
                      ? 'border-[#BEF264] bg-[#BEF264]/15 text-white'
                      : 'border-white/10 bg-[#18181D] text-zinc-300 hover:border-white/20 hover:text-white'
                  }`}
                >
                  <span className={`font-display text-xs font-bold ${choice === 'custom' ? 'text-[#BEF264]' : 'text-zinc-100'}`}>
                    Kustom
                  </span>
                  <span className="font-mono text-[11px] text-zinc-400">Input km manual</span>
                </button>
              </div>

              {choice === 'custom' && (
                <Field
                  label="Jarak Lomba Kustom"
                  term="km"
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min="0.5"
                  max="250"
                  value={customKmText}
                  onChange={(e) => setCustomKmText(e.target.value)}
                  placeholder="7.7"
                  autoComplete="off"
                  error={errs.customKm}
                />
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="target-race-date-input" className="text-sm font-semibold text-zinc-200">
                  Tanggal Lomba
                </label>
                {raceDateIso.trim() !== '' && (
                  <button
                    type="button"
                    onClick={() => {
                      setRaceDateIso('');
                      setExplicitClearDate(true);
                      setErrs((prev) => ({ ...prev, raceDate: undefined }));
                    }}
                    className="text-xs font-semibold text-rose-400 transition hover:text-rose-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                  >
                    Hapus tanggal
                  </button>
                )}
              </div>
              <input
                id="target-race-date-input"
                type="date"
                value={raceDateIso}
                onChange={(e) => {
                  setRaceDateIso(e.target.value);
                  if (e.target.value.trim() !== '') {
                    setExplicitClearDate(false);
                  }
                }}
                aria-invalid={errs.raceDate ? true : undefined}
                aria-describedby="target-race-date-msg"
                className={`min-h-[44px] w-full rounded-2xl border bg-[#18181D] px-3.5 text-sm text-white [color-scheme:dark] focus:outline-none ${
                  errs.raceDate ? 'border-rose-500' : 'border-white/10 focus:border-[#BEF264]'
                }`}
              />
              {errs.raceDate ? (
                <p id="target-race-date-msg" role="alert" className="text-xs text-rose-400">
                  {errs.raceDate}
                </p>
              ) : explicitClearDate ? (
                <p id="target-race-date-msg" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-amber-300">
                  <span>Tanggal lomba akan dihapus saat disimpan.</span>
                  <button
                    type="button"
                    onClick={() => {
                      setRaceDateIso(formatRaceDateInput(profile.targetRaceDate));
                      setExplicitClearDate(false);
                    }}
                    className="font-semibold underline underline-offset-2 hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                  >
                    Batal hapus
                  </button>
                </p>
              ) : (
                <p id="target-race-date-msg" className="text-xs text-zinc-400">
                  Opsional — mengosongkan input tidak menghapus tanggal lama kecuali klik &quot;Hapus tanggal&quot;.
                </p>
              )}
            </div>

            <Field
              label="Target Waktu Finis"
              value={targetTimeText}
              onChange={(e) => setTargetTimeText(e.target.value)}
              placeholder="49:00 atau 1:20:00"
              hint={targetPacePreview}
              error={errs.targetTime}
            />

            <Field
              label="Target Volume Mingguan"
              term="km/minggu"
              inputMode="decimal"
              value={weeklyKmText}
              onChange={(e) => setWeeklyKmText(e.target.value)}
              placeholder={String(suggestedWeeklyKm)}
              hint={`Opsional — bawaan ${suggestedWeeklyKm} km/minggu untuk ${effectiveLabel}`}
              error={errs.weeklyTargetKm}
            />

            {saveError && (
              <p role="alert" className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
                {saveError}
              </p>
            )}
          </div>

          <div className="shrink-0 border-t border-white/10 bg-[#121215] px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center gap-2.5">
              <Button variant="secondary" block={false} onClick={onClose} className="flex-1">
                Batal
              </Button>
              <PrimaryButton type="submit" block={false} disabled={saving} className="flex-[1.5]">
                {saving ? 'Menyimpan…' : 'Simpan Target'}
              </PrimaryButton>
            </div>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
