import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Trash2,
  X,
} from 'lucide-react';
import {
  SessionCategory,
  SingleStep,
  WORKOUT_PRESETS,
  WorkoutBlock,
  formatDuration,
  getDisplayZoneBpm,
  getZoneBpm,
  summarizeWorkout,
} from '../plans/workoutTypes';
import { extractWarmupCooldownFromNotes } from '../plans/customProgramModel';
import { formatDayMonthYear, isValidIso } from '../plans/schedule';
import { useDialog } from './useDialog';
import {
  DEFAULT_TITLES,
  DEFAULT_TITLE_BY_CATEGORY,
  finalizeWorkoutBlocks,
  hasComplexBlocks,
  inferClosestZone,
  moveStepInRepeat,
  moveWorkoutBlock,
  normalizeCompactKm,
  normalizeTimeDurationSec,
  reorderStepsInRepeat,
  reorderWorkoutBlocks,
  type StepNumericDrafts,
  type WorkoutBuilderInitialData,
  type WorkoutBuilderSavePayload,
} from './workoutBuilderUtils';
import {
  IntervalStepCard,
  StructuredWorkoutPreview,
  WorkoutProfileBar,
} from './IntervalStepEditor';

export { StructuredWorkoutPreview, type WorkoutBuilderInitialData };

interface Props {
  isOpen: boolean;
  initialDate: string; // YYYY-MM-DD
  initialData?: WorkoutBuilderInitialData;
  maxHr?: number;
  restingHr?: number | null;
  onClose: () => void;
  onDelete?: () => void;
  onSave: (payload: WorkoutBuilderSavePayload) => void;
}

