// Penjadwalan kalender nyata mundur dari targetRaceDate. Murni (tanpa UI/DOM) agar bisa diuji dengan node:test.
import { NIKE_5K_PLAN } from './templates/nike5k.ts';
import type { SessionKind } from './templates/nike5k.ts';
import { hrRange } from '../core/hrZones.ts';
import type { Zone } from '../core/hrZones.ts';
import { addDays, dayNum, fromDayNum, remaining, weekdayOf } from '../dates.ts';
import type { IsoDate } from '../dates.ts';
import { buildCurriculumTemplate } from './templates/scheduleTemplates.ts';
import type { Draft, Phase, Plan, PlanOptions, PlanSession, PlanWeek } from './templates/scheduleTemplates.ts';
import type { WorkoutBlock } from './workoutTypes.ts';
import type { ScheduleState } from './scheduleMutations.ts';

export type { RepeatBlock, SingleStep, WorkoutBlock } from './workoutTypes.ts';
export type { DurationType, SessionCategory, StepKind, TargetType } from './workoutTypes.ts';
export {
  WEEKDAY_SHORT,
  isValidIso,
  dayNum,
  fromDayNum,
  addDays,
  weekdayOf,
  getMondayIso,
  isoFromRaceTs,
  isoFromLocal,
  formatDateId,
  formatDayMonth,
  formatDayMonthYear,
  remaining,
  type IsoDate,
  type Remaining,
} from '../dates.ts';
export {
  BEGINNER_80_20_TEMPLATE,
  PROGRAM_TEMPLATES,
  adaptBeginnerSessionBySleepScore,
  beginnerDayToKind,
  beginnerDayPrimaryTargets,
  beginnerDayToStepStrings,
  beginnerStepsToWorkoutBlocks,
  PRESET_BLUEPRINTS,
  zoneForKind,
  buildCustomSessionRecord,
  estimateSpeedMinutes,
  sessionLoad,
  buildCurriculumTemplate,
  type IntensityBucket,
  type WorkoutIntervalStep,
  type DaySessionTemplate,
  type WeekPlanTemplate,
  type ProgramTemplate8020,
  type CurriculumId,
  type Phase,
  type Adjustment,
  type PlanSession,
  type PlanWeek,
  type Plan,
  type PlanOptions,
  type Draft,
  type CustomSessionInput,
  type PresetTemplateId,
  type PresetTemplateOptions,
  type PresetSessionBlueprint,
  type ScheduleStatus,
  type ScheduleSessionMeta,
  type SleepAdaptationMeta,
  type SleepAdaptationMode,
  type SleepBaselineSnapshot,
  type SleepStatus,
  type CheckpointRole,
} from './templates/scheduleTemplates.ts';
export {
  DEFAULT_SCHEDULE_STATE,
  SHIFT_LIMIT,
  MIN_TRAINING_DAYS,
  DEFAULT_SLEEP_SCORE,
  normalizeScheduleState,
  toggleDay,
  shiftAll,
  resetSchedule,
  setSessionDate,
  toggleDone,
  unlinkDeletedWorkout,
  clampSleepScore,
  setSleepScore,
  normalizeSleepStatus,
  setSleepHistoryEntry,
  deleteSleepHistoryEntry,
  acceptAdaptationSuggestion,
  rejectAdaptationSuggestion,
  swapSessions,
  addCustomSession,
  isSessionContentLocked,
  updateCustomSession,
  unlockSessionContent,
  deleteCustomSession,
  upsertEditedSession,
  deleteSession,
  deleteSessionsOnDate,
  clearAllSessions,
  setProgramTitle,
  applyPresetTemplate,
  type AdaptationDecisionStatus,
  type RaceCheckpoint,
  type RaceResult,
  type ScheduleState,
} from './scheduleMutations.ts';

export const NIKE_WEEKS = NIKE_5K_PLAN.length; // 8
export const BASE_GROWTH = 0.1; // maks +10%/minggu pada fase Base Building
export const TAPER_CUT = 0.35; // pemangkasan volume minggu terakhir (rentang yang diminta: 30–40%)
/** ASUMSI: volume awal Base minimal 10 km/minggu (data 28 hari yang sangat sedikit tidak dipakai mentah-mentah) dan tiap Easy Run minimal 2 km. */
export const MIN_BASE_WEEKLY_KM = 10;
export const MIN_EASY_KM = 2;
/** Easy/Recovery Run dikunci pendek (Base: 2,0–2,5 km; Nike: maks 30 menit); Long Run ≥ Easy terpanjang + 1,5 km atau + 15 menit. */
export const RECOVERY_MAX_KM = 2.5;
export const RECOVERY_MAX_MIN = 30;
export const LONG_MARGIN_KM = 1.5;
export const LONG_MARGIN_MIN = 15;
/** ASUMSI: Long Run fase Base tidak melebihi 40% volume mingguan (kecuali untuk memenuhi margin di atas). */
const BASE_LONG_MAX_SHARE = 0.4;
/** ASUMSI: persentase long run dari volume mingguan pada fase Base. */
const BASE_LONG_SHARE = 0.35;

