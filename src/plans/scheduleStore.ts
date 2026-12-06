import {
  acceptAdaptationSuggestion,
  addCustomSession,
  applyPresetTemplate,
  clampSleepScore,
  clearAiSchedule,
  clearAllSessions,
  DEFAULT_SCHEDULE_STATE,
  DEFAULT_SLEEP_SCORE,
  deleteCustomSession,
  deleteSession,
  deleteSessionsOnDate,
  normalizeScheduleState,
  rejectAdaptationSuggestion,
  resetSchedule,
  setProgramTitle,
  setSleepScore,
  updateCustomSession,
  upsertAiSessionForDate,
} from './schedule.ts';
import type {
  CustomSessionInput,
  IsoDate,
  PlanSession,
  PresetTemplateId,
  PresetTemplateOptions,
  ScheduleState,
} from './schedule.ts';
import { normalizePlanMode } from './planSelector.ts';
import type { PlanMode } from './planSelector.ts';
import { normalizeMafAdj } from './maf.ts';
import type { MafAdjustment } from './maf.ts';

export const SCHEDULE_KEY = 'laju_schedule_v1';
export const SLEEP_SCORE_KEY = 'laju_sleep_score_v1';

export function loadScheduleState(): ScheduleState {
  try {
    const raw = localStorage.getItem(SCHEDULE_KEY);
    if (!raw) {
      return {
        ...DEFAULT_SCHEDULE_STATE,
        days: [...DEFAULT_SCHEDULE_STATE.days],
        initialized: false,
      };
    }
    const parsed = normalizeScheduleState(JSON.parse(raw));
    if (!parsed) {
      return {
        ...DEFAULT_SCHEDULE_STATE,
        days: [...DEFAULT_SCHEDULE_STATE.days],
        initialized: false,
      };
    }
    return { ...parsed, initialized: true };
  } catch {
    return {
      ...DEFAULT_SCHEDULE_STATE,
      days: [...DEFAULT_SCHEDULE_STATE.days],
      initialized: false,
    };
  }
}

export function saveScheduleState(s: ScheduleState): void {
  try {
    const next: ScheduleState = { ...s, initialized: true };
    const normalized = normalizeScheduleState(next) ?? next;
    localStorage.setItem(SCHEDULE_KEY, JSON.stringify(normalized));
  } catch { /* penyimpanan tidak tersedia: abaikan */ }
}

export function saveAiScheduleState(current: ScheduleState, aiSessions: PlanSession[], aiSummary?: string): ScheduleState {
  const next: ScheduleState = {
    ...clearAiSchedule(current),
    initialized: true,
    ...(aiSessions.length > 0 ? { aiSessions } : {}),
    ...(aiSummary?.trim() ? { aiSummary: aiSummary.trim() } : {}),
  };
  saveScheduleState(next);
  return next;
}

export function clearAiScheduleState(current: ScheduleState): ScheduleState {
  const next = clearAiSchedule(current);
  saveScheduleState(next);
  return next;
}

export function getSleepScoreForDate(state: ScheduleState, dateIso: IsoDate): number | null {
  const raw = state.sleepScores?.[dateIso];
  return typeof raw === 'number' && Number.isFinite(raw) ? clampSleepScore(raw) : DEFAULT_SLEEP_SCORE;
}

export function setSleepScoreState(
  current: ScheduleState,
  dateIso: IsoDate,
  score: number | null,
): ScheduleState {
  const next = setSleepScore(current, dateIso, score);
  saveScheduleState(next);
  try {
    if (score == null || !Number.isFinite(score)) {
      localStorage.removeItem(SLEEP_SCORE_KEY);
    } else {
      localStorage.setItem(SLEEP_SCORE_KEY, JSON.stringify({ date: dateIso, score: clampSleepScore(score) }));
    }
  } catch { /* penyimpanan tidak tersedia: abaikan */ }
  return next;
}

export function acceptAdaptationSuggestionState(current: ScheduleState, suggestionId: string): ScheduleState {
  const next = acceptAdaptationSuggestion(current, suggestionId);
  saveScheduleState(next);
  return next;
}

export function rejectAdaptationSuggestionState(current: ScheduleState, suggestionId: string): ScheduleState {
  const next = rejectAdaptationSuggestion(current, suggestionId);
  saveScheduleState(next);
  return next;
}

export function upsertAiSessionForDateState(
  current: ScheduleState,
  session: PlanSession,
  aiSummary?: string,
): ScheduleState {
  const next = upsertAiSessionForDate(current, session, aiSummary);
  saveScheduleState(next);
  return next;
}

export function addCustomSessionState(current: ScheduleState, input: CustomSessionInput): ScheduleState {
  const next = addCustomSession(current, input);
  saveScheduleState(next);
  return next;
}

export function updateCustomSessionState(
  current: ScheduleState,
  id: string,
  patch: Partial<CustomSessionInput>,
): ScheduleState {
  const next = updateCustomSession(current, id, patch);
  saveScheduleState(next);
  return next;
}

export function deleteCustomSessionState(current: ScheduleState, id: string): ScheduleState {
  const next = deleteCustomSession(current, id);
  saveScheduleState(next);
  return next;
}

export function deleteSessionState(
  current: ScheduleState,
  targetId: string,
  opts?: { extraDeletedIds?: string[]; markClearedIfEmpty?: boolean },
): ScheduleState {
  const next = deleteSession(current, targetId, opts);
  saveScheduleState(next);
  return next;
}

export function deleteSessionsOnDateState(
  current: ScheduleState,
  dateIso: IsoDate,
  baseIdsOnDate: string[] = [],
  markClearedIfEmpty = false,
): ScheduleState {
  const next = deleteSessionsOnDate(current, dateIso, baseIdsOnDate, markClearedIfEmpty);
  saveScheduleState(next);
  return next;
}

export function clearAllSessionsState(current: ScheduleState): ScheduleState {
  const next = clearAllSessions(current);
  saveScheduleState(next);
  return next;
}

export function resetScheduleState(current: ScheduleState): ScheduleState {
  const next = { ...resetSchedule(current), initialized: true };
  saveScheduleState(next);
  return next;
}

export function applyPresetTemplateState(
  current: ScheduleState,
  templateId: PresetTemplateId,
  opts: PresetTemplateOptions,
): ScheduleState {
  const next = applyPresetTemplate(current, templateId, opts);
  saveScheduleState(next);
  return next;
}

export function setProgramTitleState(current: ScheduleState, title: string): ScheduleState {
  const next = setProgramTitle(current, title);
  saveScheduleState(next);
  return next;
}

export const PLAN_MODE_KEY = 'laju_plan_mode_v1';
export function loadPlanMode(): PlanMode {
  try { return normalizePlanMode(localStorage.getItem(PLAN_MODE_KEY)); } catch { return 'auto'; }
}
export function savePlanMode(m: PlanMode): void {
  try { localStorage.setItem(PLAN_MODE_KEY, m); } catch { /* penyimpanan tidak tersedia: abaikan */ }
}

export const MAF_ADJ_KEY = 'laju_maf_adj_v1';
export function loadMafAdj(): MafAdjustment {
  try { return normalizeMafAdj(Number(localStorage.getItem(MAF_ADJ_KEY))); } catch { return 0; }
}
export function saveMafAdj(a: MafAdjustment): void {
  try { localStorage.setItem(MAF_ADJ_KEY, String(a)); } catch { /* penyimpanan tidak tersedia: abaikan */ }
}
