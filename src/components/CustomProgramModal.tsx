import React, { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, ShieldCheck, Sparkles, X } from 'lucide-react';
import {
  DAY_LABEL_ID,
  DAY_ORDER_MON_FIRST,
  DEFAULT_REST_DAYS,
  makeDefaultActiveDay,
  makeDefaultRestDay,
  type CustomDaySession,
  type CustomDaySessionType,
  type CustomProgram,
  type CustomProgramGoalType,
  type CustomProgramLevel,
  type CustomProgramWeek,
} from '../plans/customProgramStore';
import { weeklyDistanceKm } from '../plans/preset8020Templates';
import { isValidIso } from '../plans/scheduleDates';
import { useDialog } from './useDialog';

interface Props {
  isOpen: boolean;
  initialProgram?: CustomProgram | null;
  defaultStartDate: string;
  onClose: () => void;
  onSave: (program: CustomProgram) => Promise<void> | void;
}

const SESSION_TYPE_OPTIONS: Array<{ value: CustomDaySessionType; label: string }> = [
  { value: 'rest', label: 'Rest' },
  { value: 'easy_z2', label: 'Easy Z2' },
  { value: 'run_walk', label: 'Run-Walk' },
  { value: 'quality_8020', label: 'Sesi Kualitas (80:20)' },
  { value: 'tempo', label: 'Tempo' },
  { value: 'long_run', label: 'Long Run' },
  { value: 'recovery', label: 'Recovery' },
];

const LEVEL_OPTIONS: Array<{ value: CustomProgramLevel; label: string }> = [
  { value: 'beginner', label: 'Pemula (Beginner)' },
  { value: 'intermediate', label: 'Menengah (Intermediate)' },
  { value: 'advanced', label: 'Lanjut (Advanced)' },
  { value: 'custom', label: 'Kustom' },
];

const GOAL_OPTIONS: Array<{ value: CustomProgramGoalType; label: string }> = [
  { value: 'fitness', label: 'Kebugaran / Aerobik' },
  { value: '5k', label: 'Target 5K' },
  { value: '10k', label: 'Target 10K' },
  { value: 'custom', label: 'Kustom' },
];

const DAY_SHORT: Record<number, string> = {
  1: 'Sen',
  2: 'Sel',
  3: 'Rab',
  4: 'Kam',
  5: 'Jum',
  6: 'Sab',
  0: 'Min',
};