const round1 = (n: number) => Math.round(n * 10) / 10;
const PRIORITY: Record<SessionKind, number> = { race: 4, long: 3, speed: 2, recovery: 1, rest: 0 };

/** Pilih `n` sesi yang dipertahankan: buang prioritas terendah dulu (recovery), yang paling awal lebih dulu. Urutan asli dipertahankan. */
export function pickSessions<T extends { kind: SessionKind; test?: unknown }>(list: T[], n: number): number[] {
  const pr = (x: T) => (x.test ? 3 : PRIORITY[x.kind]);
  const idx = list.map((_, i) => i);
  while (idx.length > Math.max(0, n)) {
    let drop = 0;
    for (let k = 1; k < idx.length; k++) if (pr(list[idx[k]]) < pr(list[idx[drop]])) drop = k;
    idx.splice(drop, 1);
  }
  return idx;
}

/** Pilih `n` slot dari `slots` (terurut) dengan jarak merata; slot pertama dan terakhir selalu ikut bila n ≥ 2. */
function spreadSlots(slots: IsoDate[], n: number): IsoDate[] {
  if (n >= slots.length) return slots;
  if (n <= 0) return [];
  if (n === 1) return [slots[slots.length - 1]];
  return Array.from({ length: n }, (_, i) => slots[Math.round((i * (slots.length - 1)) / (n - 1))]);
}

const isWeekend = (iso: IsoDate) => {
  const w = weekdayOf(iso);
  return w === 0 || w === 6;
};
const adjacent = (a: IsoDate | null, b: IsoDate | null) => a != null && b != null && Math.abs(dayNum(a) - dayNum(b)) === 1;

interface AssignCtx {
  prevLong: IsoDate | null;
  prevSpeed: IsoDate | null;
}

/**
 * Tempatkan sesi pada slot hari. Aturan: Long Run di akhir pekan pilihan (Sab/Min) bila ada;
 * Speed tidak bersebelahan dengan Long Run (minggu ini maupun sebelumnya) dan sebisa mungkin tidak bersebelahan satu sama lain.
 * Speed yang tidak bisa ditempatkan tanpa melanggar aturan diturunkan menjadi Easy Run.
 */
