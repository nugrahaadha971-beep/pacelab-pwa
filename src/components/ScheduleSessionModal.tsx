import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Flame,
  Footprints,
  HeartPulse,
  ShieldCheck,
  Sparkles,
  Upload,
  Watch,
  Wind,
  X,
} from 'lucide-react';
import type { UserProfile, Workout, WorkoutType } from '../analytics/types';
import { stripMarkdown } from '../analytics/raceDayAnalyzer';
import { finalizeWorkout } from '../analytics/workload';
import { db } from '../db/database';
import { isDuplicate } from '../db/validate';
import { analyzeFitImport, analyzeGpxImport } from '../parsers/analyzeImport';
import { parseDuration } from '../parsers/manual';
import { formatHrWithZone, resolveMaxHr, ZONE_LABEL, zoneRestingHr } from '../plans/hrZones';
import { formatDateId, type PlanSession } from '../plans/schedule';
import { getSessionTipsAndRules } from '../plans/scheduleAdherence';
import { completeScheduleSessionState, loadScheduleState } from '../plans/scheduleStore';
import { getDefaultShoeId, loadShoes } from '../plans/shoeStore';
import { fmtHms, todayStr } from './format';
import ImportConfirmationModal, {
  type ImportSkippedItem,
  type PendingImportItem,
  type RunningWorkoutType,
} from './ImportConfirmationModal';
import type { NextSession } from './nextSession';
import { KIND_LABEL } from './sessionMeta';
import { StructuredWorkoutPreview } from './IntervalStepEditor';
import { Field, PrimaryButton, SegmentedTabs, SelectField } from './ui';
import { useDialog } from './useDialog';

type ModalTab = 'panduan' | 'input';
type InputMode = 'manual' | 'impor';

const MODAL_TABS = [
  { id: 'panduan' as const, label: 'Panduan & Tips' },
  { id: 'input' as const, label: 'Input Hasil' },
];

const RPE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const MIN_PACE_SEC = 120;
const MAX_PACE_SEC = 1200;

const TYPES: { id: WorkoutType; label: string }[] = [
  { id: 'easy', label: 'Easy' },
  { id: 'long_run', label: 'Long Run' },
  { id: 'tempo', label: 'Tempo' },
  { id: 'interval', label: 'Interval' },
  { id: 'race', label: 'Race' },
  { id: 'walk', label: 'Jalan Kaki' },
];

function mapSessionKindToWorkoutType(session: PlanSession): WorkoutType {
  if (session.kind === 'long') return 'long_run';
  if (session.kind === 'race') return 'race';
  if (session.kind === 'speed') {
    return /interval|vo2|rep/i.test(session.name) ? 'interval' : 'tempo';
  }
  return 'easy';
}

function maskDuration(raw: string): string {
  const d = raw.replace(/\D/g, '').replace(/^0+/, '').slice(-6);
  if (d === '') return '';
  const p = d.padStart(6, '0');
  return `${p.slice(0, 2)}:${p.slice(2, 4)}:${p.slice(4)}`;
}

interface ScheduleSessionModalProps {
  open: boolean;
  next: NextSession;
  profile: UserProfile;
  workouts: Workout[];
  onClose: () => void;
  onSaved: () => void;
  onScheduleChanged?: () => void;
}

