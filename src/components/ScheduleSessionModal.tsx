import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  HeartPulse,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
  Watch,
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
import { resolveMaxHr, zoneRestingHr } from '../plans/hrZones';
import { formatDateId, type PlanSession } from '../plans/schedule';
import { getSessionTipsAndRules } from '../plans/scheduleAdherence';
import {
  calcBaseCadenceSpm,
  PATTERN_BADGE_LABEL,
} from '../plans/sessionGuidance';
import {
  buildFallbackGarminBlocks,
  buildGarminMiniList,
  buildSessionGuidancePack,
  buildSessionHeroSpec,
  describeRpe,
  flattenInteractiveGarminBlocks,
  pickDefaultGarminSegmentId,
  resolveSessionModalCategory,
} from '../engine/planner/sessionModalGuide';
import { resolveEstimatedZonePaces } from '../engine/planner/programBuilder';
import { fmtPace } from '../engine/format';
import { summarizeWorkout } from '../plans/workoutTypes';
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
import { KIND_STYLE } from './workoutBuilderUtils';
import { Field, PrimaryButton, SegmentedTabs, SelectField } from './ui';
import { useDialog } from './useDialog';

type ModalTab = 'panduan' | 'input';
type InputMode = 'manual' | 'impor';

const MODAL_TABS = [
  { id: 'panduan' as const, label: 'Panduan & Tips' },
  { id: 'input' as const, label: 'Input Hasil' },
];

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
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);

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
    setSelectedSegmentId(null);
    setDate(session.date <= todayStr() ? session.date : todayStr());
    setDuration(fmtHms(Math.max(60, Math.round(dMin * 60))));
    setDistance(session.distanceKm != null ? session.distanceKm.toFixed(1).replace('.', ',') : '');
    setAvgHrInput(hrMid ? String(hrMid) : '');
    setWorkoutType(mapSessionKindToWorkoutType(session));
    setRpe(session.targetRpe ? Math.round((session.targetRpe[0] + session.targetRpe[1]) / 2) : 5);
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
  const estPaceMap = useMemo(() => {
    const resolvedMax = resolveMaxHr(profile, workouts) ?? 195;
    const resolvedRest = zoneRestingHr(profile);
    return resolveEstimatedZonePaces(workouts, resolvedMax, resolvedRest, Date.now(), false);
  }, [workouts, profile]);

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

  // Sinkronisasi jarak/durasi dari penjumlahan tiap blok bila pace aktual/target tersedia.
  const isFixedTarget = session.kind === 'race' || session.checkpointRole != null;
  const hasSessionPace = Boolean(
    session.pace && session.pace[0] > 0 && session.pace[1] > 0,
  );
  const defaultPaceMid = hasSessionPace
    ? Math.round((session.pace![0] + session.pace![1]) / 2)
    : 390;
  const blockSummary =
    session.kind !== 'rest' && session.structuredSteps && session.structuredSteps.length > 0
      ? summarizeWorkout(session.structuredSteps, maxHr ?? 195, restHr, defaultPaceMid)
      : null;
  const displayDistanceKm =
    !isFixedTarget && hasSessionPace && blockSummary && blockSummary.distanceKm > 0
      ? blockSummary.distanceKm
      : session.distanceKm != null && session.distanceKm > 0
        ? session.distanceKm
        : null;
  const displayDurationMin =
    !isFixedTarget && blockSummary && blockSummary.durationMin > 0
      ? blockSummary.durationMin
      : (next.durationMin ?? session.durationMin);

  const hasDisplayDistance =
    session.kind !== 'rest' && displayDistanceKm != null && displayDistanceKm > 0;
  const headerMetaParts: string[] = [];
  if (session.kind !== 'rest' && displayDurationMin != null && displayDurationMin > 0) {
    headerMetaParts.push(`Durasi ${Math.round(displayDurationMin)} mnt`);
  }
  if (hasDisplayDistance) {
    headerMetaParts.push(`Jarak ${displayDistanceKm!.toFixed(1)} km`);
  }

  const cadenceText = session.targetCadenceSpm
    ? `${session.targetCadenceSpm[0]}–${session.targetCadenceSpm[1]} spm`
    : null;
  const headerBadgeLabel = session.sessionPattern
    ? PATTERN_BADGE_LABEL[session.sessionPattern]
    : PATTERN_PROFILES[detectPatternFromPlanSession(session)].chipLabel;

  const modalCategory = resolveSessionModalCategory(session);
  const estPaceEntry =
    modalCategory === 'recovery'
      ? estPaceMap.recovery
      : modalCategory === 'easy'
        ? estPaceMap.easy
        : modalCategory === 'long'
          ? estPaceMap.long
          : modalCategory === 'tempo'
            ? estPaceMap.tempo
            : modalCategory === 'vo2max'
              ? estPaceMap.vo2
              : null;

  // Est. Pace non-race selalu berasal dari riwayat zona 60 hari / turunan lintas zona,
  // TIDAK PERNAH dari targetTimeSec.
  const effectiveEstPaceRange: [number, number] | null =
    session.kind === 'race' || session.kind === 'rest'
      ? null
      : hasSessionPace
        ? [session.pace![0], session.pace![1]]
        : estPaceEntry?.range ?? null;
  const estPaceText: string | null = effectiveEstPaceRange
    ? effectiveEstPaceRange[0] === effectiveEstPaceRange[1]
      ? `${fmtPace(effectiveEstPaceRange[0])} /km`
      : `${fmtPace(effectiveEstPaceRange[0])}–${fmtPace(effectiveEstPaceRange[1])} /km`
    : null;
  const estPaceSourceLabel: string | null = (() => {
    if (!effectiveEstPaceRange) return null;
    if (
      estPaceEntry &&
      (!hasSessionPace ||
        (session.pace![0] === estPaceEntry.range[0] &&
          session.pace![1] === estPaceEntry.range[1]))
    ) {
      return estPaceEntry.sourceLabel;
    }
    return hasSessionPace ? 'pace sesi' : (estPaceEntry?.sourceLabel ?? null);
  })();

  // Target pace lomba hanya boleh dihitung dari targetTimeSec untuk kind === 'race'.
  const targetRaceKm = distanceToKm(profile.targetDistance, profile.customDistanceKm);
  const racePaceSec =
    session.kind === 'race' && profile.targetTimeSec > 0 && targetRaceKm > 0
      ? Math.round(profile.targetTimeSec / targetRaceKm)
      : null;
  const racePaceText =
    session.kind === 'race'
      ? (next.paceText ?? (racePaceSec != null ? `${fmtHms(racePaceSec)} /km` : null))
      : null;
  const racePaceRange: [number, number] | null =
    session.kind === 'race'
      ? hasSessionPace
        ? [session.pace![0], session.pace![1]]
        : racePaceSec != null
          ? [racePaceSec, racePaceSec]
          : null
      : null;

  const sessionForGuide = {
    ...session,
    hr: hrTuple ?? session.hr,
  };
  const heroSpec = buildSessionHeroSpec({
    session: sessionForGuide,
    maxHr: maxHr ?? 195,
    restingHr: restHr,
    displayDurationMin,
    displayDistanceKm,
    paceText: session.kind === 'race' ? null : estPaceText,
    paceSourceLabel: session.kind === 'race' ? null : estPaceSourceLabel,
    racePaceText,
    raceDistanceLabel: session.kind === 'race' ? profile.targetDistance : null,
    cadenceText,
    cadenceEstimated: baseCadenceInfo.cadenceEstimated,
  });
  const guidancePack = buildSessionGuidancePack(
    sessionForGuide,
    baseCadenceInfo.spm,
    displayDurationMin,
  );

  const garminBlocks =
    session.kind === 'rest'
      ? []
      : session.structuredSteps && session.structuredSteps.length > 0
        ? session.structuredSteps
        : buildFallbackGarminBlocks({
            category: heroSpec.category,
            durationMin: displayDurationMin,
            distanceKm: displayDistanceKm,
            maxHr: maxHr ?? 195,
            restingHr: restHr,
            estPaceRange: effectiveEstPaceRange,
            racePaceRange,
            raceDistanceKm: targetRaceKm > 0 ? targetRaceKm : null,
          });
  const garminMiniRows = buildGarminMiniList(
    garminBlocks,
    maxHr ?? 195,
    restHr,
    heroSpec.category,
    {
      estPaceRange: effectiveEstPaceRange,
      racePaceText,
      raceDistanceKm: session.kind === 'race' ? (displayDistanceKm ?? targetRaceKm) : null,
    },
  );
  const garminSegments = flattenInteractiveGarminBlocks(
    garminBlocks,
    maxHr ?? 195,
    restHr,
    heroSpec.category,
    effectiveEstPaceRange,
  );
  const defaultGarminSegId = pickDefaultGarminSegmentId(garminSegments);
  const activeGarminSegment =
    garminSegments.find((seg) => seg.id === (selectedSegmentId ?? defaultGarminSegId)) ??
    garminSegments[0] ??
    null;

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
    if (tab !== 'input' || inputMode !== 'manual') return;
    const submitter =
      typeof SubmitEvent !== 'undefined' && e.nativeEvent instanceof SubmitEvent
        ? e.nativeEvent.submitter
        : null;
    if (submitter && submitter.getAttribute('data-action') !== 'manual-submit') return;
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
      className="sheet-backdrop-in fixed inset-0 z-[100] flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-session-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="sheet-panel-in flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-[#262A24] bg-[#0D0E0C] shadow-2xl sm:rounded-2xl"
      >
        {/* Header Ringkas (Fixed / Non-scrolling) */}
        <div className="shrink-0 border-b border-[#262A24] bg-[#0D0E0C] px-5 pb-3.5 pt-3 sm:pt-4">
          <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-full bg-[#262A24] sm:hidden" />
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-400">
                <CalendarDays size={13} strokeWidth={1.75} className="text-accent" aria-hidden />
                <span className="tabular-nums">{dateText}</span>
                <span className="rounded-md border border-[#262A24] bg-[#171916] px-2 py-0.5 text-[11px] font-semibold text-zinc-200">
                  {headerBadgeLabel}
                </span>
              </div>
              <h2
                id="schedule-session-modal-title"
                className="mt-1 font-display text-lg font-extrabold leading-snug text-white sm:text-xl"
              >
                {sessionTitle}
              </h2>
              {headerMetaParts.length > 0 && (
                <p className="mt-1 font-mono text-xs font-medium tabular-nums text-zinc-400">
                  {headerMetaParts.join(' · ')}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup modal detail sesi"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-[#171916] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X size={20} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6 pt-4">
          {/* Kartu Hero "Fokus Utama": 1 metrik primer besar + 2 metrik pendukung */}
          <section
            aria-label="Fokus Utama"
            className="rounded-2xl border border-[#262A24] bg-[#171916] p-4"
          >
            <div className="text-[11px] font-bold uppercase tracking-wider text-accent">
              {heroSpec.eyebrow}
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-zinc-400">{heroSpec.primary.label}</div>
                <div
                  className={`mt-0.5 font-mono text-2xl font-extrabold leading-tight tabular-nums sm:text-[26px] ${
                    heroSpec.primary.tone === 'neutral' ? 'text-zinc-100' : 'text-accent'
                  }`}
                >
                  {heroSpec.primary.value}
                </div>
                {heroSpec.primary.sub && (
                  <div className="mt-1 text-xs font-medium text-zinc-300">
                    {heroSpec.primary.sub}
                  </div>
                )}
              </div>
            </div>

            <div className="mt-3.5 grid grid-cols-2 gap-3 border-t border-[#262A24] pt-3">
              {heroSpec.supporting.map((item) => (
                <div key={item.label} className="min-w-0">
                  <div className="text-[11px] font-medium text-zinc-400">{item.label}</div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-zinc-100">
                    {item.value}
                  </div>
                  {item.sub && (
                    <div className="mt-0.5 text-[11px] text-zinc-400">{item.sub}</div>
                  )}
                </div>
              ))}
            </div>

            {heroSpec.summaryNote && (
              <p className="mt-3 border-t border-[#262A24] pt-2.5 text-[11px] leading-relaxed text-zinc-400">
                {heroSpec.summaryNote}
              </p>
            )}
          </section>

          {/* Tab Panduan & Tips vs Input Hasil */}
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
              {/* Catatan Alasan Penyesuaian bila ada adaptasi */}
              {session.sleepAdaptation &&
                (session.sleepAdaptation.mode !== 'normal' ||
                  Boolean(session.sleepAdaptation.swappedWithDate)) && (
                  <section
                    aria-label="Alasan penyesuaian sesi"
                    className="rounded-2xl border border-amber-400/25 bg-[#171916] p-3.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-sans text-[11px] font-bold uppercase tracking-wider text-amber-300">
                        {session.sleepAdaptation.mode === 'rest'
                          ? 'Penyesuaian Mode Rest'
                          : session.sleepAdaptation.mode === 'light'
                            ? 'Penyesuaian Mode Ringan'
                            : 'Jadwal Digeser (Swap Aman)'}
                      </span>
                      {session.sleepAdaptation.originalSnapshot &&
                        session.sleepAdaptation.originalSnapshot.kind !== 'rest' && (
                          <span className="font-mono text-[11px] tabular-nums text-zinc-400">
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
                    <p className="mt-1.5 leading-relaxed text-zinc-300">
                      {session.sleepAdaptation.reason}
                    </p>
                  </section>
                )}

              {/* Struktur Sesi + Parameter Blok Garmin Interaktif */}
              {(garminSegments.length > 0 || session.steps.length > 0) && (
                <section
                  aria-label="Struktur Sesi dan Parameter Blok Garmin"
                  className="space-y-3 rounded-2xl border border-[#262A24] bg-[#171916] p-4 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-300">
                      <Watch size={13} strokeWidth={1.75} className="text-accent" aria-hidden />
                      <span>
                        {session.kind === 'rest'
                          ? 'Panduan Pemulihan Aktif'
                          : 'Struktur & Blok Garmin'}
                      </span>
                    </div>
                    {garminSegments.length > 0 && (
                      <span className="text-[11px] text-zinc-400">Ketuk blok</span>
                    )}
                  </div>

                  {garminSegments.length > 0 ? (
                    <div className="space-y-3">
                      {/* Daftar mini siap-input Garmin (1 baris tipis per fase) */}
                      {garminMiniRows.length > 0 && (
                        <ul
                          aria-label="Ringkasan fase siap input Garmin"
                          className="divide-y divide-[#262A24]/70 border-y border-[#262A24]"
                        >
                          {garminMiniRows.map((row) => (
                            <li
                              key={row.id}
                              className="flex items-start gap-2 py-1.5 font-mono text-xs tabular-nums text-zinc-100"
                            >
                              <span
                                className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${KIND_STYLE[row.kind].dot}`}
                                aria-hidden
                              />
                              <span className="leading-snug">{row.text}</span>
                            </li>
                          ))}
                        </ul>
                      )}

                      {/* Grafik Bar Warna Garmin Interaktif */}
                      <div
                        role="group"
                        aria-label="Grafik blok latihan Garmin"
                        className="flex h-16 items-end gap-1 rounded-xl border border-[#262A24] bg-[#0D0E0C] p-2"
                      >
                        {garminSegments.map((seg) => {
                          const isSelected = activeGarminSegment?.id === seg.id;
                          const color = KIND_STYLE[seg.kind].fill;
                          return (
                            <button
                              key={seg.id}
                              type="button"
                              aria-pressed={isSelected}
                              aria-label={`${seg.label}: ${seg.durationText}${seg.hrText ? `, ${seg.hrText}` : ''}`}
                              onClick={() => setSelectedSegmentId(seg.id)}
                              onFocus={() => setSelectedSegmentId(seg.id)}
                              style={{ flexGrow: seg.weight, flexBasis: 0 }}
                              className="group flex h-full min-w-[14px] items-end rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                              <span
                                style={{
                                  height: `${Math.round(seg.heightRatio * 100)}%`,
                                  backgroundColor: color,
                                }}
                                className={`block w-full rounded-sm transition ${
                                  isSelected
                                    ? 'opacity-100 ring-2 ring-accent ring-offset-1 ring-offset-[#0D0E0C]'
                                    : 'opacity-70 group-hover:opacity-95'
                                }`}
                              />
                            </button>
                          );
                        })}
                      </div>

                      {/* Panel detail blok terpilih */}
                      {activeGarminSegment && (
                        <div
                          aria-live="polite"
                          className="space-y-2 rounded-xl border border-[#262A24] bg-[#0D0E0C] p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 text-xs font-bold text-white">
                              <span
                                className={`h-2 w-2 rounded-full ${KIND_STYLE[activeGarminSegment.kind].dot}`}
                                aria-hidden
                              />
                              <span>{activeGarminSegment.label}</span>
                            </span>
                            <span className="font-mono text-xs font-bold tabular-nums text-accent">
                              {activeGarminSegment.durationText}
                            </span>
                          </div>

                          <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-zinc-200">
                            {activeGarminSegment.hrText && (
                              <span className={activeGarminSegment.ignoreHr ? 'text-amber-300' : 'text-zinc-200'}>
                                {activeGarminSegment.hrText}
                              </span>
                            )}
                            {activeGarminSegment.paceText && (
                              <span className="text-accent">
                                {activeGarminSegment.paceLabel} {activeGarminSegment.paceText}
                              </span>
                            )}
                            {activeGarminSegment.cadenceText && (
                              <span className="text-sky-300">
                                {activeGarminSegment.cadenceText}
                              </span>
                            )}
                            {activeGarminSegment.rpeText && (
                              <span className="text-amber-300">
                                {activeGarminSegment.rpeText}
                              </span>
                            )}
                          </div>

                          {activeGarminSegment.note && (
                            <p className="text-[11px] leading-relaxed text-zinc-300">
                              {activeGarminSegment.note}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Legenda warna blok singkat */}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
                        <span className="inline-flex items-center gap-1">
                          <span className={`h-1.5 w-1.5 rounded-full ${KIND_STYLE.warmup.dot}`} aria-hidden />
                          WU
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className={`h-1.5 w-1.5 rounded-full ${KIND_STYLE.run.dot}`} aria-hidden />
                          Kerja
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className={`h-1.5 w-1.5 rounded-full ${KIND_STYLE.recover.dot}`} aria-hidden />
                          Pulih
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className={`h-1.5 w-1.5 rounded-full ${KIND_STYLE.cooldown.dot}`} aria-hidden />
                          CD
                        </span>
                      </div>
                    </div>
                  ) : (
                    <ul className="space-y-1.5 leading-relaxed text-zinc-200">
                      {session.steps.map((step, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
                          <span>{step}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}

              {/* Fokus Teknik (maks. 3 poin spesifik kategori) */}
              <section
                aria-label="Fokus Teknik"
                className="space-y-2.5 rounded-2xl border border-[#262A24] bg-[#171916] p-4 text-xs"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-300">
                  <BookOpen size={13} strokeWidth={1.75} className="text-accent" aria-hidden />
                  <span>Fokus Teknik</span>
                </div>
                <ul className="space-y-2 leading-relaxed text-zinc-200">
                  {guidancePack.formCues.map((cue, idx) => (
                    <li key={idx} className="flex items-start gap-2.5">
                      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#262A24] font-mono text-[11px] font-bold text-accent">
                        {idx + 1}
                      </span>
                      <span>{cue}</span>
                    </li>
                  ))}
                </ul>
              </section>

              {/* Tips Eksekusi (maks. 3 kartu ringkas spesifik kategori) */}
              <section aria-label="Tips Eksekusi" className="space-y-2.5 text-xs">
                <div className="flex items-center gap-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  <Sparkles size={13} strokeWidth={1.75} className="text-accent" aria-hidden />
                  <span>Tips Eksekusi</span>
                </div>
                <div className="space-y-2">
                  {guidancePack.executionTips.map((tip) => (
                    <article
                      key={tip.title}
                      className="rounded-2xl border border-[#262A24] bg-[#171916] p-3.5"
                    >
                      <div className="flex items-center gap-1.5 font-semibold text-zinc-100">
                        <Activity size={13} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden />
                        <span>{tip.title}</span>
                      </div>
                      <p className="mt-1 leading-relaxed text-zinc-400">{tip.body}</p>
                    </article>
                  ))}
                </div>
              </section>

              {/* Accordion Aturan Jadwal (tertutup secara default) */}
              <details className="group rounded-2xl border border-[#262A24] bg-[#171916]">
                <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-xs font-bold uppercase tracking-wider text-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent [&::-webkit-details-marker]:hidden">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck size={14} strokeWidth={1.75} className="text-sky-400" aria-hidden />
                    <span>Aturan Jadwal</span>
                  </span>
                  <ChevronDown
                    size={16}
                    strokeWidth={1.75}
                    aria-hidden
                    className="text-zinc-400 transition-transform duration-200 group-open:rotate-180"
                  />
                </summary>
                <div className="divide-y divide-[#262A24] border-t border-[#262A24] px-4 pb-3 pt-1 text-xs">
                  {tipsAndRules.scheduleRules.map((rule) => (
                    <div key={rule.title} className="py-2.5 last:pb-0">
                      <div className="font-semibold text-zinc-100">{rule.title}</div>
                      <p className="mt-0.5 leading-relaxed text-zinc-400">{rule.description}</p>
                    </div>
                  ))}
                </div>
              </details>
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
                  className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition ${
                    inputMode === 'manual'
                      ? 'border-accent/60 bg-accent/10 text-accent'
                      : 'border-[#262A24] bg-[#171916] text-zinc-400 hover:border-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  Manual Cepat
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInputMode('impor');
                    setErrorMsg(null);
                  }}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                    inputMode === 'impor'
                      ? 'border-accent/60 bg-accent/10 text-accent'
                      : 'border-[#262A24] bg-[#171916] text-zinc-400 hover:border-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  <Upload size={14} strokeWidth={1.75} aria-hidden />
                  <span>Impor .FIT / .GPX</span>
                </button>
              </div>

              {successMsg && (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-xl border border-accent/35 bg-accent/10 px-3.5 py-2.5 text-xs font-semibold text-accent"
                >
                  <CheckCircle2 size={15} strokeWidth={1.75} className="shrink-0" aria-hidden />
                  <span>{successMsg}</span>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="space-y-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-300"
                >
                  <p>{errorMsg}</p>
                  {duplicateCandidate && duplicateCandidate.id != null && (
                    <button
                      type="button"
                      disabled={linkingDuplicate}
                      onClick={handleLinkExistingDuplicate}
                      className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-accent/50 bg-accent/10 px-3 font-display text-xs font-bold text-accent transition hover:bg-accent/20 disabled:opacity-60"
                    >
                      {linkingDuplicate
                        ? 'Menautkan...'
                        : 'Tautkan ke Jadwal & Tandai Selesai'}
                    </button>
                  )}
                </div>
              )}

              {inputMode === 'manual' ? (
                <form
                  id="schedule-session-manual-form"
                  onSubmit={handleManualSubmit}
                  noValidate
                  className="space-y-3.5"
                >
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

                  <div className="rounded-2xl border border-[#262A24] bg-[#171916] p-3.5">
                    <div className="flex items-center justify-between gap-2 text-sm font-semibold text-zinc-200">
                      <label htmlFor="schedule-session-rpe-slider">
                        Tingkat usaha <span className="font-normal text-zinc-400">(RPE 1–10)</span>
                      </label>
                      <span className="font-mono text-sm font-extrabold tabular-nums text-accent">
                        {rpe != null ? `${rpe}/10` : '–'}
                      </span>
                    </div>
                    <input
                      id="schedule-session-rpe-slider"
                      type="range"
                      min={1}
                      max={10}
                      step={1}
                      value={rpe ?? 5}
                      onChange={(e) => setRpe(Number(e.target.value))}
                      className="mt-3 h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#262A24] accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    />
                    <div className="mt-2 flex items-center justify-between text-[11px] font-medium text-zinc-300">
                      <span>{describeRpe(rpe)}</span>
                      <span className="font-mono text-[11px] text-zinc-400">1 mudah · 10 maksimal</span>
                    </div>
                  </div>

                  <Field
                    label="Catatan sesi"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Opsional, mis. kaki terasa ringan & napas stabil"
                  />
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="border-b border-white/[0.08] pb-3.5 text-xs leading-relaxed text-zinc-300">
                    <div className="flex items-center gap-1.5 font-semibold text-white">
                      <HeartPulse size={14} strokeWidth={1.75} className="text-accent" aria-hidden />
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

                  <input
                    id="schedule-session-file-input"
                    type="file"
                    accept=".fit,.gpx"
                    multiple
                    disabled={parsingFiles || Boolean(successMsg)}
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                </div>
              )}
            </div>
          )}

          {pendingCpConfirm && (
            <div
              role="alertdialog"
              aria-label="Konfirmasi tautan checkpoint"
              className="mt-4 space-y-2 rounded-xl border border-sky-400/35 bg-sky-500/10 p-3.5 text-xs text-sky-100"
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
                    className="min-h-[44px] rounded-xl bg-accent px-3 text-xs font-extrabold text-[#0C0C0E]"
                  >
                    {cand.checkpoint.role === 'dress_rehearsal' ? 'Gladi Resik' : 'Checkpoint TT'} ·{' '}
                    {cand.checkpoint.distanceKm} km
                    {cand.effectiveDate ? ` (${cand.effectiveDate})` : ''}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setPendingCpQueue((prev) => prev.slice(1))}
                  className="min-h-[44px] rounded-xl border border-white/15 bg-[#0C0C0E] px-3 text-xs font-semibold text-zinc-200"
                >
                  Lewati
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Footer (1 CTA Lime #C6F432 + safe-area-inset-bottom) */}
        <div
          className="shrink-0 border-t border-[#262A24] bg-[#0D0E0C] px-5 pt-3"
          style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}
        >
          {tab === 'panduan' ? (
            <PrimaryButton
              key="panduan-to-input"
              type="button"
              onClick={(e) => {
                e.preventDefault();
                setTab('input');
              }}
            >
              Input Hasil &amp; Selesaikan Sesi
            </PrimaryButton>
          ) : inputMode === 'manual' ? (
            <PrimaryButton
              key="manual-submit"
              type="submit"
              form="schedule-session-manual-form"
              data-action="manual-submit"
              disabled={saving || Boolean(successMsg)}
            >
              {saving ? (
                <span className="inline-flex items-center justify-center gap-1.5">
                  <Loader2 size={14} strokeWidth={2.2} className="animate-spin" aria-hidden />
                  <span>Menyimpan…</span>
                </span>
              ) : (
                'Simpan & Tandai Selesai'
              )}
            </PrimaryButton>
          ) : (
            <label
              key="import-label"
              htmlFor="schedule-session-file-input"
              className={`flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2 font-display text-sm font-extrabold text-[#0D0E0C] transition hover:bg-[#d3f755] active:scale-[0.98] ${
                parsingFiles || Boolean(successMsg) ? 'pointer-events-none opacity-50' : ''
              }`}
            >
              {parsingFiles ? (
                <Loader2 size={14} strokeWidth={2.2} className="animate-spin" aria-hidden />
              ) : (
                <Upload size={16} strokeWidth={2.2} aria-hidden />
              )}
              <span>{parsingFiles ? 'Membaca berkas…' : 'Pilih Berkas .FIT / .GPX'}</span>
            </label>
          )}
        </div>

        {pendingImport && (
          <ImportConfirmationModal
            items={pendingImport.items}
            skipped={pendingImport.skipped}
            saving={savingImport}
            z="z-[110]"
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