export function assignWeek(drafts: Draft[], slotsAll: IsoDate[], ctx: AssignCtx): Array<{ draft: Draft; date: IsoDate }> {
  const slots = spreadSlots(slotsAll, drafts.length);
  const free = [...slots];
  const out: Array<{ draft: Draft; date: IsoDate }> = [];
  const take = (d: IsoDate) => free.splice(free.indexOf(d), 1);

  let longDate: IsoDate | null = null;
  const longDraft = drafts.find((d) => d.kind === 'long');
  if (longDraft && free.length) {
    const ok = free.filter((d) => !adjacent(d, ctx.prevSpeed));
    const pool = ok.length ? ok : free;
    const weekend = pool.filter(isWeekend);
    const preferred = longDraft.fixedWeekday != null ? pool.find((d) => weekdayOf(d) === longDraft.fixedWeekday) : undefined;
    longDate = preferred ?? (weekend.length ? weekend : pool)[(weekend.length ? weekend : pool).length - 1];
    take(longDate);
    out.push({ draft: longDraft, date: longDate });
  }

  const speedDates: IsoDate[] = [];
  const placed = new Map<Draft, IsoDate>();
  // Tes (3K/5K) lebih dulu: ditaruh di hari tetapnya (Sabtu) dan boleh bersebelahan dengan Long Run karena Long Run setelahnya ringan.
  const speeds = drafts.filter((x) => x.kind === 'speed').sort((a, b) => Number(!!b.test) - Number(!!a.test));
  for (const d of speeds) {
    if (d.test) {
      const hardOk = free.filter((x) => !adjacent(x, longDate) && !adjacent(x, ctx.prevLong));
      const pick = free.find((x) => weekdayOf(x) === d.fixedWeekday) ?? hardOk[0] ?? free[0];
      if (pick) {
        take(pick);
        speedDates.push(pick);
        placed.set(d, pick);
      }
      continue;
    }
    const hardOk = free.filter((x) => !adjacent(x, longDate) && !adjacent(x, ctx.prevLong));
    const soft = hardOk.filter((x) => !speedDates.some((p) => adjacent(x, p)));
    const fixed =
      d.fixedWeekday != null
        ? (soft.find((x) => weekdayOf(x) === d.fixedWeekday) ?? hardOk.find((x) => weekdayOf(x) === d.fixedWeekday))
        : undefined;
    const pick = fixed ?? (soft.length ? soft : hardOk)[0];
    if (pick) {
      take(pick);
      speedDates.push(pick);
      placed.set(d, pick);
    }
  }
  for (const d of drafts) {
    if (d.kind === 'speed') {
      const dt = placed.get(d);
      if (dt) out.push({ draft: d, date: dt });
      else if (free.length) {
        const dt2 = free.shift() as IsoDate;
        out.push({
          draft: {
            ...d,
            kind: 'recovery',
            zone: 'easy',
            repKm: undefined,
            name: 'Easy Run (pengganti Speed)',
            steps: [],
            durationMin: Math.min(d.durationMin ?? 35, 35),
            demoted: true,
          },
          date: dt2,
        });
      }
    } else if (d.kind === 'recovery') {
      if (free.length) {
        const fixedIdx = d.fixedWeekday != null ? free.findIndex((x) => weekdayOf(x) === d.fixedWeekday) : -1;
        const dt = fixedIdx >= 0 ? free.splice(fixedIdx, 1)[0] : (free.shift() as IsoDate);
        out.push({ draft: d, date: dt });
      }
    }
  }
  return out.sort((a, b) => dayNum(a.date) - dayNum(b.date));
}

/** Volume mingguan Base: +10%/minggu dari volume awal, berhenti naik di batas `maxKm`. */
export function baseVolumes(count: number, startKm: number, maxKm: number): number[] {
  const start = Math.max(1, startKm);
  const cap = Math.max(maxKm, start);
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(round1(Math.min(cap, i === 0 ? start : out[i - 1] * (1 + BASE_GROWTH))));
  return out;
}

const renameForMinutes = (name: string, min: number): string =>
  name === 'Easy Run' || name === 'Long Run' ? name : /^\d+'/.test(name) ? name.replace(/^\d+'/, `${min}'`) : `${min} menit`;

/**
 * Kunci Easy/Recovery pendek dan pastikan Long Run lebih panjang: selisih ≥ 1,5 km ATAU ≥ 15 menit dari
 * Easy/Recovery terpanjang di minggu yang sama (Long Run dinaikkan seperlunya). Minggu deload dikecualikan.
 */
export function enforceLongMargin(drafts: Draft[], easyPace: number, capRecovery: boolean, exempt = false): Draft[] {
  const safeEasyPace = Number.isFinite(easyPace) && easyPace > 0 ? easyPace : 360;
  let out = drafts.map((d) => ({ ...d }));
  if (capRecovery) {
    out = out.map((d) => {
      if (d.kind !== 'recovery' || (d.zone !== 'easy' && d.zone !== 'maf') || d.demoted || d.durationMin == null || d.durationMin <= RECOVERY_MAX_MIN) return d;
      const km = d.distanceKm != null && d.durationMin > 0 ? round1((d.distanceKm * RECOVERY_MAX_MIN) / d.durationMin) : null;
      return { ...d, durationMin: RECOVERY_MAX_MIN, distanceKm: km, name: renameForMinutes(d.name, RECOVERY_MAX_MIN) };
    });
  }
  if (exempt) return out;
  const easy = out.filter((d) => d.kind === 'recovery' && (d.zone === 'easy' || d.zone === 'maf') && d.durationMin != null);
  const li = out.findIndex((d) => d.kind === 'long' && d.durationMin != null);
  if (li < 0 || !easy.length) return out;
  const L = out[li];
  const eMin = Math.max(...easy.map((d) => d.durationMin as number));
  const eKm = Math.max(...easy.map((d) => d.distanceKm ?? ((d.durationMin as number) * 60) / safeEasyPace));
  const lMin = L.durationMin as number;
  const lKm = L.distanceKm ?? (lMin * 60) / safeEasyPace;
  if (lMin - eMin >= LONG_MARGIN_MIN || lKm - eKm >= LONG_MARGIN_KM) return out;
  const needMin = Math.ceil(Math.min(eMin + LONG_MARGIN_MIN, ((eKm + LONG_MARGIN_KM) * safeEasyPace) / 60));
  out[li] = { ...L, durationMin: needMin, distanceKm: round1((needMin * 60) / safeEasyPace), name: renameForMinutes(L.name, needMin) };
  return out;
}