function fmtPaceMmSs(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return '';
  const rounded = Math.round(sec);
  const m = Math.floor(rounded / 60);
  const s = rounded % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function parsePaceTextToSec(raw: string): number | null {
  const t = raw.trim();
  if (!t) return null;
  const mmss = /^(\d{1,2}):(\d{1,2})$/.exec(t);
  if (mmss) {
    const mins = Number(mmss[1]);
    const secs = Number(mmss[2]);
    if (secs >= 0 && secs < 60) {
      return Math.max(150, Math.min(1800, mins * 60 + secs));
    }
  }
  const num = Number(t);
  if (Number.isFinite(num) && num > 0) {
    // Bila pengguna ketik angka < 25 anggap menit/km (mis. 7 -> 420), selain itu detik/km
    const sec = num <= 25 ? Math.round(num * 60) : Math.round(num);
    return Math.max(150, Math.min(1800, sec));
  }
  return null;
}

function buildEmptyWeeks(totalWeeks: number, restDays: number[]): CustomProgramWeek[] {
  const weeks: CustomProgramWeek[] = [];
  for (let w = 1; w <= totalWeeks; w++) {
    const isDeload = totalWeeks >= 4 && w === 4;
    weeks.push({
      weekNumber: w,
      theme: isDeload ? 'Minggu ke-4 Deload' : `Minggu ${w}`,
      isDeload,
      days: DAY_ORDER_MON_FIRST.map((dow) => {
        if (restDays.includes(dow)) return makeDefaultRestDay(dow);
        if (dow === 6) return makeDefaultActiveDay(dow, 'long_run');
        if (dow === 2) return makeDefaultActiveDay(dow, 'quality_8020');
        if (dow === 0) return makeDefaultActiveDay(dow, 'recovery');
        return makeDefaultActiveDay(dow, 'easy_z2');
      }),
    });
  }
  return weeks;
}

type DayDraftFields = {
  durationMin?: string;
  distanceKm?: string;
  repeatCount?: string;
  hrMin?: string;
  hrMax?: string;
  paceMin?: string;
  paceMax?: string;
};

export default function CustomProgramModal({
  isOpen,
  initialProgram,
  defaultStartDate,
  onClose,
  onSave,
}: Props) {
  const titleId = useId();
  const dialogRef = useDialog<HTMLDivElement>(onClose, isOpen);

  const [name, setName] = useState('');
  const [level, setLevel] = useState<CustomProgramLevel>('custom');
  const [goalType, setGoalType] = useState<CustomProgramGoalType>('fitness');
  const [totalWeeks, setTotalWeeks] = useState(6);
  const [totalWeeksDraft, setTotalWeeksDraft] = useState('6');
  const [startDate, setStartDate] = useState(defaultStartDate);
  const [restDays, setRestDays] = useState<number[]>([...DEFAULT_REST_DAYS]);
  const [weeks, setWeeks] = useState<CustomProgramWeek[]>(() =>
    buildEmptyWeeks(6, DEFAULT_REST_DAYS),
  );
  const [activeWeekIdx, setActiveWeekIdx] = useState(0);
  const [dayDrafts, setDayDrafts] = useState<Record<string, DayDraftFields>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (initialProgram) {
      setName(initialProgram.name);
      setLevel(initialProgram.level);
      setGoalType(initialProgram.goalType);
      setTotalWeeks(initialProgram.totalWeeks);
      setTotalWeeksDraft(String(initialProgram.totalWeeks));
      setStartDate(initialProgram.startDate || defaultStartDate);
      setRestDays([...initialProgram.restDays]);
      setWeeks(structuredClone(initialProgram.weeks));
    } else {
      setName('Program Latihan 80:20 Saya');
      setLevel('custom');
      setGoalType('fitness');
      setTotalWeeks(6);
      setTotalWeeksDraft('6');
      setStartDate(defaultStartDate);
      setRestDays([...DEFAULT_REST_DAYS]);
      setWeeks(buildEmptyWeeks(6, DEFAULT_REST_DAYS));
    }
    setActiveWeekIdx(0);
    setDayDrafts({});
    setError(null);
  }, [isOpen, initialProgram, defaultStartDate]);

  if (!isOpen) return null;

  const resizeWeeks = (nextTotal: number, currentRestDays = restDays) => {
    const clamped = Math.max(1, Math.min(12, Math.round(nextTotal)));
    setTotalWeeks(clamped);
    setTotalWeeksDraft(String(clamped));
    setWeeks((prev) => {
      const out: CustomProgramWeek[] = [];
      for (let i = 0; i < clamped; i++) {
        if (prev[i]) {
          out.push({ ...prev[i], weekNumber: i + 1 });
        } else {
          out.push(buildEmptyWeeks(1, currentRestDays)[0]);
          out[i].weekNumber = i + 1;
          out[i].theme = i === 3 ? 'Minggu ke-4 Deload' : `Minggu ${i + 1}`;
          out[i].isDeload = i === 3;
        }
      }
      return out;
    });
    setActiveWeekIdx((idx) => Math.min(idx, clamped - 1));
  };

  const toggleRestDay = (dow: 0 | 1 | 2 | 3 | 4 | 5 | 6) => {
    setRestDays((prev) => {
      const has = prev.includes(dow);
      if (!has && prev.length >= 6) return prev; // sisakan minimal 1 hari aktif
      const next = has ? prev.filter((d) => d !== dow) : [...prev, dow].sort((a, b) => a - b);
      setWeeks((prevWeeks) =>
        prevWeeks.map((w) => ({
          ...w,
          days: w.days.map((d) => {
            if (d.dayOfWeek !== dow) return d;
            if (!has) return makeDefaultRestDay(dow);
            return makeDefaultActiveDay(dow, dow === 6 ? 'long_run' : dow === 2 ? 'quality_8020' : 'easy_z2');
          }),
        })),
      );
      return next;
    });
  };

  const currentWeek = weeks[activeWeekIdx] ?? weeks[0];

  const updateDay = (dow: number, updater: (d: CustomDaySession) => CustomDaySession) => {
    setWeeks((prev) =>
      prev.map((w, idx) =>
        idx !== activeWeekIdx
          ? w
          : {
              ...w,
              days: w.days.map((d) => (d.dayOfWeek === dow ? updater(d) : d)),
            },
      ),
    );
  };

  const draftKey = (wIdx: number, dow: number) => `${wIdx}-${dow}`;

  const getDraft = (dow: number): DayDraftFields => dayDrafts[draftKey(activeWeekIdx, dow)] ?? {};

  const setDraftField = (dow: number, field: keyof DayDraftFields, value: string) => {
    const key = draftKey(activeWeekIdx, dow);
    setDayDrafts((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] ?? {}),
        [field]: value,
      },
    }));
  };

  const clearDraftField = (dow: number, field: keyof DayDraftFields) => {
    const key = draftKey(activeWeekIdx, dow);
    setDayDrafts((prev) => {
      if (!prev[key]) return prev;
      const copy = { ...prev[key] };
      delete copy[field];
      return { ...prev, [key]: copy };
    });
  };

  const commitDayNumberOnBlur = (
    day: CustomDaySession,
    field: 'durationMin' | 'distanceKm' | 'repeatCount' | 'hrMin' | 'hrMax',
    rawVal: string | undefined,
  ) => {
    if (rawVal === undefined) return;
    const trimmed = rawVal.trim();
    clearDraftField(day.dayOfWeek, field);

    if (trimmed === '') {
      updateDay(day.dayOfWeek, (d) => {
        if (field === 'durationMin') return { ...d, durationMin: null };
        if (field === 'distanceKm') return { ...d, distanceKm: null };
        if (field === 'repeatCount') return { ...d, repeatCount: null };
        if (field === 'hrMin') return { ...d, targetHrMin: null };
        return { ...d, targetHrMax: null };
      });
      return;
    }

    const parsed = Number(trimmed.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed <= 0) return;

    updateDay(day.dayOfWeek, (d) => {
      if (field === 'durationMin') {
        return { ...d, durationMin: Math.max(5, Math.min(360, Math.round(parsed))) };
      }
      if (field === 'distanceKm') {
        return { ...d, distanceKm: Math.max(0.5, Math.min(100, Math.round(parsed * 10) / 10)) };
      }
      if (field === 'repeatCount') {
        return { ...d, repeatCount: Math.max(1, Math.min(30, Math.round(parsed))) };
      }
      if (field === 'hrMin') {
        const clampedMin = Math.max(40, Math.min(230, Math.round(parsed)));
        const nextMax =
          d.targetHrMax != null ? Math.max(clampedMin, d.targetHrMax) : null;
        return { ...d, targetHrMin: clampedMin, targetHrMax: nextMax };
      }
      const clampedMax = Math.max(40, Math.min(230, Math.round(parsed)));
      const nextMin =
        d.targetHrMin != null ? Math.min(d.targetHrMin, clampedMax) : null;
      return { ...d, targetHrMin: nextMin, targetHrMax: clampedMax };
    });
  };

  const commitDayPaceOnBlur = (
    day: CustomDaySession,
    field: 'paceMin' | 'paceMax',
    rawVal: string | undefined,
  ) => {
    if (rawVal === undefined) return;
    const trimmed = rawVal.trim();
    clearDraftField(day.dayOfWeek, field);
    if (!trimmed) {
      updateDay(day.dayOfWeek, (d) =>
        field === 'paceMin'
          ? { ...d, targetPaceMinSecPerKm: null }
          : { ...d, targetPaceMaxSecPerKm: null },
      );
      return;
    }
    const sec = parsePaceTextToSec(trimmed);
    if (sec == null) return;
    updateDay(day.dayOfWeek, (d) => {
      if (field === 'paceMin') {
        const max =
          d.targetPaceMaxSecPerKm != null ? Math.max(sec, d.targetPaceMaxSecPerKm) : null;
        return { ...d, targetPaceMinSecPerKm: sec, targetPaceMaxSecPerKm: max };
      }
      const min =
        d.targetPaceMinSecPerKm != null ? Math.min(d.targetPaceMinSecPerKm, sec) : null;
      return { ...d, targetPaceMinSecPerKm: min, targetPaceMaxSecPerKm: sec };
    });
  };

  const handleCopyPreviousWeek = () => {
    if (activeWeekIdx <= 0) return;
    setWeeks((prev) =>
      prev.map((w, idx) =>
        idx === activeWeekIdx
          ? {
              ...w,
              days: structuredClone(prev[activeWeekIdx - 1].days),
            }
          : w,
      ),
    );
    setDayDrafts({});
  };

  const handleInsertDeloadWeek4 = () => {
    setWeeks((prev) => {
      const next = structuredClone(prev);
      while (next.length < 4) {
        const base = next[next.length - 1] ?? buildEmptyWeeks(1, restDays)[0];
        next.push({
          ...structuredClone(base),
          weekNumber: next.length + 1,
          theme: `Minggu ${next.length + 1}`,
          isDeload: false,
        });
      }
      const src = next[2] ?? next[3];
      next[3] = {
        weekNumber: 4,
        theme: 'Minggu ke-4 Deload (Serap Adaptasi −25% Volume)',
        isDeload: true,
        days: src.days.map((d) => {
          if (d.sessionType === 'rest' || restDays.includes(d.dayOfWeek)) {
            return makeDefaultRestDay(d.dayOfWeek);
          }
          return {
            ...d,
            title: d.title.includes('Deload') ? d.title : `${d.title} (Deload)`,
            durationMin: d.durationMin != null ? Math.max(15, Math.round(d.durationMin * 0.75)) : null,
            distanceKm: d.distanceKm != null ? Math.max(1, Math.round(d.distanceKm * 0.75 * 10) / 10) : null,
          };
        }),
      };
      return next;
    });
    if (totalWeeks < 4) {
      setTotalWeeks(4);
      setTotalWeeksDraft('4');
    }
    setActiveWeekIdx(3);
    setDayDrafts({});
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Nama program wajib diisi.');
      return;
    }
    if (!isValidIso(startDate)) {
      setError('Tanggal mulai harus berformat YYYY-MM-DD yang valid.');
      return;
    }

    // Pastikan draft numerik yang masih aktif ikut tersinkron saat tombol simpan ditekan
    const parsedWeeks = Number(totalWeeksDraft.trim());
    const finalWeeksCount = Number.isFinite(parsedWeeks)
      ? Math.max(1, Math.min(12, Math.round(parsedWeeks)))
      : totalWeeks;

    const now = Date.now();
    const finalWeeks = weeks.slice(0, finalWeeksCount).map((w, wIdx) => ({
      ...w,
      weekNumber: wIdx + 1,
      days: w.days.map((d) => {
        if (d.sessionType === 'rest') return makeDefaultRestDay(d.dayOfWeek);
        const dr = dayDrafts[draftKey(wIdx, d.dayOfWeek)];
        if (!dr) return d;

        let next = { ...d };
        if (dr.durationMin !== undefined) {
          const n = Number(dr.durationMin.replace(',', '.'));
          next.durationMin = dr.durationMin.trim() === '' ? null : Number.isFinite(n) && n > 0 ? Math.max(5, Math.min(360, Math.round(n))) : d.durationMin;
        }
        if (dr.distanceKm !== undefined) {
          const n = Number(dr.distanceKm.replace(',', '.'));
          next.distanceKm = dr.distanceKm.trim() === '' ? null : Number.isFinite(n) && n > 0 ? Math.max(0.5, Math.min(100, Math.round(n * 10) / 10)) : d.distanceKm;
        }
        if (dr.repeatCount !== undefined) {
          const n = Number(dr.repeatCount);
          next.repeatCount = dr.repeatCount.trim() === '' ? null : Number.isFinite(n) && n > 0 ? Math.max(1, Math.min(30, Math.round(n))) : d.repeatCount;
        }
        if (dr.hrMin !== undefined) {
          const n = Number(dr.hrMin);
          next.targetHrMin = dr.hrMin.trim() === '' ? null : Number.isFinite(n) && n > 0 ? Math.max(40, Math.min(230, Math.round(n))) : d.targetHrMin;
        }
        if (dr.hrMax !== undefined) {
          const n = Number(dr.hrMax);
          next.targetHrMax = dr.hrMax.trim() === '' ? null : Number.isFinite(n) && n > 0 ? Math.max(40, Math.min(230, Math.round(n))) : d.targetHrMax;
        }
        if (next.targetHrMin != null && next.targetHrMax != null && next.targetHrMax < next.targetHrMin) {
          next.targetHrMax = next.targetHrMin;
        }
        if (dr.paceMin !== undefined) {
          const p = parsePaceTextToSec(dr.paceMin);
          next.targetPaceMinSecPerKm = dr.paceMin.trim() === '' ? null : p ?? d.targetPaceMinSecPerKm;
        }
        if (dr.paceMax !== undefined) {
          const p = parsePaceTextToSec(dr.paceMax);
          next.targetPaceMaxSecPerKm = dr.paceMax.trim() === '' ? null : p ?? d.targetPaceMaxSecPerKm;
        }
        if (
          next.targetPaceMinSecPerKm != null &&
          next.targetPaceMaxSecPerKm != null &&
          next.targetPaceMaxSecPerKm < next.targetPaceMinSecPerKm
        ) {
          next.targetPaceMaxSecPerKm = next.targetPaceMinSecPerKm;
        }
        return next;
      }),
    }));

    const payload: CustomProgram = {
      id: initialProgram?.id ?? `prog-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmedName,
      level,
      goalType,
      totalWeeks: finalWeeks.length,
      restDays: [...restDays].sort((a, b) => a - b),
      weeks: finalWeeks,
      startDate,
      status: 'active',
      generationLevel: initialProgram?.generationLevel ?? 1,
      ...(initialProgram?.sourceTemplateId ? { sourceTemplateId: initialProgram.sourceTemplateId } : {}),
      createdAt: initialProgram?.createdAt ?? now,
      updatedAt: now,
    };

    setSaving(true);
    setError(null);
    try {
      await onSave(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan program kustom.');
    } finally {
      setSaving(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border border-white/15 bg-[#121215] shadow-2xl sm:rounded-3xl"
      >
        {/* Header Modal */}
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate font-display text-base font-extrabold text-white sm:text-lg">
              {initialProgram ? 'Edit Program Latihan' : 'Buat Program Sendiri'}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Susun siklus 1–12 minggu dengan hari libur tetap, target HR, pace, dan Minggu Deload.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup builder program"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#18181D] text-zinc-300 transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        {/* Body Form */}
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
            {error && (
              <p
                role="alert"
                className="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
              >
                {error}
              </p>
            )}

            {/* Metadata Program */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="cp-name" className="block text-xs font-semibold text-zinc-300">
                  Nama Program
                </label>
                <input
                  id="cp-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Persiapan 10K 80:20"
                  className="mt-1 h-11 w-full rounded-xl border border-white/15 bg-[#18181D] px-3 text-sm font-medium text-white placeholder:text-zinc-500 focus:border-[#BEF264] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="cp-level" className="block text-xs font-semibold text-zinc-300">
                  Tingkat Program
                </label>
                <select
                  id="cp-level"
                  value={level}
                  onChange={(e) => setLevel(e.target.value as CustomProgramLevel)}
                  className="mt-1 h-11 w-full rounded-xl border border-white/15 bg-[#18181D] px-3 text-sm text-white focus:border-[#BEF264] focus:outline-none"
                >
                  {LEVEL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cp-goal" className="block text-xs font-semibold text-zinc-300">
                  Fokus Tujuan
                </label>
                <select
                  id="cp-goal"
                  value={goalType}
                  onChange={(e) => setGoalType(e.target.value as CustomProgramGoalType)}
                  className="mt-1 h-11 w-full rounded-xl border border-white/15 bg-[#18181D] px-3 text-sm text-white focus:border-[#BEF264] focus:outline-none"
                >
                  {GOAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cp-weeks" className="block text-xs font-semibold text-zinc-300">
                  Jumlah Minggu (1–12)
                </label>
                <input
                  id="cp-weeks"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={12}
                  value={totalWeeksDraft}
                  onChange={(e) => setTotalWeeksDraft(e.target.value)}
                  onBlur={() => {
                    const n = Number(totalWeeksDraft.trim());
                    if (!Number.isFinite(n) || totalWeeksDraft.trim() === '') {
                      setTotalWeeksDraft(String(totalWeeks));
                    } else {
                      resizeWeeks(n);
                    }
                  }}
                  className="mt-1 h-11 w-full rounded-xl border border-white/15 bg-[#18181D] px-3 font-mono text-sm font-bold tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="cp-start" className="block text-xs font-semibold text-zinc-300">
                  Tanggal Mulai Siklus
                </label>
                <input
                  id="cp-start"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="mt-1 h-11 w-full rounded-xl border border-white/15 bg-[#18181D] px-3 font-mono text-sm text-white focus:border-[#BEF264] focus:outline-none"
                />
              </div>
            </div>

            {/* Checklist Hari Libur Tetap */}
            <div>
              <div className="text-xs font-semibold text-zinc-300">
                Hari Libur Tetap (default: Senin &amp; Kamis)
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {DAY_ORDER_MON_FIRST.map((dow) => {
                  const isRest = restDays.includes(dow);
                  return (
                    <button
                      key={dow}
                      type="button"
                      onClick={() => toggleRestDay(dow)}
                      aria-pressed={isRest}
                      className={`min-h-[40px] rounded-xl border px-3 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                        isRest
                          ? 'border-amber-400/45 bg-amber-400/15 text-amber-300'
                          : 'border-white/10 bg-[#18181D] text-zinc-400 hover:text-white'
                      }`}
                    >
                      {DAY_SHORT[dow]} {isRest ? '· Libur' : ''}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tab Minggu + Aksi Cepat */}
            <div className="space-y-2.5 border-t border-white/[0.08] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {weeks.map((w, idx) => (
                    <button
                      key={w.weekNumber}
                      type="button"
                      onClick={() => setActiveWeekIdx(idx)}
                      className={`min-h-[38px] rounded-xl border px-3 font-mono text-xs font-bold tabular-nums transition ${
                        idx === activeWeekIdx
                          ? 'border-[#BEF264]/50 bg-[#BEF264]/15 text-[#BEF264]'
                          : 'border-white/10 bg-[#18181D] text-zinc-300 hover:border-white/25'
                      }`}
                    >
                      M{w.weekNumber}
                      {w.isDeload ? ' Deload' : ''}
                    </button>
                  ))}
                </div>

                <span className="font-mono text-xs font-semibold tabular-nums text-sky-400">
                  Total Minggu {currentWeek?.weekNumber}: {weeklyDistanceKm(currentWeek).toFixed(1)} km
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={activeWeekIdx === 0}
                  onClick={handleCopyPreviousWeek}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-[#18181D] px-3 text-xs font-bold text-zinc-200 transition hover:border-white/30 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Copy size={13} aria-hidden />
                  <span>Salin Minggu Sebelumnya</span>
                </button>

                <button
                  type="button"
                  onClick={handleInsertDeloadWeek4}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-sky-400/35 bg-sky-400/10 px-3 text-xs font-bold text-sky-300 transition hover:bg-sky-400/20"
                >
                  <Sparkles size={13} aria-hidden />
                  <span>Sisipkan Deload Minggu ke-4</span>
                </button>
              </div>
            </div>

            {/* Editor Jadwal Per Hari */}
            {currentWeek && (
              <div className="space-y-2.5">
                {currentWeek.days.map((day) => {
                  const dr = getDraft(day.dayOfWeek);
                  const isRest = day.sessionType === 'rest';
                  const showIntervals =
                    day.sessionType === 'run_walk' ||
                    day.sessionType === 'quality_8020' ||
                    day.sessionType === 'tempo';

                  return (
                    <div
                      key={day.dayOfWeek}
                      className="rounded-2xl border border-white/10 bg-[#18181D] p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-white">
                          {DAY_LABEL_ID[day.dayOfWeek]}
                        </span>

                        <select
                          aria-label={`Tipe sesi ${DAY_LABEL_ID[day.dayOfWeek]}`}
                          value={day.sessionType}
                          onChange={(e) => {
                            const nextType = e.target.value as CustomDaySessionType;
                            updateDay(day.dayOfWeek, () =>
                              nextType === 'rest'
                                ? makeDefaultRestDay(day.dayOfWeek)
                                : makeDefaultActiveDay(day.dayOfWeek, nextType),
                            );
                          }}
                          className="h-10 rounded-xl border border-white/15 bg-[#121215] px-2.5 text-xs font-bold text-white focus:border-[#BEF264] focus:outline-none"
                        >
                          {SESSION_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      {!isRest && (
                        <div className="mt-2.5 space-y-2.5">
                          <input
                            type="text"
                            aria-label={`Judul sesi ${DAY_LABEL_ID[day.dayOfWeek]}`}
                            value={day.title}
                            onChange={(e) =>
                              updateDay(day.dayOfWeek, (d) => ({ ...d, title: e.target.value }))
                            }
                            placeholder="Nama sesi latihan"
                            className="h-10 w-full rounded-xl border border-white/10 bg-[#121215] px-3 text-xs font-semibold text-white focus:border-[#BEF264] focus:outline-none"
                          />

                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            <div>
                              <label className="block text-[11px] text-zinc-400">Durasi (mnt)</label>
                              <input
                                type="number"
                                inputMode="numeric"
                                placeholder="35"
                                value={
                                  dr.durationMin !== undefined
                                    ? dr.durationMin
                                    : day.durationMin != null
                                      ? String(day.durationMin)
                                      : ''
                                }
                                onChange={(e) => setDraftField(day.dayOfWeek, 'durationMin', e.target.value)}
                                onBlur={(e) => commitDayNumberOnBlur(day, 'durationMin', e.target.value)}
                                className="mt-0.5 h-10 w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono text-xs tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-zinc-400">Jarak (km)</label>
                              <input
                                type="number"
                                inputMode="decimal"
                                step="0.1"
                                placeholder="5.0"
                                value={
                                  dr.distanceKm !== undefined
                                    ? dr.distanceKm
                                    : day.distanceKm != null
                                      ? String(day.distanceKm)
                                      : ''
                                }
                                onChange={(e) => setDraftField(day.dayOfWeek, 'distanceKm', e.target.value)}
                                onBlur={(e) => commitDayNumberOnBlur(day, 'distanceKm', e.target.value)}
                                className="mt-0.5 h-10 w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono text-xs tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-zinc-400">HR Min (bpm)</label>
                              <input
                                type="number"
                                inputMode="numeric"
                                placeholder="125"
                                value={
                                  dr.hrMin !== undefined
                                    ? dr.hrMin
                                    : day.targetHrMin != null
                                      ? String(day.targetHrMin)
                                      : ''
                                }
                                onChange={(e) => setDraftField(day.dayOfWeek, 'hrMin', e.target.value)}
                                onBlur={(e) => commitDayNumberOnBlur(day, 'hrMin', e.target.value)}
                                className="mt-0.5 h-10 w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono text-xs tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-zinc-400">HR Maks (bpm)</label>
                              <input
                                type="number"
                                inputMode="numeric"
                                placeholder="145"
                                value={
                                  dr.hrMax !== undefined
                                    ? dr.hrMax
                                    : day.targetHrMax != null
                                      ? String(day.targetHrMax)
                                      : ''
                                }
                                onChange={(e) => setDraftField(day.dayOfWeek, 'hrMax', e.target.value)}
                                onBlur={(e) => commitDayNumberOnBlur(day, 'hrMax', e.target.value)}
                                className="mt-0.5 h-10 w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono text-xs tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-zinc-400">Pace Cepat (MM:SS)</label>
                              <input
                                type="text"
                                placeholder="06:30"
                                value={
                                  dr.paceMin !== undefined
                                    ? dr.paceMin
                                    : fmtPaceMmSs(day.targetPaceMinSecPerKm)
                                }
                                onChange={(e) => setDraftField(day.dayOfWeek, 'paceMin', e.target.value)}
                                onBlur={(e) => commitDayPaceOnBlur(day, 'paceMin', e.target.value)}
                                className="mt-0.5 h-10 w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono text-xs tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-zinc-400">Pace Santai (MM:SS)</label>
                              <input
                                type="text"
                                placeholder="07:30"
                                value={
                                  dr.paceMax !== undefined
                                    ? dr.paceMax
                                    : fmtPaceMmSs(day.targetPaceMaxSecPerKm)
                                }
                                onChange={(e) => setDraftField(day.dayOfWeek, 'paceMax', e.target.value)}
                                onBlur={(e) => commitDayPaceOnBlur(day, 'paceMax', e.target.value)}
                                className="mt-0.5 h-10 w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono text-xs tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
                              />
                            </div>

                            {showIntervals && (
                              <div>
                                <label className="block text-[11px] text-zinc-400">Ulangan Interval</label>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  placeholder="5"
                                  value={
                                    dr.repeatCount !== undefined
                                      ? dr.repeatCount
                                      : day.repeatCount != null
                                        ? String(day.repeatCount)
                                        : ''
                                  }
                                  onChange={(e) => setDraftField(day.dayOfWeek, 'repeatCount', e.target.value)}
                                  onBlur={(e) => commitDayNumberOnBlur(day, 'repeatCount', e.target.value)}
                                  className="mt-0.5 h-10 w-full rounded-xl border border-white/10 bg-[#121215] px-2.5 font-mono text-xs tabular-nums text-white focus:border-[#BEF264] focus:outline-none"
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Footer Modal */}
          <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-white/[0.08] px-5 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-2xl border border-white/15 bg-[#18181D] px-4 text-xs font-bold text-zinc-300 transition hover:text-white"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-2xl bg-[#BEF264] px-5 text-xs font-extrabold text-[#09090B] transition hover:bg-[#d4fc82] disabled:opacity-60"
            >
              <ShieldCheck size={15} aria-hidden />
              <span>{saving ? 'Menyimpan…' : 'Simpan & Aktifkan Program'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
