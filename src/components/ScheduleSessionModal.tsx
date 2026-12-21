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
import { detectPatternFromPlanSession, PATTERN_PROFILES } from '../analytics/sessionPatterns';
import { finalizeWorkout } from '../analytics/workload';
import { db } from '../db/database';
import { isDuplicate } from '../db/validate';
import { analyzeFitImport, analyzeGpxImport } from '../parsers/analyzeImport';
import { parseDuration } from '../parsers/manual';
import { formatHrWithZone, resolveMaxHr, ZONE_LABEL, zoneRestingHr } from '../plans/hrZones';
import { formatDateId, type PlanSession } from '../plans/schedule';
import { getSessionTipsAndRules } from '../plans/scheduleAdherence';
import {
  calcBaseCadenceSpm,
  PATTERN_BADGE_LABEL,
  PRIMARY_METRIC_LABEL,
} from '../plans/sessionGuidance';
import { getDisplayZoneBpm, summarizeWorkout } from '../plans/workoutTypes';
import { distanceToKm } from '../analytics/predictor';
import {
  applyCheckpointMatch,
  matchBatchWorkoutsToCheckpoints,
  resolveBatchLinkedIndex,
  type CheckpointWorkoutInput,
  type PendingCheckpointConfirm,
} from '../plans/raceCheckpoints';
import {
  completeScheduleSessionState,
  getLastScheduleSaveError,
  loadScheduleState,
  saveScheduleState,
} from '../plans/scheduleStore';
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
    return /interval|vo2|rep|billat|fartlek/i.test(session.name) ? 'interval' : 'tempo';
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
  const [duplicateCandidate, setDuplicateCandidate] = useState<Workout | null>(null);
  const [linkingDuplicate, setLinkingDuplicate] = useState(false);
  const [pendingImport, setPendingImport] = useState<{
    items: PendingImportItem[];
    skipped: ImportSkippedItem[];
  } | null>(null);
  const [pendingCpQueue, setPendingCpQueue] = useState<PendingCheckpointConfirm[]>([]);
  const pendingCpConfirm = pendingCpQueue[0] ?? null;

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const prevOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!open) return;
    if (!justOpened && successMsg) return;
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
    setDuplicateCandidate(null);
    setPendingImport(null);
    setPendingCpQueue([]);
  }, [open, session.id, session.durationMin, session.distanceKm, session.kind, session.hr?.[0], session.hr?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!successMsg || pendingCpQueue.length > 0) return;
    const timer = window.setTimeout(() => {
      onCloseRef.current();
    }, 1150);
    return () => window.clearTimeout(timer);
  }, [successMsg, pendingCpQueue.length]);

  const tipsAndRules = useMemo(
    () => getSessionTipsAndRules(session, profile, workouts),
    [session, profile, workouts],
  );
  const baseCadenceInfo = useMemo(
    () => calcBaseCadenceSpm(workouts),
    [workouts],
  );

  if (!open) return null;

  const showName =
    session.name && session.kind !== 'race' && !['Easy Run', 'Long Run'].includes(session.name);
  const rawTitle =
    session.kind === 'rest'
      ? session.name || KIND_LABEL.rest
      : session.convertedFrom || session.test === 'maf'
        ? session.name
        : `${KIND_LABEL[session.kind]}${showName ? ` · ${session.name}` : ''}`;
  const sessionTitle = stripMarkdown(rawTitle);

  const maxHr = resolveMaxHr(profile, workouts);
  const restHr = zoneRestingHr(profile);
  const hrTuple: [number, number] | null =
    session.kind !== 'rest' && next.hr
      ? [next.hr[0], session.hr?.[1] ?? next.hr[1]]
      : null;

  // Gunakan rentang display non-overlap jika zona HR bisa dikenali dari blok utama atau session.hr
  const primaryDisplayHr: [number, number] | null = (() => {
    if (!hrTuple || session.kind === 'rest' || session.ignoreHr) return null;
    if (session.structuredSteps?.length) {
      const mainWork = session.structuredSteps
        .flatMap((b) => (b.type === 'step' ? [b] : b.steps))
        .find((s) => s.kind === 'run' && s.targetType === 'hr_zone' && s.hrZone && !s.ignoreHr);
      if (mainWork?.hrZone) {
        return getDisplayZoneBpm(mainWork.hrZone, maxHr ?? 195, restHr);
      }
    }
    return hrTuple;
  })();

  const formattedHr =
    session.kind !== 'rest' && !session.ignoreHr
      ? formatHrWithZone(primaryDisplayHr, session.zone, maxHr, restHr)
      : null;
  const targetHrText =
    session.kind === 'rest'
      ? 'Tanpa beban lari'
      : session.ignoreHr
        ? 'HR: diabaikan (fokus form)'
        : (formattedHr ?? (session.zone ? ZONE_LABEL[session.zone] : 'Sesuaikan RPE'));

  // Sinkronisasi jarak/durasi dari penjumlahan tiap blok (durasi / pace midpoint) bila tersedia.
  const isFixedTarget = session.kind === 'race' || session.checkpointRole != null;
  const defaultPaceMid =
    session.pace && session.pace[0] > 0 && session.pace[1] > 0
      ? Math.round((session.pace[0] + session.pace[1]) / 2)
      : 390;
  const blockSummary =
    session.kind !== 'rest' && session.structuredSteps && session.structuredSteps.length > 0
      ? summarizeWorkout(session.structuredSteps, maxHr ?? 195, restHr, defaultPaceMid)
      : null;
  const displayDistanceKm =
    !isFixedTarget && blockSummary && blockSummary.distanceKm > 0
      ? blockSummary.distanceKm
      : session.distanceKm;
  const displayDurationMin =
    !isFixedTarget && blockSummary && blockSummary.durationMin > 0
      ? blockSummary.durationMin
      : (next.durationMin ?? session.durationMin);

  const targetDistanceOrDuration =
    session.kind === 'rest'
      ? 'Pemulihan Penuh'
      : session.kind === 'race'
        ? profile.targetDistance
        : displayDistanceKm != null
          ? `${displayDistanceKm.toFixed(1)} km${displayDurationMin != null ? ` · ${Math.round(displayDurationMin)} mnt` : ''}`
          : displayDurationMin != null
            ? `${Math.round(displayDurationMin)} menit`
            : 'Sesuai panduan';

  const cadenceText = session.targetCadenceSpm
    ? `${session.targetCadenceSpm[0]}–${session.targetCadenceSpm[1]} spm`
    : null;
  const rpeText = session.targetRpe
    ? session.targetRpe[0] === session.targetRpe[1]
      ? `RPE ${session.targetRpe[0]}`
      : `RPE ${session.targetRpe[0]}–${session.targetRpe[1]}`
    : null;
  const headerBadgeLabel = session.sessionPattern
    ? PATTERN_BADGE_LABEL[session.sessionPattern]
    : PATTERN_PROFILES[detectPatternFromPlanSession(session)].chipLabel;

  const hasSeparateCoreBlock =
    session.kind !== 'rest' &&
    Boolean(session.structuredSteps?.length) &&
    (session.structuredSteps!.some((b) => b.type === 'repeat') ||
      session.structuredSteps!.some(
        (b) => b.type === 'step' && (b.kind === 'warmup' || b.kind === 'cooldown'),
      ) ||
      (session.sessionPattern != null &&
        ['tempo', 'vo2max', 'race_pace', 'cadence', 'strides', 'easy_strides'].includes(
          session.sessionPattern,
        ) &&
        session.structuredSteps!.length > 1));
  const coreLabelSuffix = hasSeparateCoreBlock ? ' (Inti)' : '';

  // Deduplikasi baris note agar tidak mengulang teks yang sudah tampil pada daftar langkah atau banner alasan penyesuaian.
  const normalizedStepsSet = new Set(
    session.steps.map((s) => s.trim().toLowerCase().replace(/\s+/g, ' ')),
  );
  const normalizedAdaptReason = session.sleepAdaptation?.reason
    ? session.sleepAdaptation.reason.trim().toLowerCase().replace(/\s+/g, ' ')
    : '';
  const hasAdaptBanner = Boolean(
    session.sleepAdaptation &&
      (session.sleepAdaptation.mode !== 'normal' ||
        Boolean(session.sleepAdaptation.swappedWithDate)),
  );
  const uniqueNoteLines = (session.note ?? '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      const norm = line.toLowerCase().replace(/\s+/g, ' ');
      if (normalizedStepsSet.has(norm)) return false;
      for (const st of normalizedStepsSet) {
        if (st.includes(norm) || (norm.length >= 20 && norm.includes(st))) return false;
      }
      if (
        hasAdaptBanner &&
        normalizedAdaptReason &&
        (norm === normalizedAdaptReason ||
          (norm.length >= 20 && normalizedAdaptReason.includes(norm)) ||
          (normalizedAdaptReason.length >= 20 && norm.includes(normalizedAdaptReason)))
      ) {
        return false;
      }
      return true;
    });
  const measurableTargets: string[] = [];
  if (session.kind !== 'rest') {
    if (session.primaryMetric) {
      measurableTargets.push(`Prioritas utama: ${PRIMARY_METRIC_LABEL[session.primaryMetric]}`);
    }
    if (next.paceText) measurableTargets.push(`Pace: ${next.paceText}`);
    measurableTargets.push(
      session.ignoreHr ? 'HR: diabaikan (fokus form)' : `HR: ${targetHrText}`,
    );
    if (cadenceText) {
      measurableTargets.push(
        `Kadens: ${cadenceText}${baseCadenceInfo.isEstimated ? ' (estimasi awal)' : ''}`,
      );
    }
    if (rpeText) measurableTargets.push(`Usaha: ${rpeText}`);
  }
  const hasStructureCard =
    session.steps.length > 0 ||
    measurableTargets.length > 0 ||
    (session.formCues?.length ?? 0) > 0 ||
    uniqueNoteLines.length > 0;
  const hasPatternTips = (session.executionTips?.length ?? 0) > 0;

  const dateText = next.isToday
    ? `Hari ini · ${formatDateId(session.date)}`
    : next.dayLabel === 'Besok'
      ? `Besok · ${formatDateId(session.date)}`
      : formatDateId(session.date);

  const markSessionCompleted = (
    workoutId: string,
    completedAt: number,
    savedWorkout?: CheckpointWorkoutInput,
  ) => {
    const current = loadScheduleState();
    const nextState = completeScheduleSessionState(current, session, workoutId, completedAt);
    if (savedWorkout) {
      const withLink: CheckpointWorkoutInput = {
        ...savedWorkout,
        id: workoutId,
        linkedScheduleId: session.id,
      };
      const res = matchBatchWorkoutsToCheckpoints(nextState, [withLink], profile);
      if (res.changed && !saveScheduleState(res.state)) {
        setErrorMsg(getLastScheduleSaveError() ?? 'Gagal menyimpan tautan checkpoint ke jadwal.');
      }
      if (res.pendingConfirms.length > 0) {
        setPendingCpQueue((prev) => [...prev, ...res.pendingConfirms]);
      }
    }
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
      markSessionCompleted(String(newId), ts, workout);
      setSuccessMsg('Sesi selesai! Data latihan & jarak tempuh sepatu telah diperbarui.');
      onSaved();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan hasil sesi.');
    } finally {
      setSaving(false);
    }
  };

  const handleLinkExistingDuplicate = async () => {
    if (!duplicateCandidate || duplicateCandidate.id == null) return;
    setLinkingDuplicate(true);
    setErrorMsg(null);
    try {
      await db.workouts.update(duplicateCandidate.id, { linkedScheduleId: session.id });
      markSessionCompleted(String(duplicateCandidate.id), duplicateCandidate.date, duplicateCandidate);
      setDuplicateCandidate(null);
      setSuccessMsg('Aktivitas berhasil ditautkan & jadwal ditandai selesai.');
      onSaved();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menautkan aktivitas.');
    } finally {
      setLinkingDuplicate(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const files = Array.from(input.files ?? []);
    if (files.length === 0) return;

    setParsingFiles(true);
    setErrorMsg(null);
    setDuplicateCandidate(null);
    try {
      const existing = await db.workouts.toArray();
      const batchPool: { date: number; distanceKm: number }[] = [];
      const items: PendingImportItem[] = [];
      const skipped: ImportSkippedItem[] = [];
      let foundUnlinkedRun: Workout | null = null;
      let syncedLinkedExisting: Workout | null = null;
      const defaultType = mapSessionKindToWorkoutType(session);
      const defaultRunSubType: RunningWorkoutType = defaultType !== 'walk' ? defaultType : 'easy';

      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        try {
          const hrOpts = { restingHr: profile.restingHr, hrMethod: profile.hrMethod };
          const analyzed = /\.fit$/i.test(file.name)
            ? analyzeFitImport(await file.arrayBuffer(), profile.maxHr, hrOpts)
            : analyzeGpxImport(await file.text(), profile.maxHr, undefined, hrOpts);

          const matchedExisting = existing.find((w) =>
            isDuplicate([{ date: w.date, distanceKm: w.distanceKm }], analyzed.draft),
          );
          if (matchedExisting) {
            if (matchedExisting.workoutType === 'walk') {
              skipped.push({
                fileName: file.name,
                reason:
                  'Aktivitas ini sudah tercatat sebagai Jalan Kaki (non-lari), sehingga tidak otomatis menandai jadwal lari selesai.',
              });
            } else if (matchedExisting.linkedScheduleId === session.id) {
              syncedLinkedExisting = matchedExisting;
              skipped.push({
                fileName: file.name,
                reason:
                  'Aktivitas ini sudah tercatat dan tertaut ke jadwal ini. Status selesai sedang diselaraskan.',
              });
            } else if (matchedExisting.linkedScheduleId) {
              foundUnlinkedRun = foundUnlinkedRun ?? matchedExisting;
              skipped.push({
                fileName: file.name,
                reason:
                  'Aktivitas lari ini sudah tercatat di Riwayat (tertaut ke jadwal lain). Anda bisa menautkannya ke sesi ini di bawah.',
              });
            } else {
              foundUnlinkedRun = foundUnlinkedRun ?? matchedExisting;
              skipped.push({
                fileName: file.name,
                reason:
                  'Aktivitas lari ini sudah tercatat di Riwayat, tetapi belum tertaut ke jadwal ini. Ketuk tombol di bawah untuk menautkannya.',
              });
            }
            continue;
          }

          if (isDuplicate(batchPool, analyzed.draft)) {
            skipped.push({
              fileName: file.name,
              reason: 'Berkas duplikat dalam pilihan impor yang sama.',
            });
            continue;
          }

          batchPool.push({ date: analyzed.draft.date, distanceKm: analyzed.draft.distanceKm });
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
        if (syncedLinkedExisting && syncedLinkedExisting.id != null) {
          markSessionCompleted(String(syncedLinkedExisting.id), syncedLinkedExisting.date);
          setSuccessMsg('Sesi ini sudah tercatat & tertaut. Status jadwal telah diselaraskan.');
          onSaved();
          return;
        }
        if (foundUnlinkedRun) {
          setDuplicateCandidate(foundUnlinkedRun);
        }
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
      const linkedIdx = resolveBatchLinkedIndex(
        pendingImport.items.map((item) => ({ date: item.analyzed.draft.date })),
        session.date,
      );
      const toSave = pendingImport.items.map((item, idx) =>
        finalizeWorkout(
          {
            ...item.analyzed.draft,
            workoutType: item.selectedType,
            rpe: item.rpe,
            ...(idx === linkedIdx ? { linkedScheduleId: session.id } : {}),
            ...(shoeId ? { shoeId } : {}),
          },
          profile,
        ),
      );

      let savedWorkouts: CheckpointWorkoutInput[] = [];
      if (toSave.length === 1) {
        const id = await db.workouts.add(toSave[0]);
        savedWorkouts = [{ ...toSave[0], id }];
      } else {
        const keys = await db.workouts.bulkAdd(toSave, { allKeys: true });
        savedWorkouts = toSave.map((w, i) => ({
          ...w,
          id: Array.isArray(keys) ? keys[i] : undefined,
        }));
      }

      if (linkedIdx >= 0 && savedWorkouts[linkedIdx]?.id != null) {
        const linked = savedWorkouts[linkedIdx];
        const remaining = savedWorkouts.filter((w, i) => i !== linkedIdx && w.id != null);
        markSessionCompleted(String(linked.id), linked.date, linked);
        if (remaining.length > 0) {
          const res = matchBatchWorkoutsToCheckpoints(loadScheduleState(), remaining, profile);
          if (res.changed && !saveScheduleState(res.state)) {
            setErrorMsg(getLastScheduleSaveError() ?? 'Gagal menyimpan tautan checkpoint ke jadwal.');
          }
          if (res.pendingConfirms.length > 0) {
            setPendingCpQueue((prev) => [...prev, ...res.pendingConfirms]);
          }
          onScheduleChanged?.();
        }
        setSuccessMsg('Berkas diimpor & jadwal otomatis ditandai selesai.');
      } else {
        const validSaved = savedWorkouts.filter((w) => w.id != null);
        if (validSaved.length > 0) {
          const res = matchBatchWorkoutsToCheckpoints(loadScheduleState(), validSaved, profile);
          if (res.changed && !saveScheduleState(res.state)) {
            setErrorMsg(getLastScheduleSaveError() ?? 'Gagal menyimpan tautan checkpoint ke jadwal.');
          }
          if (res.pendingConfirms.length > 0) {
            setPendingCpQueue((prev) => [...prev, ...res.pendingConfirms]);
          }
          onScheduleChanged?.();
        }
        setSuccessMsg(
          `${validSaved.length} berkas diimpor (tidak ada yang sesuai tanggal sesi ini).`,
        );
      }
      setPendingImport(null);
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
              <span className="rounded-md border border-[#BEF264]/30 bg-[#BEF264]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#BEF264]">
                {headerBadgeLabel}
              </span>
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
            <dt className="text-[11px] font-medium text-zinc-400">
              Target Zona HR{coreLabelSuffix}
            </dt>
            <dd
              className={`mt-0.5 font-mono text-sm font-extrabold tabular-nums ${
                session.ignoreHr ? 'text-amber-300' : 'text-[#BEF264]'
              }`}
            >
              {targetHrText}
            </dd>
          </div>
          <div
            className={`rounded-2xl border border-white/10 bg-[#18181D] p-3 ${
              cadenceText || rpeText ? '' : 'col-span-2 sm:col-span-1'
            }`}
          >
            <dt className="text-[11px] font-medium text-zinc-400">
              Target Pace{coreLabelSuffix}
            </dt>
            <dd className="mt-0.5 font-mono text-sm font-extrabold tabular-nums text-zinc-100">
              {session.kind === 'rest'
                ? 'Istirahat / Jalan santai'
                : (next.paceText ?? (session.primaryMetric === 'cadence' ? 'Fokus kadens' : 'Ikuti HR'))}
            </dd>
          </div>
          {cadenceText && (
            <div className="rounded-2xl border border-white/10 bg-[#18181D] p-3">
              <dt className="text-[11px] font-medium text-zinc-400">
                Target Kadens{coreLabelSuffix}
              </dt>
              <dd className="mt-0.5 font-mono text-sm font-extrabold tabular-nums text-emerald-300">
                {cadenceText}
                {baseCadenceInfo.cadenceEstimated && (
                  <span className="ml-1 font-sans text-[10px] font-normal text-zinc-400">
                    (estimasi awal)
                  </span>
                )}
              </dd>
            </div>
          )}
          {rpeText && (
            <div
              className={`rounded-2xl border border-white/10 bg-[#18181D] p-3 ${
                cadenceText ? 'col-span-2 sm:col-span-1' : ''
              }`}
            >
              <dt className="text-[11px] font-medium text-zinc-400">
                Target RPE{coreLabelSuffix}
              </dt>
              <dd className="mt-0.5 font-mono text-sm font-extrabold tabular-nums text-amber-300">
                {rpeText}
              </dd>
            </div>
          )}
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
            {/* Catatan Alasan Penyesuaian di atas panduan sesi */}
            {session.sleepAdaptation &&
              (session.sleepAdaptation.mode !== 'normal' ||
                Boolean(session.sleepAdaptation.swappedWithDate)) && (
                <section
                  aria-label="Alasan penyesuaian sesi"
                  className={`rounded-2xl border p-3.5 text-xs ${
                    session.sleepAdaptation.mode === 'rest'
                      ? 'border-sky-400/35 bg-sky-500/[0.08] text-sky-100'
                      : 'border-amber-400/35 bg-amber-400/[0.08] text-amber-100'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-extrabold uppercase tracking-wider text-[#BEF264]">
                      {session.sleepAdaptation.mode === 'rest'
                        ? 'Penyesuaian Mode Rest'
                        : session.sleepAdaptation.mode === 'light'
                          ? 'Penyesuaian Mode Ringan'
                          : 'Jadwal Digeser (Swap Aman)'}
                    </span>
                    {session.sleepAdaptation.originalSnapshot &&
                      session.sleepAdaptation.originalSnapshot.kind !== 'rest' && (
                        <span className="font-mono text-[10px] text-zinc-300">
                          Asli: {session.sleepAdaptation.originalSnapshot.name}
                          {session.sleepAdaptation.originalSnapshot.durationMin != null
                            ? ` · ${Math.round(session.sleepAdaptation.originalSnapshot.durationMin)} mnt`
                            : ''}
                          {session.sleepAdaptation.originalSnapshot.distanceKm != null
                            ? ` · ${session.sleepAdaptation.originalSnapshot.distanceKm.toFixed(1)} km`
                            : ''}
                        </span>
                      )}
                  </div>
                  <p className="mt-1.5 leading-relaxed text-zinc-200">
                    {session.sleepAdaptation.reason}
                  </p>
                </section>
              )}

            {/* Struktur & Catatan Sesi */}
            {hasStructureCard && (
              <section className="space-y-3 rounded-2xl border border-white/10 bg-[#18181D] p-3.5 text-xs">
                <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-zinc-400">
                  <BookOpen size={13} className="text-[#BEF264]" aria-hidden />
                  <span>
                    {session.kind === 'rest'
                      ? 'Panduan Pemulihan Aktif'
                      : 'Struktur & Catatan Sesi'}
                  </span>
                </div>

                {session.steps.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-zinc-300">
                      1. Ringkasan Struktur
                    </div>
                    <ul className="space-y-1 leading-relaxed text-zinc-200">
                      {session.steps.map((step, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="font-mono text-[11px] font-bold text-[#BEF264]">
                            •
                          </span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {measurableTargets.length > 0 && (
                  <div className="space-y-1.5 border-t border-white/[0.06] pt-2.5">
                    <div className="text-[11px] font-bold text-zinc-300">
                      2. Target Terukur
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {measurableTargets.map((item) => (
                        <span
                          key={item}
                          className="rounded-lg border border-white/10 bg-[#121215] px-2 py-1 font-mono text-[11px] text-zinc-200"
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {session.formCues && session.formCues.length > 0 && (
                  <div className="space-y-1.5 border-t border-white/[0.06] pt-2.5">
                    <div className="text-[11px] font-bold text-zinc-300">
                      3. Fokus Teknik
                    </div>
                    <ul className="space-y-1 leading-relaxed text-zinc-300">
                      {session.formCues.map((cue, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="text-[#BEF264]" aria-hidden>•</span>
                          <span>{cue}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {uniqueNoteLines.length > 0 && (
                  <div className="space-y-1 border-t border-white/[0.06] pt-2.5 leading-relaxed text-zinc-300">
                    <div className="text-[11px] font-bold text-zinc-300">
                      4. Pemulihan &amp; Penyesuaian
                    </div>
                    {uniqueNoteLines.map((line, idx) => (
                      <p key={idx}>{line}</p>
                    ))}
                  </div>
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
                  restingHr={restHr}
                />
              </section>
            )}

            {/* Tips & Tricks Eksekusi */}
            <section className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-400">
                <Sparkles size={13} className="text-[#BEF264]" aria-hidden />
                <span>Tips &amp; Tricks Eksekusi</span>
              </div>

              {hasPatternTips ? (
                <div className="space-y-2 text-xs leading-relaxed text-zinc-200">
                  {session.executionTips!.map((tip, idx) => (
                    <div
                      key={tip.title}
                      className="rounded-2xl border border-white/[0.08] bg-[#18181D]/80 p-3.5"
                    >
                      <div
                        className={`flex items-center gap-1.5 font-bold ${
                          idx === 0
                            ? 'text-[#BEF264]'
                            : idx === 1
                              ? 'text-sky-400'
                              : 'text-amber-300'
                        }`}
                      >
                        <Activity size={13} aria-hidden />
                        <span>{tip.title}</span>
                      </div>
                      <p className="mt-1 text-zinc-300">{tip.body}</p>
                    </div>
                  ))}
                </div>
              ) : (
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
                      <span>Pemanasan Berdiri</span>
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
              )}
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
              <div
                role="alert"
                className="space-y-2.5 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-semibold text-rose-300"
              >
                <p>{errorMsg}</p>
                {duplicateCandidate && duplicateCandidate.id != null && (
                  <button
                    type="button"
                    disabled={linkingDuplicate}
                    onClick={handleLinkExistingDuplicate}
                    className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl bg-[#BEF264] px-3 py-1.5 font-display text-xs font-extrabold text-[#09090B] transition hover:bg-[#d4fc82] disabled:opacity-60"
                  >
                    {linkingDuplicate
                      ? 'Menautkan...'
                      : 'Tautkan ke Jadwal & Tandai Selesai'}
                  </button>
                )}
              </div>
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

        {pendingCpConfirm && (
          <div
            role="alertdialog"
            aria-label="Konfirmasi tautan checkpoint"
            className="mx-4 mb-4 space-y-2 rounded-2xl border border-sky-400/35 bg-sky-500/10 p-3.5 text-xs text-sky-100"
          >
            <p className="font-semibold">
              {pendingCpConfirm.reason === 'tie'
                ? 'Lebih dari satu checkpoint memiliki jarak tanggal sama. Pilih checkpoint yang sesuai:'
                : 'Aktivitas ini mendekati sesi checkpoint berblok. Tautkan ke checkpoint?'}
            </p>
            <div className="flex flex-wrap gap-2">
              {pendingCpConfirm.candidates.map((cand) => (
                <button
                  key={cand.checkpoint.id}
                  type="button"
                  onClick={() => {
                    const targetKm = distanceToKm(profile.targetDistance, profile.customDistanceKm);
                    const nextState = applyCheckpointMatch(
                      loadScheduleState(),
                      cand.checkpoint.id,
                      pendingCpConfirm.workout,
                      targetKm,
                    );
                    if (!saveScheduleState(nextState)) {
                      setErrorMsg(getLastScheduleSaveError() ?? 'Gagal menyimpan tautan checkpoint.');
                      return;
                    }
                    onScheduleChanged?.();
                    setPendingCpQueue((prev) => prev.slice(1));
                    setSuccessMsg('Aktivitas ditautkan ke checkpoint.');
                  }}
                  className="min-h-[36px] rounded-xl bg-[#BEF264] px-3 text-xs font-extrabold text-[#09090B]"
                >
                  {cand.checkpoint.role === 'dress_rehearsal' ? 'Gladi Resik' : 'Checkpoint TT'} ·{' '}
                  {cand.checkpoint.distanceKm} km
                  {cand.effectiveDate ? ` (${cand.effectiveDate})` : ''}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPendingCpQueue((prev) => prev.slice(1))}
                className="min-h-[36px] rounded-xl border border-white/15 bg-[#18181D] px-3 text-xs font-semibold text-zinc-200"
              >
                Lewati
              </button>
            </div>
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