export function buildPlan(o: PlanOptions): Plan {
  const { daysRemaining, weeksRemaining } = remaining(o.raceIso, o.todayIso);
  if (daysRemaining < 0) return { weeks: [], daysRemaining, weeksRemaining: 0, baseWeeks: 0, totalWeeks: 0 };

  const safeEasyPace = Number.isFinite(o.easyPaceSecPerKm) && o.easyPaceSecPerKm > 0 ? o.easyPaceSecPerKm : 360;
  const isCustomNeutral = o.curriculum === 'custom';
  const tpl = isCustomNeutral ? null : buildCurriculumTemplate(o.curriculum ?? 'nike5k', safeEasyPace);
  const tplWeeks = tpl ? tpl.weeks.length : 0;
  const total = Math.max(1, weeksRemaining);
  const peakCount = isCustomNeutral ? 0 : Math.min(tplWeeks, total);
  const baseCount = total - peakCount;
  const volumes = baseVolumes(baseCount, Math.max(o.startWeeklyKm, MIN_BASE_WEEKLY_KM), o.maxWeeklyKm);
  const raceDay = o.raceIso;
  const weeks: PlanWeek[] = [];
  let ctx: AssignCtx = { prevLong: null, prevSpeed: null };
  const marginKm = Math.max(LONG_MARGIN_KM, (LONG_MARGIN_MIN * 60) / safeEasyPace);
  const withHr = (zone: Zone | undefined) => (zone ? hrRange(zone, o.maxHr, o.mafHr) : null);

  for (let i = 0; i < total; i++) {
    const end = addDays(raceDay, -7 * (total - 1 - i));
    const start = addDays(end, -6);
    const isLast = i === total - 1;
    const isBase = i < baseCount;
    const tIdx = tplWeeks - peakCount + (i - baseCount);
    const tw = isBase || !tpl ? null : tpl.weeks[tIdx];

    let slots: IsoDate[] = [];
    for (let d = Math.max(dayNum(start), dayNum(o.todayIso)); d <= dayNum(end); d++) {
      const iso = fromDayNum(d);
      if (o.days.includes(weekdayOf(iso)) && !(isLast && iso === raceDay)) slots.push(iso);
    }
    // Minggu lomba (templat tanpa shake-out): sisakan hari sebelum lomba untuk istirahat bila masih ada ≥ 2 slot lain.
    if (isLast && (!tpl || !tpl.keepPreRaceDay) && slots.length > 2 && slots[slots.length - 1] === addDays(raceDay, -1)) slots = slots.slice(0, -1);

    let drafts: Draft[];
    let plannedKm: number | null = null;
    if (isBase) {
      const V = volumes[i];
      const n = o.days.length <= 1 ? 1 : Math.max(2, Math.min(o.days.length, 1 + Math.floor((V * (1 - BASE_LONG_SHARE)) / MIN_EASY_KM)));
      const easyKm = n > 1 ? Math.min(RECOVERY_MAX_KM, Math.max(MIN_EASY_KM, round1((V * (1 - BASE_LONG_SHARE)) / (n - 1)))) : 0;
      const longKm = n === 1 ? V : round1(Math.max(easyKm + marginKm, Math.min(V - easyKm * (n - 1), V * BASE_LONG_MAX_SHARE)));
      const bj = baseCount - i; // b1 = minggu Base tepat sebelum blok puncak (id stabil seiring waktu)
      const mk = (kind: SessionKind, km: number, k: number): Draft => ({
        id: `b${bj}-${k}`,
        kind,
        name: kind === 'long' ? 'Long Run' : 'Easy Run',
        steps: [],
        zone: o.curriculum === 'maf' ? 'maf' : 'easy',
        distanceKm: km,
        durationMin: Math.round((km * safeEasyPace) / 60),
      });
      drafts = n === 1 ? [mk('long', longKm, 0)] : [...Array.from({ length: n - 1 }, (_, k) => mk('recovery', easyKm, k)), mk('long', longKm, n - 1)];
      plannedKm = round1(easyKm * (n - 1) + longKm);
    } else {
      drafts = (tw as NonNullable<typeof tw>).sessions.map((x) => ({
        id: `${tpl!.idPrefix}${tIdx}-${x.key}`,
        kind: x.kind,
        name: x.name,
        steps: x.steps,
        zone: x.zone,
        distanceKm: x.distanceKm,
        durationMin: x.durationMin,
        test: x.test,
        repKm: x.repKm,
        fixedWeekday: x.fixedWeekday,
        ...(x.structuredSteps ? { structuredSteps: x.structuredSteps } : {}),
        ...(x.hr !== undefined ? { hr: x.hr } : {}),
        ...(x.pace ? { pace: x.pace } : {}),
        ...(x.note ? { note: x.note } : {}),
      }));
    }

    const picked = pickSessions(drafts, slots.length).map((k) => drafts[k]);
    const keep = enforceLongMargin(picked, safeEasyPace, Boolean(tpl?.capRecovery && !isBase), !!tw?.deload);
    const placed = assignWeek(keep, slots, ctx);
    const phase: Phase = isCustomNeutral ? (isLast ? 'taper' : 'build') : isBase ? 'base' : isLast ? 'taper' : 'build';

    const sessions: PlanSession[] = placed.map(({ draft, date }) => {
      const ext = draft as Draft & {
        structuredSteps?: WorkoutBlock[];
        hr?: [number, number] | null;
        pace?: [number, number] | null;
        note?: string;
      };
      let { durationMin, distanceKm, name } = draft;
      let note: string | undefined = ext.note;
      if (phase === 'taper' && tpl?.taperCut) {
        const f = 1 - TAPER_CUT;
        if (durationMin != null) durationMin = Math.round(durationMin * f);
        if (distanceKm != null) distanceKm = round1(distanceKm * f);
        if (draft.kind === 'speed') note = `Taper: kurangi volume ±${Math.round(TAPER_CUT * 100)}% (lebih sedikit pengulangan), pertahankan pace.`;
        else if (durationMin != null) name = `${durationMin} menit (taper −${Math.round(TAPER_CUT * 100)}%)`;
      }
      return {
        id: draft.id,
        weekNo: i + 1,
        phase,
        kind: draft.kind,
        name,
        steps: draft.steps,
        ...(ext.structuredSteps ? { structuredSteps: ext.structuredSteps } : {}),
        date,
        baseDate: date,
        distanceKm,
        durationMin,
        note,
        demoted: draft.demoted,
        zone: draft.zone,
        hr: ext.hr !== undefined ? ext.hr : withHr(draft.zone),
        ...(ext.pace ? { pace: ext.pace } : {}),
        test: draft.test,
        repKm: draft.repKm,
      };
    });

    if (isLast) {
      sessions.push({
        id: 'race',
        weekNo: i + 1,
        phase: 'race',
        kind: 'race',
        name: o.raceName,
        steps: tpl?.raceSteps ?? [],
        date: raceDay,
        baseDate: raceDay,
        distanceKm: null,
        durationMin: null,
        zone: 'race',
        hr: withHr('race'),
      });
    }

    const longS = [...sessions].reverse().find((s) => s.kind === 'long');
    const speedS = [...sessions].reverse().find((s) => s.kind === 'speed');
    ctx = { prevLong: longS?.date ?? ctx.prevLong, prevSpeed: speedS?.date ?? null };
    weeks.push({ weekNo: i + 1, phase, startIso: start, endIso: end, plannedKm, title: tw?.title, deload: tw?.deload, sessions });
  }
  return { weeks, daysRemaining, weeksRemaining, baseWeeks: baseCount, totalWeeks: total };
}