export default function ScheduleSessionModal({
  open,
  next,
  profile,
  workouts,
  onClose,
  onSaved,
  onScheduleChanged,
}: ScheduleSessionModalProps) {
  const dialogRef = useDialog<HTMLDivElement>(onClose, open);
  const { session } = next;
  const today = todayStr();
  const initialDate = session.date <= today ? session.date : today;
  const initialDurationMin = next.durationMin ?? session.durationMin ?? 30;
  const initialHrMid = next.hr ? Math.round((next.hr[0] + next.hr[1]) / 2) : null;

  const [tab, setTab] = useState<ModalTab>('panduan');
  const [inputMode, setInputMode] = useState<InputMode>('manual');

  const [activeShoes] = useState(() => loadShoes().filter((s) => !s.retired));
  const [shoeId, setShoeId] = useState(() => getDefaultShoeId(activeShoes) ?? '');

  // Manual form pre-filled dari target jadwal
  const [date, setDate] = useState(initialDate);
  const [duration, setDuration] = useState(() => fmtHms(Math.max(60, Math.round(initialDurationMin * 60))));
  const [distance, setDistance] = useState(() =>
    session.distanceKm != null ? session.distanceKm.toFixed(1).replace('.', ',') : '',
  );
  const [avgHrInput, setAvgHrInput] = useState(() => (initialHrMid ? String(initialHrMid) : ''));
  const [workoutType, setWorkoutType] = useState<WorkoutType>(() => mapSessionKindToWorkoutType(session));
  const [rpe, setRpe] = useState<number | null>(5);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Import .FIT / .GPX
  const [parsingFiles, setParsingFiles] = useState(false);
  const [savingImport, setSavingImport] = useState(false);
  const [pendingImport, setPendingImport] = useState<{
    items: PendingImportItem[];
    skipped: ImportSkippedItem[];
  } | null>(null);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const dMin = next.durationMin ?? session.durationMin ?? 30;
    const hrMid = next.hr ? Math.round((next.hr[0] + next.hr[1]) / 2) : null;
    setTab('panduan');
    setInputMode('manual');
    setDate(session.date <= todayStr() ? session.date : todayStr());
    setDuration(fmtHms(Math.max(60, Math.round(dMin * 60))));
    setDistance(session.distanceKm != null ? session.distanceKm.toFixed(1).replace('.', ',') : '');
    setAvgHrInput(hrMid ? String(hrMid) : '');
    setWorkoutType(mapSessionKindToWorkoutType(session));
    setRpe(5);
    setNotes('');
    setErrorMsg(null);
    setSuccessMsg(null);
    setPendingImport(null);
  }, [open, session.id, session.durationMin, session.distanceKm, session.kind, session.hr?.[0], session.hr?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!successMsg) return;
    const timer = window.setTimeout(() => {
      onCloseRef.current();
    }, 1150);
    return () => window.clearTimeout(timer);
  }, [successMsg]);

  const tipsAndRules = useMemo(
    () => getSessionTipsAndRules(session, profile, workouts),
    [session, profile, workouts],
  );

  if (!open) return null;

  const showName =
    session.name && session.kind !== 'race' && !['Easy Run', 'Long Run'].includes(session.name);
  const rawTitle =
    session.convertedFrom || session.test === 'maf'
      ? session.name
      : `${KIND_LABEL[session.kind]}${showName ? ` · ${session.name}` : ''}`;
  const sessionTitle = stripMarkdown(rawTitle);

  const maxHr = resolveMaxHr(profile, workouts);
  const hrTuple: [number, number] | null = next.hr
    ? [next.hr[0], session.hr?.[1] ?? next.hr[1]]
    : null;
  const formattedHr = formatHrWithZone(hrTuple, session.zone, maxHr, zoneRestingHr(profile));
  const targetHrText = formattedHr ?? (session.zone ? ZONE_LABEL[session.zone] : 'Sesuaikan RPE');
  const targetDistanceOrDuration =
    session.kind === 'race'
      ? profile.targetDistance
      : session.distanceKm != null
        ? `${session.distanceKm.toFixed(1)} km${next.durationMin != null ? ` · ${Math.round(next.durationMin)} mnt` : ''}`
        : next.durationMin != null
          ? `${Math.round(next.durationMin)} menit`
          : 'Sesuai panduan';

  const dateText = next.isToday
    ? `Hari ini · ${formatDateId(session.date)}`
    : next.dayLabel === 'Besok'
      ? `Besok · ${formatDateId(session.date)}`
      : formatDateId(session.date);

  const markSessionCompleted = (workoutId: string, completedAt: number) => {
    const current = loadScheduleState();
    completeScheduleSessionState(current, session, workoutId, completedAt);
    onScheduleChanged?.();
  };

  const handleManualSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    const todayVal = todayStr();
    const durationSec = parseDuration(duration);
    const distanceKm = Number(distance.replace(',', '.'));
    const trimmedHr = avgHrInput.trim();
    const parsedHr = trimmedHr ? Number(trimmedHr) : null;

    if (!date || date > todayVal) {
      setErrorMsg('Tanggal tidak valid atau belum terjadi.');
      return;
    }
    if (durationSec == null || durationSec <= 0) {
      setErrorMsg('Durasi harus lebih dari 00:00:00 (jam:menit:detik).');
      return;
    }
    if (!(distanceKm > 0) || distanceKm > 300) {
      setErrorMsg('Jarak harus antara 0,1 dan 300 km.');
      return;
    }
    const pace = durationSec / distanceKm;
    if (pace < MIN_PACE_SEC || pace > MAX_PACE_SEC) {
      setErrorMsg('Pace tidak wajar (harus 2:00–20:00 /km). Periksa durasi & jarak.');
      return;
    }
    if (parsedHr != null && (!Number.isFinite(parsedHr) || parsedHr < 40 || parsedHr > 230)) {
      setErrorMsg('Rata-rata HR harus antara 40 dan 230 bpm.');
      return;
    }
    if (rpe == null) {
      setErrorMsg('Pilih tingkat usaha (RPE 1–10).');
      return;
    }

    setSaving(true);
    try {
      const ts = date === todayVal ? Date.now() : new Date(`${date}T12:00:00`).getTime();
      const workout = finalizeWorkout(
        {
          date: ts,
          source: 'manual',
          workoutType,
          distanceKm,
          durationSec,
          avgPaceSecPerKm: pace,
          avgHr: parsedHr != null ? Math.round(parsedHr) : null,
          maxHr: null,
          avgCadence: null,
          elevationGain: null,
          rpe,
          laps: [],
          linkedScheduleId: session.id,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          ...(shoeId ? { shoeId } : {}),
        },
        profile,
      );
      const newId = await db.workouts.add(workout);
      markSessionCompleted(String(newId), ts);
      setSuccessMsg('Sesi selesai! Data latihan & jarak tempuh sepatu telah diperbarui.');
      onSaved();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan hasil sesi.');
    } finally {
      setSaving(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const files = Array.from(input.files ?? []);
    if (files.length === 0) return;

    setParsingFiles(true);
    setErrorMsg(null);
    try {
      const existing = await db.workouts.toArray();
      const pool = existing.map((w) => ({ date: w.date, distanceKm: w.distanceKm }));
      const items: PendingImportItem[] = [];
      const skipped: ImportSkippedItem[] = [];
      const defaultType = mapSessionKindToWorkoutType(session);
      const defaultRunSubType: RunningWorkoutType = defaultType !== 'walk' ? defaultType : 'easy';

      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        try {
          const analyzed = /\.fit$/i.test(file.name)
            ? analyzeFitImport(await file.arrayBuffer(), profile.maxHr)
            : analyzeGpxImport(await file.text(), profile.maxHr);

          if (isDuplicate(pool, analyzed.draft)) {
            skipped.push({ fileName: file.name, reason: 'Sesi sudah tercatat' });
            continue;
          }

          pool.push({ date: analyzed.draft.date, distanceKm: analyzed.draft.distanceKm });
          const selectedType: WorkoutType =
            analyzed.detection.category === 'walk'
              ? 'walk'
              : defaultType !== 'easy'
                ? defaultType
                : analyzed.detection.recommendedWorkoutType;

          items.push({
            id: `${Date.now()}-${idx}-${file.name}`,
            fileName: file.name,
            analyzed,
            selectedType,
            lastRunType: selectedType !== 'walk' ? selectedType : defaultRunSubType,
            rpe,
          });
        } catch (err) {
          skipped.push({
            fileName: file.name,
            reason: err instanceof Error ? err.message : 'Gagal membaca berkas.',
          });
        }
      }

      if (items.length === 0) {
        setErrorMsg(skipped[0]?.reason ?? 'Tidak ada berkas yang dapat diimpor.');
        return;
      }

      setPendingImport({ items, skipped });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca berkas.');
    } finally {
      setParsingFiles(false);
      input.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingImport || pendingImport.items.length === 0) return;
    setSavingImport(true);
    setErrorMsg(null);
    try {
      const toSave = pendingImport.items.map((item, idx) =>
        finalizeWorkout(
          {
            ...item.analyzed.draft,
            workoutType: item.selectedType,
            rpe: item.rpe,
            ...(idx === 0 ? { linkedScheduleId: session.id } : {}),
            ...(shoeId ? { shoeId } : {}),
          },
          profile,
        ),
      );

      let linkedId = '';
      if (toSave.length === 1) {
        const id = await db.workouts.add(toSave[0]);
        linkedId = String(id);
      } else {
        const firstId = await db.workouts.bulkAdd(toSave, { allKeys: true });
        linkedId = String(Array.isArray(firstId) ? firstId[0] : firstId);
      }

      markSessionCompleted(linkedId, toSave[0].date);
      setPendingImport(null);
      setSuccessMsg('Berkas diimpor & jadwal otomatis ditandai selesai.');
      onSaved();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan berkas impor.');
    } finally {
      setSavingImport(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-session-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-3xl border border-white/10 bg-[#121215] px-5 pt-3 shadow-2xl sm:rounded-3xl sm:pt-5"
        style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}
      >
        <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-full bg-[#27272E] sm:hidden" />

        {/* Header Sesi */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-zinc-400">
              <CalendarDays size={14} className="text-[#BEF264]" aria-hidden />
              <span>{dateText}</span>
            </div>
            <h2
              id="schedule-session-modal-title"
              className="mt-1 font-display text-lg font-extrabold leading-snug text-white sm:text-xl"
            >
              {sessionTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal detail sesi"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <X size={20} aria-hidden />
          </button>
        </div>

        {/* Ringkasan Target */}
        <dl className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <div className="rounded-2xl border border-white/10 bg-[#18181D] p-3">
            <dt className="text-[11px] font-medium text-zinc-400">Target Jarak / Durasi</dt>
            <dd className="mt-0.5 font-mono text-sm font-extrabold tabular-nums text-sky-400">
              {targetDistanceOrDuration}
            </dd>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#18181D] p-3">
            <dt className="text-[11px] font-medium text-zinc-400">Target Zona HR</dt>
            <dd className="mt-0.5 font-mono text-sm font-extrabold tabular-nums text-[#BEF264]">
              {targetHrText}
            </dd>
          </div>
          <div className="col-span-2 rounded-2xl border border-white/10 bg-[#18181D] p-3 sm:col-span-1">
            <dt className="text-[11px] font-medium text-zinc-400">Target Pace</dt>
            <dd className="mt-0.5 font-mono text-sm font-extrabold tabular-nums text-zinc-100">
              {next.paceText ?? 'Ikuti HR'}
            </dd>
          </div>
        </dl>

        {/* Tab Panduan vs Input Hasil */}
        <div className="mt-4">
          <SegmentedTabs
            idBase="schedule-session"
            label="Mode detail sesi jadwal"
            tabs={MODAL_TABS}
            value={tab}
            onChange={(t) => {
              setTab(t);
              setErrorMsg(null);
            }}
          />
        </div>

        {tab === 'panduan' ? (
          <div
            id="schedule-session-panel-panduan"
            role="tabpanel"
            aria-labelledby="schedule-session-tab-panduan"
            className="mt-4 space-y-4"
          >
            {/* Langkah Sesi / Catatan Program */}
            {(session.steps.length > 0 || session.note) && (
              <section className="rounded-2xl border border-white/10 bg-[#18181D] p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-400">
                  <BookOpen size={13} className="text-[#BEF264]" aria-hidden />
                  <span>Struktur &amp; Catatan Sesi</span>
                </div>
                {session.steps.length > 0 && (
                  <ul className="mt-2 space-y-1 text-xs leading-relaxed text-zinc-200">
                    {session.steps.map((step, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="font-mono text-[11px] font-bold text-[#BEF264]">
                          {idx + 1}.
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {session.note && (
                  <p className="mt-2 text-xs leading-relaxed text-zinc-300">{session.note}</p>
                )}
              </section>
            )}

            {session.structuredSteps && session.structuredSteps.length > 0 && (
              <section className="rounded-2xl border border-white/10 bg-[#18181D] p-3.5">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-400">
                  <Watch size={13} className="text-sky-400" aria-hidden />
                  <span>Parameter Blok Garmin</span>
                </div>
                <StructuredWorkoutPreview
                  blocks={session.structuredSteps}
                  maxHr={maxHr ?? 195}
                  restingHr={zoneRestingHr(profile)}
                />
              </section>
            )}

            {/* Tips & Tricks Eksekusi */}
            <section className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-400">
                <Sparkles size={13} className="text-[#BEF264]" aria-hidden />
                <span>Tips &amp; Tricks Eksekusi</span>
              </div>

              <div className="space-y-2 text-xs leading-relaxed text-zinc-200">
                <div className="rounded-2xl border border-white/[0.08] bg-[#18181D]/80 p-3.5">
                  <div className="flex items-center gap-1.5 font-bold text-sky-400">
                    <Activity size={13} aria-hidden />
                    <span>Strategi Pacing</span>
                  </div>
                  <p className="mt-1 text-zinc-300">{tipsAndRules.pacingStrategy}</p>
                </div>

                <div className="rounded-2xl border border-white/[0.08] bg-[#18181D]/80 p-3.5">
                  <div className="flex items-center gap-1.5 font-bold text-[#BEF264]">
                    <Footprints size={13} aria-hidden />
                    <span>Pemanasan Berdiri (Standing Warm-Up)</span>
                  </div>
                  <ul className="mt-1.5 space-y-1 text-zinc-300">
                    {tipsAndRules.standingWarmup.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="text-[#BEF264]" aria-hidden>•</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-2xl border border-white/[0.08] bg-[#18181D]/80 p-3.5">
                  <div className="flex items-center gap-1.5 font-bold text-zinc-100">
                    <Wind size={13} className="text-sky-400" aria-hidden />
                    <span>Teknik Napas &amp; Kadens</span>
                  </div>
                  <p className="mt-1 text-zinc-300">{tipsAndRules.breathingAndCadence}</p>
                </div>

                <div className="rounded-2xl border border-amber-400/20 bg-amber-400/[0.05] p-3.5">
                  <div className="flex items-center gap-1.5 font-bold text-amber-300">
                    <Flame size={13} aria-hidden />
                    <span>Kompensasi Cuaca Panas / Lembap</span>
                  </div>
                  <p className="mt-1 text-zinc-300">{tipsAndRules.weatherCompensation}</p>
                </div>
              </div>
            </section>

            {/* 3 Aturan Jadwal */}
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-400">
                <ShieldCheck size={13} className="text-sky-400" aria-hidden />
                <span>Aturan Jadwal</span>
              </div>
              <div className="grid gap-2">
                {tipsAndRules.scheduleRules.map((rule) => (
                  <div
                    key={rule.title}
                    className="rounded-2xl border border-white/[0.08] bg-[#18181D]/60 px-3.5 py-2.5 text-xs"
                  >
                    <div className="font-bold text-white">{rule.title}</div>
                    <p className="mt-0.5 leading-relaxed text-zinc-400">{rule.description}</p>
                  </div>
                ))}
              </div>
            </section>

            <PrimaryButton type="button" onClick={() => setTab('input')}>
              Input Hasil &amp; Selesaikan Sesi
            </PrimaryButton>
          </div>
        ) : (
          <div
            id="schedule-session-panel-input"
            role="tabpanel"
            aria-labelledby="schedule-session-tab-input"
            className="mt-4 space-y-4"
          >
            {/* Switch Manual vs Impor */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setInputMode('manual');
                  setErrorMsg(null);
                }}
                className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold transition ${
                  inputMode === 'manual'
                    ? 'border-[#BEF264]/60 bg-[#BEF264]/15 text-[#BEF264]'
                    : 'border-white/10 bg-[#18181D] text-zinc-300 hover:border-white/20'
                }`}
              >
                Input Manual Cepat
              </button>
              <button
                type="button"
                onClick={() => {
                  setInputMode('impor');
                  setErrorMsg(null);
                }}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                  inputMode === 'impor'
                    ? 'border-[#BEF264]/60 bg-[#BEF264]/15 text-[#BEF264]'
                    : 'border-white/10 bg-[#18181D] text-zinc-300 hover:border-white/20'
                }`}
              >
                <Upload size={14} aria-hidden />
                <span>Impor .FIT / .GPX</span>
              </button>
            </div>

            {successMsg && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-2xl border border-[#BEF264]/35 bg-[#BEF264]/10 px-3.5 py-3 text-xs font-bold text-[#BEF264]"
              >
                <CheckCircle2 size={16} className="shrink-0" aria-hidden />
                <span>{successMsg}</span>
              </div>
            )}

            {errorMsg && (
              <p
                role="alert"
                className="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-semibold text-rose-400"
              >
                {errorMsg}
              </p>
            )}

            {inputMode === 'manual' ? (
              <form onSubmit={handleManualSubmit} noValidate className="space-y-3.5">
                <div className="grid grid-cols-2 gap-3">
                  <Field
                    label="Tanggal"
                    type="date"
                    value={date}
                    max={today}
                    onChange={(e) => setDate(e.target.value)}
                  />
                  <Field
                    label="Rata-rata HR"
                    term="bpm"
                    inputMode="numeric"
                    value={avgHrInput}
                    onChange={(e) => setAvgHrInput(e.target.value.replace(/\D/g, '').slice(0, 3))}
                    placeholder="Opsional, mis. 145"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <Field
                    label="Durasi"
                    hint="Format JJ:MM:DD"
                    inputMode="numeric"
                    value={duration}
                    onChange={(e) => setDuration(maskDuration(e.target.value))}
                    placeholder="00:35:00"
                    autoComplete="off"
                  />
                  <Field
                    label="Jarak"
                    term="km"
                    hint="Contoh 5,0"
                    inputMode="decimal"
                    value={distance}
                    onChange={(e) => setDistance(e.target.value)}
                    placeholder="5,0"
                    autoComplete="off"
                  />
                </div>

                <SelectField
                  label="Jenis aktivitas"
                  value={workoutType}
                  onChange={(e) => setWorkoutType(e.target.value as WorkoutType)}
                >
                  {TYPES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </SelectField>

                {activeShoes.length > 0 && (
                  <SelectField
                    label="Sepatu aktif"
                    value={shoeId}
                    onChange={(e) => setShoeId(e.target.value)}
                  >
                    {activeShoes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                        {s.isDefault ? ' (Utama)' : ''}
                      </option>
                    ))}
                  </SelectField>
                )}

                <div>
                  <div className="flex items-center justify-between text-sm font-semibold text-zinc-200">
                    <span>
                      Tingkat usaha <span className="font-normal text-zinc-400">(RPE 1–10)</span>
                    </span>
                    {rpe != null && (
                      <span className="font-mono text-xs text-[#BEF264] tabular-nums">
                        RPE {rpe}/10
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 grid grid-cols-5 gap-2">
                    {RPE_VALUES.map((n) => {
                      const on = rpe === n;
                      return (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setRpe(on ? null : n)}
                          className={`min-h-[44px] rounded-xl border font-mono text-sm font-bold tabular-nums transition ${
                            on
                              ? 'border-transparent bg-[#BEF264] text-[#09090B]'
                              : 'border-white/10 bg-[#18181D] text-zinc-300 hover:border-white/20'
                          }`}
                        >
                          {n}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Field
                  label="Catatan sesi"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Opsional, mis. kaki terasa ringan & napas stabil"
                />

                <PrimaryButton type="submit" disabled={saving || Boolean(successMsg)}>
                  {saving ? 'Menyimpan...' : 'Simpan & Tandai Selesai'}
                </PrimaryButton>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="rounded-2xl border border-white/10 bg-[#18181D] p-3.5 text-xs leading-relaxed text-zinc-300">
                  <div className="flex items-center gap-1.5 font-bold text-white">
                    <HeartPulse size={14} className="text-[#BEF264]" aria-hidden />
                    <span>Tautkan Rekaman Jam / GPS</span>
                  </div>
                  <p className="mt-1 text-zinc-400">
                    Berkas `.FIT` atau `.GPX` yang diimpor akan otomatis ditautkan ke sesi{' '}
                    <strong className="text-zinc-200">{sessionTitle}</strong> dan menandai jadwal selesai.
                  </p>
                </div>

                {activeShoes.length > 0 && (
                  <SelectField
                    label="Sepatu aktif"
                    value={shoeId}
                    onChange={(e) => setShoeId(e.target.value)}
                  >
                    {activeShoes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                        {s.isDefault ? ' (Utama)' : ''}
                      </option>
                    ))}
                  </SelectField>
                )}

                <label className="flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[#BEF264] px-4 py-2 font-display text-sm font-extrabold text-[#09090B] shadow-[0_0_20px_rgba(190,242,100,0.2)] transition hover:bg-[#d4fc82]">
                  <Upload size={16} strokeWidth={2.4} aria-hidden />
                  <span>{parsingFiles ? 'Membaca berkas...' : 'Pilih Berkas .FIT / .GPX'}</span>
                  <input
                    type="file"
                    accept=".fit,.gpx"
                    multiple
                    disabled={parsingFiles || Boolean(successMsg)}
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                </label>
              </div>
            )}
          </div>
        )}

        {pendingImport && (
          <ImportConfirmationModal
            items={pendingImport.items}
            skipped={pendingImport.skipped}
            saving={savingImport}
            onChangeItem={(id, patch) => {
              setPendingImport((prev) =>
                prev
                  ? {
                      ...prev,
                      items: prev.items.map((it) => (it.id === id ? { ...it, ...patch } : it)),
                    }
                  : prev,
              );
            }}
            onConfirm={handleConfirmImport}
            onCancel={() => setPendingImport(null)}
          />
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