export const WorkoutBuilderModal: React.FC<Props> = ({
  isOpen,
  initialDate,
  initialData,
  maxHr = 195,
  restingHr = 58,
  onClose,
  onDelete,
  onSave,
}) => {
  const titleId = useId();
  const dateInputId = useId();
  const dialogRef = useDialog<HTMLDivElement>(onClose, isOpen);

  const [date, setDate] = useState(initialData?.date ?? initialDate);
  const [category, setCategory] = useState<SessionCategory>(initialData?.category ?? 'easy');
  const [title, setTitle] = useState(initialData?.title ?? 'Easy Run');
  const [builderOpen, setBuilderOpen] = useState(false);

  // Compact mode states
  const [compactDurMode, setCompactDurMode] = useState<'time' | 'distance'>('time');
  const [compactSec, setCompactSec] = useState(1800);
  const [compactKm, setCompactKm] = useState(5);
  const [compactMinStr, setCompactMinStr] = useState('30');
  const [compactSecStr, setCompactSecStr] = useState('0');
  const [compactKmStr, setCompactKmStr] = useState('5');
  const [compactZone, setCompactZone] = useState<1 | 2 | 3 | 4 | 5>(2);

  // Garmin Builder states
  const [blocks, setBlocks] = useState<WorkoutBlock[]>(() =>
    structuredClone(WORKOUT_PRESETS.norwegian4x4.blocks),
  );
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [paceMinDraft, setPaceMinDraft] = useState<Record<string, string>>({});
  const [paceMaxDraft, setPaceMaxDraft] = useState<Record<string, string>>({});
  const [stepDrafts, setStepDrafts] = useState<Record<string, StepNumericDrafts>>({});
  const [notes, setNotes] = useState(initialData?.notes ?? '');
  const [dragState, setDragState] = useState<
    | { scope: 'block'; activeId: string }
    | { scope: 'step'; repeatId: string; activeId: string }
    | null
  >(null);
  const initialContentKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    const nextCat = initialData?.category ?? 'easy';
    const nextDate = initialData?.date ?? initialDate;
    const nextTitle = initialData?.title ?? DEFAULT_TITLE_BY_CATEGORY[nextCat];
    const structured = initialData?.structuredSteps;
    const complex = hasComplexBlocks(structured);
    const shouldExpand = Boolean(complex || (initialData && nextCat === 'speed' && !structured));

    setDate(nextDate);
    setCategory(nextCat);
    setTitle(nextTitle);
    setBuilderOpen(shouldExpand);

    let initMode: 'time' | 'distance' = 'time';
    let initSec = 1800;
    let initKm = 5;

    const single = structured?.length === 1 && structured[0].type === 'step' ? structured[0] : null;
    if (single && single.durationType === 'distance') {
      initMode = 'distance';
      initKm = Math.max(0.5, Number(((single.durationValue ?? 5000) / 1000).toFixed(1)));
      initSec = 1800;
    } else if (single && single.durationType === 'time') {
      initMode = 'time';
      initSec = Math.max(5, single.durationValue ?? 1800);
      initKm = initialData?.distanceKm ?? 5;
    } else if (initialData?.durationMin && initialData.durationMin > 0) {
      initMode = 'time';
      initSec = Math.max(60, Math.round(initialData.durationMin * 60));
      initKm = initialData.distanceKm ?? 5;
    } else if (initialData?.distanceKm && initialData.distanceKm > 0) {
      initMode = 'distance';
      initKm = initialData.distanceKm;
      initSec = Math.max(300, Math.round(initialData.distanceKm * 390));
    }

    setCompactDurMode(initMode);
    setCompactSec(initSec);
    setCompactKm(initKm);
    setCompactMinStr(String(Math.floor(initSec / 60)));
    setCompactSecStr(String(initSec % 60));
    setCompactKmStr(String(initKm));

    const findFirstRunZone = (list?: WorkoutBlock[]): 1 | 2 | 3 | 4 | 5 | undefined => {
      if (!list) return undefined;
      for (const b of list) {
        if (b.type === 'step' && b.kind === 'run' && b.hrZone) return b.hrZone;
        if (b.type === 'repeat') {
          const runStep = b.steps.find((s) => s.kind === 'run' && s.hrZone);
          if (runStep?.hrZone) return runStep.hrZone;
        }
      }
      return undefined;
    };
    const fallbackZone: 1 | 2 | 3 | 4 | 5 = nextCat === 'speed' || nextCat === 'race' ? 4 : 2;
    const initZone =
      single?.hrZone ??
      findFirstRunZone(structured) ??
      inferClosestZone(initialData?.hr, maxHr, restingHr, fallbackZone);
    setCompactZone(initZone);

    const initBlocks: WorkoutBlock[] = structuredClone(
      structured && structured.length > 0
        ? structured
        : WORKOUT_PRESETS.norwegian4x4.blocks,
    );
    setBlocks(initBlocks);
    setEditingStepId(null);
    setPaceMinDraft({});
    setPaceMaxDraft({});
    setStepDrafts({});
    const initNotes = initialData?.notes ?? '';
    setNotes(initNotes);
    setDragState(null);

    if (initialData) {
      const initPace =
        initialData.pace && initialData.pace[0] > 0 && initialData.pace[1] > 0
          ? Math.round((initialData.pace[0] + initialData.pace[1]) / 2)
          : initialData.distanceKm &&
              initialData.distanceKm > 0 &&
              initialData.durationMin &&
              initialData.durationMin > 0 &&
              Number.isFinite((initialData.durationMin * 60) / initialData.distanceKm) &&
              (initialData.durationMin * 60) / initialData.distanceKm >= 150 &&
              (initialData.durationMin * 60) / initialData.distanceKm <= 1200
            ? Math.round((initialData.durationMin * 60) / initialData.distanceKm)
            : 390;
      const initEffectiveBlocks: WorkoutBlock[] = shouldExpand
        ? initBlocks
        : [
            {
              id: 'compact-1',
              type: 'step',
              kind: 'run',
              durationType: initMode,
              durationValue:
                initMode === 'time'
                  ? Math.max(5, Math.round(initSec))
                  : Math.max(100, Math.round(initKm * 1000)),
              targetType: 'hr_zone',
              hrZone: initZone,
            },
          ];
      const initSummary = summarizeWorkout(initEffectiveBlocks, maxHr, restingHr, initPace);
      initialContentKeyRef.current = JSON.stringify({
        category: nextCat,
        title: nextTitle.trim() || DEFAULT_TITLE_BY_CATEGORY[nextCat],
        durationMin: initSummary.durationMin,
        distanceKm: initSummary.distanceKm,
        hrRange: initSummary.hrRange,
        paceRange: initSummary.paceRange,
        steps: initSummary.steps,
        structuredSteps: initEffectiveBlocks,
        notes: initNotes.trim(),
      });
    } else {
      initialContentKeyRef.current = null;
    }
  }, [isOpen, initialData, initialDate, maxHr, restingHr]);

  const compactSingleBlock = useMemo<SingleStep>(
    () => ({
      id: 'compact-1',
      type: 'step',
      kind: 'run',
      durationType: compactDurMode,
      durationValue:
        compactDurMode === 'time'
          ? Math.max(5, Math.round(compactSec))
          : Math.max(100, Math.round(compactKm * 1000)),
      targetType: 'hr_zone',
      hrZone: compactZone,
    }),
    [compactDurMode, compactSec, compactKm, compactZone],
  );

  const activeBlocks = useMemo<WorkoutBlock[]>(
    () => (builderOpen ? blocks : [compactSingleBlock]),
    [builderOpen, blocks, compactSingleBlock],
  );

  const estimatedPaceSecPerKm = useMemo(() => {
    if (initialData?.pace && initialData.pace[0] > 0 && initialData.pace[1] > 0) {
      return Math.round((initialData.pace[0] + initialData.pace[1]) / 2);
    }
    if (
      initialData?.distanceKm &&
      initialData.distanceKm > 0 &&
      initialData?.durationMin &&
      initialData.durationMin > 0
    ) {
      const derived = (initialData.durationMin * 60) / initialData.distanceKm;
      if (Number.isFinite(derived) && derived >= 150 && derived <= 1200) {
        return Math.round(derived);
      }
    }
    return 390;
  }, [initialData]);

  const summary = useMemo(
    () => summarizeWorkout(activeBlocks, maxHr, restingHr, estimatedPaceSecPerKm),
    [activeBlocks, maxHr, restingHr, estimatedPaceSecPerKm],
  );

  if (!isOpen) return null;

  const isEdit = Boolean(initialData);
  const displayDate = isValidIso(date) ? formatDayMonthYear(date) : 'Pilih tanggal';

  const handleSelectCategory = (nextCat: SessionCategory) => {
    setCategory(nextCat);
    if (!title.trim() || DEFAULT_TITLES.has(title.trim())) {
      setTitle(DEFAULT_TITLE_BY_CATEGORY[nextCat]);
    }
    if (nextCat === 'speed') {
      setBuilderOpen(true);
      if (!hasComplexBlocks(blocks)) {
        setBlocks(structuredClone(WORKOUT_PRESETS.norwegian4x4.blocks));
      }
      setCompactZone(4);
    } else if (nextCat === 'race') {
      setCompactZone(4);
    } else {
      setCompactZone(2);
    }
  };

  const applyPreset = (key: keyof typeof WORKOUT_PRESETS) => {
    const p = WORKOUT_PRESETS[key];
    setTitle(p.title);
    setCategory(p.category);
    setBlocks(structuredClone(p.blocks));
    setBuilderOpen(true);
    setEditingStepId(null);
    setPaceMinDraft({});
    setPaceMaxDraft({});
    setStepDrafts({});
    setDragState(null);
  };

  const handleStepDraftChange = (
    stepId: string,
    field: keyof StepNumericDrafts,
    value: string | undefined,
  ) => {
    setStepDrafts((prev) => {
      const cur = { ...(prev[stepId] ?? {}) };
      if (value === undefined) delete cur[field];
      else cur[field] = value;
      return { ...prev, [stepId]: cur };
    });
  };

  const updateStep = (stepId: string, patch: Partial<SingleStep>) => {
    if (patch.durationType !== undefined) {
      setStepDrafts((prev) => {
        const cur = { ...(prev[stepId] ?? {}) };
        delete cur.min;
        delete cur.sec;
        delete cur.dist;
        return { ...prev, [stepId]: cur };
      });
    }
    if (patch.targetType !== undefined) {
      setStepDrafts((prev) => {
        const cur = { ...(prev[stepId] ?? {}) };
        delete cur.hrMin;
        delete cur.hrMax;
        return { ...prev, [stepId]: cur };
      });
      setPaceMinDraft((d) => {
        const next = { ...d };
        delete next[stepId];
        return next;
      });
      setPaceMaxDraft((d) => {
        const next = { ...d };
        delete next[stepId];
        return next;
      });
    }
    setBlocks((prev) =>
      prev.map((b) => {
        if (b.type === 'step') return b.id === stepId ? { ...b, ...patch } : b;
        return {
          ...b,
          steps: b.steps.map((sub) => (sub.id === stepId ? { ...sub, ...patch } : sub)),
        };
      }),
    );
  };

  const handlePaceDraftChange = (stepId: string, bound: 'min' | 'max', value: string | undefined) => {
    const updater = (d: Record<string, string>) => {
      const next = { ...d };
      if (value === undefined) delete next[stepId];
      else next[stepId] = value;
      return next;
    };
    if (bound === 'min') setPaceMinDraft(updater);
    else setPaceMaxDraft(updater);
  };

  const commitCompactTime = () => {
    const nextSec = normalizeTimeDurationSec(compactMinStr, compactSecStr, compactSec);
    setCompactSec(nextSec);
    setCompactMinStr(String(Math.floor(nextSec / 60)));
    setCompactSecStr(String(nextSec % 60));
  };

  const commitCompactKm = () => {
    const nextKm = normalizeCompactKm(compactKmStr, compactKm);
    setCompactKm(nextKm);
    setCompactKmStr(String(nextKm));
  };

  const addSingleStep = () => {
    const id = `step-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    setBlocks((prev) => [
      ...prev,
      { id, type: 'step', kind: 'run', durationType: 'time', durationValue: 300, targetType: 'hr_zone', hrZone: 2 },
    ]);
    setEditingStepId(id);
  };

  const addRepeatBlock = () => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    setBlocks((prev) => [
      ...prev,
      {
        id: `rep-${stamp}`,
        type: 'repeat',
        count: 4,
        steps: [
          { id: `s1-${stamp}`, type: 'step', kind: 'run', durationType: 'time', durationValue: 240, targetType: 'hr_zone', hrZone: 4 },
          { id: `s2-${stamp}`, type: 'step', kind: 'recover', durationType: 'time', durationValue: 180, targetType: 'hr_zone', hrZone: 2 },
        ],
      },
    ]);
  };

  const removeBlock = (id: string) => {
    setBlocks((prev) => prev.filter((b) => b.id !== id));
  };

  const handlePointerReorder = (
    clientY: number,
    containerEl: Element | null,
    selector: '[data-block-id]' | '[data-step-id]',
    attr: 'blockId' | 'stepId',
    activeId: string,
    onReorder: (fromId: string, toId: string) => void,
  ) => {
    if (!containerEl) return;
    const els = Array.from(containerEl.querySelectorAll<HTMLElement>(`:scope > ${selector}`));
    const curIdx = els.findIndex((el) => el.dataset[attr] === activeId);
    if (curIdx < 0) return;

    let targetId: string | null = null;
    for (let i = 0; i < els.length; i++) {
      if (i === curIdx) continue;
      const rect = els[i].getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (i < curIdx && clientY < midY) {
        targetId = els[i].dataset[attr] ?? null;
        break;
      }
      if (i > curIdx && clientY > midY) {
        targetId = els[i].dataset[attr] ?? null;
      }
    }

    if (targetId && targetId !== activeId) {
      onReorder(activeId, targetId);
    }
  };

  const makeBlockDragHandleProps = (
    blockId: string,
  ): React.ButtonHTMLAttributes<HTMLButtonElement> => ({
    onPointerDown: (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      setDragState({ scope: 'block', activeId: blockId });
    },
    onPointerMove: (e) => {
      if (dragState?.scope !== 'block' || dragState.activeId !== blockId) return;
      const listEl = e.currentTarget.closest('[data-blocks-list]');
      handlePointerReorder(
        e.clientY,
        listEl,
        '[data-block-id]',
        'blockId',
        blockId,
        (fromId, toId) => {
          setBlocks((prev) => reorderWorkoutBlocks(prev, fromId, toId));
        },
      );
    },
    onPointerUp: (e) => {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setDragState(null);
    },
    onPointerCancel: () => setDragState(null),
    onLostPointerCapture: () => setDragState(null),
  });

  const makeStepDragHandleProps = (
    repeatId: string,
    stepId: string,
  ): React.ButtonHTMLAttributes<HTMLButtonElement> => ({
    onPointerDown: (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      setDragState({ scope: 'step', repeatId, activeId: stepId });
    },
    onPointerMove: (e) => {
      if (
        dragState?.scope !== 'step' ||
        dragState.repeatId !== repeatId ||
        dragState.activeId !== stepId
      ) {
        return;
      }
      const listEl = e.currentTarget.closest('[data-repeat-steps-list]');
      handlePointerReorder(
        e.clientY,
        listEl,
        '[data-step-id]',
        'stepId',
        stepId,
        (fromId, toId) => {
          setBlocks((prev) => reorderStepsInRepeat(prev, repeatId, fromId, toId));
        },
      );
    },
    onPointerUp: (e) => {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setDragState(null);
    },
    onPointerCancel: () => setDragState(null),
    onLostPointerCapture: () => setDragState(null),
  });

  const modalContent = (
    <div
      className="sheet-backdrop-in fixed inset-0 z-[100] flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className="sheet-panel-in flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-white/[0.08] bg-[#151518] text-zinc-100 shadow-2xl sm:rounded-3xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3.5">
          <div className="min-w-0">
            <h3 id={titleId} className="font-display text-sm font-bold text-white">
              {isEdit ? 'Edit Sesi' : 'Tambah Sesi'}
            </h3>
            <p className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-zinc-400">
              {summary.totalSec < 60 || summary.totalSec % 60 !== 0
                ? formatDuration('time', summary.totalSec)
                : `${summary.durationMin} mnt`}{' '}
              · ~{summary.distanceKm} km · {summary.hrRange[0]}–{summary.hrRange[1]} bpm
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {isEdit && onDelete && (
              <button
                type="button"
                onClick={onDelete}
                aria-label="Hapus Sesi"
                className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 text-xs font-semibold text-rose-400 transition duration-150 hover:bg-rose-500/20 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              >
                <Trash2 size={13} strokeWidth={1.75} aria-hidden />
                <span>Hapus Sesi</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup modal"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X size={18} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
        </div>

        {/* Single Scrollable Form */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
          <div className="space-y-1 text-xs">
            <label htmlFor={dateInputId} className="block font-semibold text-zinc-400">
              Tanggal Sesi
            </label>
            <div className="relative">
              <input
                id={dateInputId}
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 [color-scheme:dark]"
              />
              <div className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0C0C0E] px-3 text-sm font-medium tabular-nums text-zinc-100 peer-focus-visible:border-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent/35">
                <span>{displayDate}</span>
                <CalendarDays size={16} strokeWidth={1.75} className="shrink-0 text-zinc-400" aria-hidden />
              </div>
            </div>
          </div>

          <div className="space-y-1 text-xs">
            <span className="block font-semibold text-zinc-400">Kategori</span>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  ['easy', 'Easy'],
                  ['long', 'Long Run'],
                  ['speed', 'Interval'],
                  ['race', 'Lomba'],
                ] as const
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  aria-pressed={category === val}
                  onClick={() => handleSelectCategory(val)}
                  className={`min-h-[44px] whitespace-nowrap rounded-xl border text-xs font-semibold transition duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    category === val
                      ? 'border-accent bg-accent text-[#09090B]'
                      : 'border-white/15 bg-[#18181D] text-zinc-300'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <label className="block space-y-1 text-xs">
            <span className="font-semibold text-zinc-400">Nama Sesi</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Mis. Easy Run Pagi"
              className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#18181D] px-3 text-sm text-zinc-100 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/35"
            />
          </label>

          {/* Compact Mode */}
          {!builderOpen && (
            <div className="space-y-4">
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-400">Target Durasi atau Jarak</span>
                  <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/15 bg-[#18181D] p-0.5">
                    <button
                      type="button"
                      aria-pressed={compactDurMode === 'time'}
                      onClick={() => setCompactDurMode('time')}
                      className={`min-h-[44px] whitespace-nowrap rounded-lg px-2.5 text-[11px] font-bold transition duration-150 active:scale-[0.98] ${
                        compactDurMode === 'time'
                          ? 'bg-accent text-[#09090B]'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Waktu (mm:ss)
                    </button>
                    <button
                      type="button"
                      aria-pressed={compactDurMode === 'distance'}
                      onClick={() => setCompactDurMode('distance')}
                      className={`min-h-[44px] whitespace-nowrap rounded-lg px-2.5 text-[11px] font-bold transition duration-150 active:scale-[0.98] ${
                        compactDurMode === 'distance'
                          ? 'bg-accent text-[#09090B]'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Jarak (km)
                    </button>
                  </div>
                </div>

                {compactDurMode === 'time' ? (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-zinc-400">Menit</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={compactMinStr}
                        onChange={(e) => setCompactMinStr(e.target.value)}
                        onBlur={commitCompactTime}
                        className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#18181D] px-3 font-mono text-sm tabular-nums text-zinc-100 focus:border-accent focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-zinc-400">Detik</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={59}
                        value={compactSecStr}
                        onChange={(e) => setCompactSecStr(e.target.value)}
                        onBlur={commitCompactTime}
                        className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#18181D] px-3 font-mono text-sm tabular-nums text-zinc-100 focus:border-accent focus:outline-none"
                      />
                    </label>
                  </div>
                ) : (
                  <label className="block space-y-1">
                    <span className="text-zinc-400">Jarak (km)</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0.1}
                      step="0.1"
                      value={compactKmStr}
                      onChange={(e) => setCompactKmStr(e.target.value)}
                      onBlur={commitCompactKm}
                      className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#18181D] px-3 font-mono text-sm tabular-nums text-zinc-100 focus:border-accent focus:outline-none"
                    />
                  </label>
                )}
              </div>

              <div className="space-y-1.5 text-xs">
                <span className="block font-semibold text-zinc-400">Zona HR Target (Karvonen)</span>
                <div className="grid grid-cols-5 gap-1.5">
                  {([1, 2, 3, 4, 5] as const).map((z) => {
                    const [min, max] = getDisplayZoneBpm(z, maxHr, restingHr);
                    const active = compactZone === z;
                    return (
                      <button
                        key={z}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setCompactZone(z)}
                        className={`min-h-[44px] rounded-xl border py-1.5 font-mono text-[11px] font-bold tabular-nums transition duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                          active
                            ? 'border-accent bg-accent text-[#09090B]'
                            : 'border-white/15 bg-[#18181D] text-zinc-300'
                        }`}
                      >
                        Z{z}
                        <span className="block text-[11px] font-medium opacity-85">
                          {min}-{max}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setBuilderOpen(true)}
                className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-white/15 bg-[#18181D] px-3.5 text-xs font-semibold text-zinc-300 transition duration-150 hover:border-white/25 hover:text-white active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span>Atur Blok Interval / Langkah Garmin</span>
                <ChevronDown size={15} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
          )}

          {/* Expandable Garmin Builder Mode */}
          {builderOpen && (
            <div className="space-y-3 border-t border-white/[0.08] pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-300">Blok Langkah Garmin</span>
                <button
                  type="button"
                  onClick={() => setBuilderOpen(false)}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-zinc-400 hover:text-zinc-200"
                >
                  <span>Mode Ringkas</span>
                  <ChevronUp size={14} strokeWidth={1.75} aria-hidden />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['norwegian4x4', 'Preset Norwegian 4×4'],
                    ['fartlek5x1', 'Preset Fartlek 5×1m'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => applyPreset(key)}
                    className="min-h-[44px] rounded-xl border border-white/15 bg-[#18181D] px-3 py-2 text-left text-xs font-semibold text-zinc-100 transition duration-150 hover:border-accent/60 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    {label}
                  </button>
                ))}
              </div>

              <WorkoutProfileBar blocks={blocks} />

              <div data-blocks-list className="space-y-2.5">
                {blocks.map((block, blockIdx) =>
                  block.type === 'step' ? (
                    <div key={block.id} data-block-id={block.id}>
                      <IntervalStepCard
                        step={block}
                        deletable={blocks.length > 1}
                        isEditing={editingStepId === block.id}
                        maxHr={maxHr}
                        restingHr={restingHr}
                        minPaceDraft={paceMinDraft[block.id]}
                        maxPaceDraft={paceMaxDraft[block.id]}
                        canMoveUp={blockIdx > 0}
                        canMoveDown={blockIdx < blocks.length - 1}
                        onMoveUp={() => setBlocks((prev) => moveWorkoutBlock(prev, block.id, -1))}
                        onMoveDown={() => setBlocks((prev) => moveWorkoutBlock(prev, block.id, 1))}
                        dragHandleProps={makeBlockDragHandleProps(block.id)}
                        isDragging={dragState?.scope === 'block' && dragState.activeId === block.id}
                        onToggleEdit={(id) => setEditingStepId((cur) => (cur === id ? null : id))}
                        onUpdateStep={updateStep}
                        onRemoveBlock={removeBlock}
                        onPaceDraftChange={handlePaceDraftChange}
                        onStepDraftChange={handleStepDraftChange}
                      />
                    </div>
                  ) : (
                    <div
                      key={block.id}
                      data-block-id={block.id}
                      className={`space-y-2 rounded-xl border p-2.5 transition-colors ${
                        dragState?.scope === 'block' && dragState.activeId === block.id
                          ? 'border-accent bg-sky-400/[0.08] ring-1 ring-accent/40'
                          : 'border-sky-400/30 bg-sky-400/[0.04]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label="Seret untuk mengurutkan blok Repeat"
                            title="Seret untuk mengurutkan"
                            {...makeBlockDragHandleProps(block.id)}
                            className="flex h-11 w-8 shrink-0 touch-none cursor-grab items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-200 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:w-11"
                          >
                            <GripVertical size={15} strokeWidth={1.75} aria-hidden />
                          </button>
                          <span className="whitespace-nowrap font-mono font-bold tabular-nums text-sky-400">
                            Repeat {block.count}×
                          </span>
                          <button
                            type="button"
                            aria-label="Kurangi pengulangan"
                            onClick={() =>
                              setBlocks((prev) =>
                                prev.map((b) =>
                                  b.id === block.id && b.type === 'repeat'
                                    ? { ...b, count: Math.max(2, b.count - 1) }
                                    : b,
                                ),
                              )
                            }
                            className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/15 bg-[#18181D] font-bold text-zinc-200 transition-transform duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            −
                          </button>
                          <button
                            type="button"
                            aria-label="Tambah pengulangan"
                            onClick={() =>
                              setBlocks((prev) =>
                                prev.map((b) =>
                                  b.id === block.id && b.type === 'repeat'
                                    ? { ...b, count: Math.min(30, b.count + 1) }
                                    : b,
                                ),
                              )
                            }
                            className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/15 bg-[#18181D] font-bold text-zinc-200 transition-transform duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            +
                          </button>
                        </div>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              setBlocks((prev) => moveWorkoutBlock(prev, block.id, -1))
                            }
                            disabled={blockIdx === 0}
                            aria-label="Pindahkan blok Repeat ke atas"
                            title="Pindah ke atas"
                            className="flex h-11 w-10 items-center justify-center rounded-lg text-zinc-300 transition hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:w-11"
                          >
                            <ArrowUp size={14} strokeWidth={1.75} aria-hidden />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setBlocks((prev) => moveWorkoutBlock(prev, block.id, 1))
                            }
                            disabled={blockIdx === blocks.length - 1}
                            aria-label="Pindahkan blok Repeat ke bawah"
                            title="Pindah ke bawah"
                            className="flex h-11 w-10 items-center justify-center rounded-lg text-zinc-300 transition hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:w-11"
                          >
                            <ArrowDown size={14} strokeWidth={1.75} aria-hidden />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeBlock(block.id)}
                            aria-label="Hapus Blok Repeat"
                            className="min-h-[44px] whitespace-nowrap rounded-lg px-2.5 text-[11px] font-semibold text-rose-400 hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                          >
                            Hapus Blok
                          </button>
                        </div>
                      </div>
                      <div data-repeat-steps-list className="space-y-2 pl-1.5 sm:pl-2">
                        {block.steps.map((sub, subIdx) => (
                          <div key={sub.id} data-step-id={sub.id}>
                            <IntervalStepCard
                              step={sub}
                              deletable={false}
                              isEditing={editingStepId === sub.id}
                              maxHr={maxHr}
                              restingHr={restingHr}
                              minPaceDraft={paceMinDraft[sub.id]}
                              maxPaceDraft={paceMaxDraft[sub.id]}
                              canMoveUp={subIdx > 0}
                              canMoveDown={subIdx < block.steps.length - 1}
                              onMoveUp={() =>
                                setBlocks((prev) =>
                                  moveStepInRepeat(prev, block.id, sub.id, -1),
                                )
                              }
                              onMoveDown={() =>
                                setBlocks((prev) =>
                                  moveStepInRepeat(prev, block.id, sub.id, 1),
                                )
                              }
                              dragHandleProps={makeStepDragHandleProps(block.id, sub.id)}
                              isDragging={
                                dragState?.scope === 'step' &&
                                dragState.repeatId === block.id &&
                                dragState.activeId === sub.id
                              }
                              onToggleEdit={(id) =>
                                setEditingStepId((cur) => (cur === id ? null : id))
                              }
                              onUpdateStep={updateStep}
                              onRemoveBlock={removeBlock}
                              onPaceDraftChange={handlePaceDraftChange}
                              onStepDraftChange={handleStepDraftChange}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ),
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={addSingleStep}
                  className="min-h-[44px] rounded-xl border border-white/15 bg-[#18181D] text-xs font-semibold text-zinc-200 transition duration-150 hover:border-white/25 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  + Tambah Langkah
                </button>
                <button
                  type="button"
                  onClick={addRepeatBlock}
                  className="min-h-[44px] rounded-xl border border-sky-400/35 bg-sky-400/10 text-xs font-semibold text-sky-300 transition duration-150 hover:bg-sky-400/15 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  + Tambah Repeat
                </button>
              </div>
            </div>
          )}

          {/* Catatan & Panduan Latihan */}
          <div className="space-y-2 border-t border-white/15 pt-3 text-xs">
            <label htmlFor={`${titleId}-notes`} className="block font-semibold text-zinc-300">
              Catatan &amp; Panduan (Teknik Napas, Kadens, Postur)
            </label>

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sisip cepat catatan latihan">
              {(
                [
                  [
                    '+ Napas 3:3 (Santai Z2)',
                    'Teknik Napas: Pola ritmis 3:3 (3 langkah tarik napas diafragma, 3 langkah hembus perlahan).',
                  ],
                  [
                    '+ Napas 2:2 (Tempo/VO2)',
                    'Teknik Napas: Pola 2:2 (2 langkah tarik, 2 langkah hembus kuat) dan 3:4 saat fase recover.',
                  ],
                  [
                    '+ Fokus Kadens',
                    'Kadens & Postur: Ayunkan siku ringkas 90°, langkah pendek mendarat di bawah pinggul, bahu rileks.',
                  ],
                  [
                    '+ Penguatan Berdiri',
                    'Latihan Berdiri: 2x12 single-leg calf raise + 2x20dtk ankle bounce (tanpa berbaring).',
                  ],
                ] as const
              ).map(([chipLabel, snippet]) => (
                <button
                  key={chipLabel}
                  type="button"
                  onClick={() => {
                    setNotes((prev) => {
                      const trimmed = prev.trim();
                      if (trimmed.includes(snippet)) return prev;
                      return trimmed ? `${prev.trimEnd()}\n${snippet}` : snippet;
                    });
                  }}
                  className="min-h-[44px] rounded-xl border border-zinc-700/90 bg-zinc-900 px-3 py-1.5 text-[11px] font-semibold text-accent transition duration-150 hover:border-accent/50 hover:bg-zinc-800 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {chipLabel}
                </button>
              ))}
            </div>

            <textarea
              id={`${titleId}-notes`}
              rows={4}
              value={notes}
              onChange={(e) => {
                const nextVal = e.target.value;
                const prevCue = extractWarmupCooldownFromNotes(notes);
                const nextCue = extractWarmupCooldownFromNotes(nextVal);
                setNotes(nextVal);

                const wuChanged =
                  nextCue.warmupSec != null &&
                  (nextCue.warmupSec !== prevCue.warmupSec ||
                    nextCue.warmupZone !== prevCue.warmupZone);
                const cdChanged =
                  nextCue.cooldownSec != null &&
                  (nextCue.cooldownSec !== prevCue.cooldownSec ||
                    nextCue.cooldownZone !== prevCue.cooldownZone);

                if (wuChanged || cdChanged) {
                  setBlocks((prevBlocks) =>
                    prevBlocks.map((b) => {
                      if (b.type !== 'step') return b;
                      if (wuChanged && b.kind === 'warmup' && nextCue.warmupSec != null) {
                        return {
                          ...b,
                          durationType: 'time',
                          durationValue: nextCue.warmupSec,
                          targetType: 'hr_zone',
                          hrZone: nextCue.warmupZone ?? b.hrZone ?? 2,
                        };
                      }
                      if (cdChanged && b.kind === 'cooldown' && nextCue.cooldownSec != null) {
                        return {
                          ...b,
                          durationType: 'time',
                          durationValue: nextCue.cooldownSec,
                          targetType: 'hr_zone',
                          hrZone: nextCue.cooldownZone ?? b.hrZone ?? 1,
                        };
                      }
                      return b;
                    }),
                  );
                }
              }}
              placeholder="Mis. WU 8m Z2 + CD 4m Z1&#10;Teknik Napas: Pola 3:3&#10;Kadens: 175 spm, langkah pendek"
              className="w-full rounded-xl border border-white/15 bg-[#18181D] px-3 py-2.5 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-400 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30"
            />
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="flex shrink-0 gap-2 border-t border-white/[0.08] bg-[#151518] px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] flex-1 rounded-xl border border-white/[0.08] bg-[#0C0C0E] text-xs font-semibold text-zinc-300 transition duration-150 hover:text-white active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={() => {
              let finalBlocks: WorkoutBlock[];
              if (builderOpen) {
                const mergedDrafts: Record<string, StepNumericDrafts> = { ...stepDrafts };
                for (const [id, v] of Object.entries(paceMinDraft)) {
                  mergedDrafts[id] = { ...(mergedDrafts[id] ?? {}), paceMin: v };
                }
                for (const [id, v] of Object.entries(paceMaxDraft)) {
                  mergedDrafts[id] = { ...(mergedDrafts[id] ?? {}), paceMax: v };
                }
                finalBlocks = finalizeWorkoutBlocks(blocks, mergedDrafts);
              } else {
                const finalSec = normalizeTimeDurationSec(compactMinStr, compactSecStr, compactSec);
                const finalKm = normalizeCompactKm(compactKmStr, compactKm);
                finalBlocks = [
                  {
                    ...compactSingleBlock,
                    durationValue:
                      compactDurMode === 'time'
                        ? finalSec
                        : Math.max(100, Math.round(finalKm * 1000)),
                  },
                ];
              }
              const finalSummary = summarizeWorkout(
                finalBlocks,
                maxHr,
                restingHr,
                estimatedPaceSecPerKm,
              );
              const finalTitle = title.trim() || DEFAULT_TITLE_BY_CATEGORY[category];
              const finalNotes = notes.trim() || undefined;
              const currentContentKey = JSON.stringify({
                category,
                title: finalTitle,
                durationMin: finalSummary.durationMin,
                distanceKm: finalSummary.distanceKm,
                hrRange: finalSummary.hrRange,
                paceRange: finalSummary.paceRange,
                steps: finalSummary.steps,
                structuredSteps: finalBlocks,
                notes: finalNotes ?? '',
              });
              const contentModified =
                initialContentKeyRef.current == null
                  ? true
                  : currentContentKey !== initialContentKeyRef.current;
              onSave({
                date,
                category,
                title: finalTitle,
                durationMin: finalSummary.durationMin,
                distanceKm: finalSummary.distanceKm,
                hrRange: finalSummary.hrRange,
                paceRange: finalSummary.paceRange,
                steps: finalSummary.steps,
                structuredSteps: finalBlocks,
                notes: finalNotes,
                contentModified,
              });
              onClose();
            }}
            className="min-h-[44px] flex-1 rounded-xl bg-accent text-xs font-extrabold text-[#0C0C0E] transition duration-150 hover:bg-accent/90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Simpan
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};

export default WorkoutBuilderModal;