/** Terapkan geser global, tanggal manual, serta prioritaskan sesi kustom di atas jadwal kalender dasar. */
export function applyScheduleState(plan: Plan, state: ScheduleState, raceIso: IsoDate): Plan {
  const lastAllowed = addDays(raceIso, -1);
  const deletedSet = new Set(state.deletedIds ?? []);
  const withMeta = (s: PlanSession): PlanSession => {
    const meta = state.sessionMeta?.[s.id];
    return meta ? { ...s, ...meta } : s;
  };
  let weeks: PlanWeek[] = plan.weeks.map((w) => ({
    ...w,
    sessions: state.clearedByUser
      ? []
      : state.customOnly
        ? w.sessions.filter((s) => s.kind === 'race' && !deletedSet.has(s.id)).map(withMeta)
        : w.sessions
            .filter((s) => !deletedSet.has(s.id))
            .map((s) => {
              if (s.kind === 'race') return withMeta(s);
              let date = state.overrides[s.id] ?? addDays(s.baseDate, state.shift);
              if (dayNum(date) > dayNum(lastAllowed)) date = lastAllowed;
              return withMeta({ ...s, date });
            }),
  }));

  const insertOverlay = (overlay: PlanSession[], replaceRaceOnMatch: boolean) => {
    if (overlay.length === 0 || weeks.length === 0) return;
    const coveredDates = new Set(overlay.filter((s) => s.kind !== 'race').map((s) => s.date));
    const hasCustomRace = replaceRaceOnMatch && overlay.some((s) => s.kind === 'race');
    weeks = weeks.map((w) => ({
      ...w,
      sessions: w.sessions.filter((s) => {
        if (s.kind === 'race') return !hasCustomRace;
        return !coveredDates.has(s.date);
      }),
    }));
    for (const item of overlay) {
      let targetIdx = weeks.findIndex((w) => dayNum(w.startIso) <= dayNum(item.date) && dayNum(item.date) <= dayNum(w.endIso));
      if (targetIdx < 0) {
        targetIdx = dayNum(item.date) < dayNum(weeks[0].startIso) ? 0 : weeks.length - 1;
      }
      const targetWeek = weeks[targetIdx];
      const phase: Phase = item.kind === 'race' ? 'race' : targetWeek.phase === 'race' ? 'build' : targetWeek.phase;
      weeks[targetIdx] = {
        ...targetWeek,
        sessions: [...targetWeek.sessions, withMeta({ ...item, weekNo: targetWeek.weekNo, phase })],
      };
    }
    weeks = weeks.map((w) => ({
      ...w,
      sessions: [...w.sessions].sort(
        (a, b) => dayNum(a.date) - dayNum(b.date) || (a.kind === 'race' ? 1 : b.kind === 'race' ? -1 : 0),
      ),
    }));
  };

  if (state.customSessions && state.customSessions.length > 0) {
    const customMapped: PlanSession[] = state.customSessions
      .filter((s) => !deletedSet.has(s.id))
      .map((s) => {
        let date = state.overrides[s.id] ?? s.date;
        if (weeks.length > 0 && s.kind !== 'race' && dayNum(date) > dayNum(lastAllowed)) date = lastAllowed;
        return withMeta({ ...s, date });
      })
      .sort((a, b) => dayNum(a.date) - dayNum(b.date) || (a.kind === 'race' ? 1 : b.kind === 'race' ? -1 : 0));
    if (weeks.length > 0) {
      insertOverlay(customMapped, true);
    } else if (customMapped.length > 0) {
      const startIso = customMapped[0].date;
      const endIso = customMapped[customMapped.length - 1].date;
      weeks = [
        {
          weekNo: 1,
          phase: customMapped.some((s) => s.kind === 'race') ? 'race' : 'build',
          startIso,
          endIso,
          plannedKm: null,
          sessions: customMapped.map((s) => ({ ...s, weekNo: 1 })),
        },
      ];
    }
  }

  return { ...plan, weeks };
}

export const flattenPlan = (plan: Plan): PlanSession[] =>
  plan.weeks.flatMap((w) => w.sessions).sort((a, b) => dayNum(a.date) - dayNum(b.date) || a.weekNo - b.weekNo);

/** Selesai bila dicentang manual, tertaut workout, atau (tanggal ≤ hari ini) ada catatan latihan pada tanggal itu. */
export function completedIds(sessions: PlanSession[], workoutDays: ReadonlySet<IsoDate>, state: ScheduleState, todayIso: IsoDate): Set<string> {
  const out = new Set<string>();
  for (const s of sessions) {
    if (s.kind === 'rest') continue;
    const meta = state.sessionMeta?.[s.id];
    if (meta?.manualUnchecked && !state.done[s.id]) continue;
    const isCompletedMeta =
      s.status === 'completed' ||
      Boolean(s.completedWorkoutId) ||
      meta?.status === 'completed' ||
      Boolean(meta?.completedWorkoutId);
    if (isCompletedMeta || state.done[s.id] || (dayNum(s.date) <= dayNum(todayIso) && workoutDays.has(s.date))) {
      out.add(s.id);
    }
  }
  return out;
}

export const autoCompleted = (s: PlanSession, workoutDays: ReadonlySet<IsoDate>, todayIso: IsoDate): boolean =>
  s.kind !== 'rest' && dayNum(s.date) <= dayNum(todayIso) && workoutDays.has(s.date);
