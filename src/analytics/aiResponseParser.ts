import { SLEEP_LOW_THRESHOLD } from './thresholds.ts';
import type { UserProfile, Workout } from './types.ts';
import type { IsoDate, PlanSession } from '../plans/schedule.ts';
import type { SessionKind } from '../plans/nike5k.ts';

export type AiCoachErrorCode =
  | 'missing_key'
  | 'offline'
  | 'proxy_disabled'
  | 'invalid_key'
  | 'quota_exceeded'
  | 'bad_request'
  | 'timeout'
  | 'network'
  | 'empty_response'
  | 'invalid_json'
  | 'api_error';

export class AiCoachError extends Error {
  readonly code: AiCoachErrorCode;
  constructor(code: AiCoachErrorCode, message: string) {
    super(message);
    this.name = 'AiCoachError';
    this.code = code;
  }
}

export interface AiTrainingPlanResult {
  summary: string;
  sessions: PlanSession[];
  source?: 'gemini' | 'fallback';
}

export interface DailyAiWorkoutResult {
  summary: string;
  session: PlanSession;
  source: 'gemini' | 'fallback';
}

export interface ProgramEvaluationResult {
  complianceScore: number;
  summary: string;
  analysisPoints: string[];
  nextAdjustments: string[];
}

export interface ParsePlanContext {
  profile: Pick<UserProfile, 'targetRaceDate'>;
  curriculum?: string;
}

const VALID_PLAN_KINDS: readonly Exclude<SessionKind, 'race'>[] = ['recovery', 'long', 'speed'];

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoLocal(s: unknown): s is IsoDate {
  if (typeof s !== 'string') return false;
  const m = ISO_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

function dayNumLocal(iso: IsoDate): number {
  const m = ISO_RE.exec(iso);
  if (!m) throw new Error(`Tanggal tidak valid: ${iso}`);
  return Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86_400_000;
}

function isoFromRaceTsLocal(ts: number): IsoDate {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function stripJsonCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

export function cleanPointText(text: string): string {
  return text
    .replace(/^(?:[-*•]|\d+[.)])\s+/, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/[#`]/g, '')
    .trim();
}

/** Memecah output poin Gemini menjadi daftar bersih untuk dirender di UI. */
export function parseCoachPoints(raw: string): string[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*(.*?)\*\*/g, '$1').trim())
    .filter(Boolean);
  return lines.slice(0, 6);
}

export function parseAiTrainingPlanResponse(raw: string, input: ParsePlanContext): AiTrainingPlanResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonCodeFence(raw));
  } catch {
    throw new AiCoachError(
      'invalid_json',
      'Respons jadwal AI bukan JSON yang valid. Silakan coba susun ulang jadwal.',
    );
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new AiCoachError('invalid_json', 'Struktur respons jadwal AI tidak valid.');
  }

  const obj = parsed as Record<string, unknown>;
  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  if (!summary) {
    throw new AiCoachError('invalid_json', 'Ringkasan analisis dari AI tidak boleh kosong.');
  }

  if (!Array.isArray(obj.sessions) || obj.sessions.length === 0) {
    throw new AiCoachError('invalid_json', 'Daftar sesi jadwal AI kosong atau tidak valid.');
  }

  const raceIso = input.profile.targetRaceDate > 0 ? isoFromRaceTsLocal(input.profile.targetRaceDate) : null;
  const raceDayNum = raceIso ? dayNumLocal(raceIso) : null;

  const sessions: PlanSession[] = obj.sessions.map((item, index) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new AiCoachError('invalid_json', `Sesi AI ke-${index + 1} tidak berbentuk objek yang valid.`);
    }
    const r = item as Record<string, unknown>;

    const date = r.date;
    if (!isValidIsoLocal(date)) {
      throw new AiCoachError('invalid_json', `Tanggal sesi AI ke-${index + 1} tidak valid.`);
    }
    if (raceDayNum != null && dayNumLocal(date) >= raceDayNum) {
      throw new AiCoachError(
        'invalid_json',
        `Tanggal sesi AI (${date}) melewati atau jatuh pada hari lomba (${raceIso}).`,
      );
    }

    if (typeof r.kind !== 'string' || !VALID_PLAN_KINDS.includes(r.kind as Exclude<SessionKind, 'race'>)) {
      throw new AiCoachError('invalid_json', `Jenis sesi AI ke-${index + 1} tidak valid.`);
    }
    const kind = r.kind as Exclude<SessionKind, 'race'>;

    const name = typeof r.name === 'string' ? r.name.trim() : '';
    if (!name) {
      throw new AiCoachError('invalid_json', `Nama sesi AI ke-${index + 1} tidak boleh kosong.`);
    }

    let distanceKm: number | null = null;
    if (r.distanceKm !== null && r.distanceKm !== undefined) {
      if (typeof r.distanceKm !== 'number' || !Number.isFinite(r.distanceKm) || r.distanceKm <= 0) {
        throw new AiCoachError('invalid_json', `Jarak sesi AI ke-${index + 1} tidak valid.`);
      }
      distanceKm = Math.round(r.distanceKm * 10) / 10;
    }

    let durationMin: number | null = null;
    if (r.durationMin !== null && r.durationMin !== undefined) {
      if (typeof r.durationMin !== 'number' || !Number.isFinite(r.durationMin) || r.durationMin <= 0) {
        throw new AiCoachError('invalid_json', `Durasi sesi AI ke-${index + 1} tidak valid.`);
      }
      durationMin = Math.round(r.durationMin);
    }

    let hr: [number, number] | null = null;
    if (r.hr !== null && r.hr !== undefined) {
      if (
        !Array.isArray(r.hr) ||
        r.hr.length !== 2 ||
        typeof r.hr[0] !== 'number' ||
        typeof r.hr[1] !== 'number' ||
        !Number.isFinite(r.hr[0]) ||
        !Number.isFinite(r.hr[1]) ||
        r.hr[0] <= 0 ||
        r.hr[1] < r.hr[0]
      ) {
        throw new AiCoachError('invalid_json', `Target detak jantung sesi AI ke-${index + 1} tidak valid.`);
      }
      hr = [Math.round(r.hr[0]), Math.round(r.hr[1])];
    }

    if (!Array.isArray(r.steps) || r.steps.some((s) => typeof s !== 'string')) {
      throw new AiCoachError('invalid_json', `Langkah sesi AI ke-${index + 1} harus berupa daftar teks.`);
    }
    const steps = r.steps.map((s) => s.trim()).filter(Boolean);

    const note = typeof r.note === 'string' && r.note.trim() ? r.note.trim() : undefined;
    const zone = kind === 'speed' ? 'interval' : input.curriculum === 'maf' ? 'maf' : 'easy';

    return {
      id: `ai-${date}-${index}`,
      weekNo: 1,
      phase: 'build',
      kind,
      name,
      steps,
      date,
      baseDate: date,
      distanceKm,
      durationMin,
      zone,
      hr,
      ...(note ? { note } : {}),
    };
  });

  return { summary, sessions };
}

export function parseDailyAiWorkoutPayload(
  raw: string,
  input: {
    dateIso: IsoDate;
    sleepScore: number | null;
    profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'targetDistance' | 'targetRaceDate' | 'targetTimeSec'> & {
      hrMethod?: UserProfile['hrMethod'];
    };
    workouts: Workout[];
    now?: number;
  },
  fallbackBuilder: () => DailyAiWorkoutResult,
): DailyAiWorkoutResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonCodeFence(raw));
  } catch {
    throw new AiCoachError('invalid_json', 'Respons jadwal harian AI bukan JSON yang valid.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new AiCoachError('invalid_json', 'Struktur respons jadwal harian AI tidak valid.');
  }
  const obj = parsed as Record<string, unknown>;
  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  const sessionObj = obj.session;
  if (!summary || typeof sessionObj !== 'object' || sessionObj === null || Array.isArray(sessionObj)) {
    throw new AiCoachError('invalid_json', 'Data sesi harian AI tidak lengkap.');
  }

  const parsedPlan = parseAiTrainingPlanResponse(
    JSON.stringify({
      summary,
      sessions: [{ ...(sessionObj as Record<string, unknown>), date: input.dateIso }],
    }),
    { profile: input.profile },
  );

  const session: PlanSession = {
    ...parsedPlan.sessions[0],
    id: `ai-${input.dateIso}-daily`,
  };

  // Guardrail keras: Sleep Score < SLEEP_LOW_THRESHOLD tidak boleh menghasilkan sesi intensitas tinggi
  if (
    input.sleepScore != null &&
    Number.isFinite(input.sleepScore) &&
    input.sleepScore < SLEEP_LOW_THRESHOLD &&
    session.kind === 'speed'
  ) {
    return fallbackBuilder();
  }

  return {
    summary: parsedPlan.summary,
    session,
    source: 'gemini',
  };
}

export function parseProgramEvaluationResponse(
  raw: string,
  deterministicComplianceScore?: number | null,
): ProgramEvaluationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonCodeFence(raw));
  } catch {
    throw new AiCoachError(
      'invalid_json',
      'Respons evaluasi program AI bukan JSON yang valid. Silakan coba ulang.',
    );
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new AiCoachError('invalid_json', 'Struktur respons evaluasi program AI tidak valid.');
  }

  const obj = parsed as Record<string, unknown>;
  let complianceScore: number;
  if (deterministicComplianceScore != null && Number.isFinite(deterministicComplianceScore)) {
    complianceScore = Math.max(0, Math.min(100, Math.round(deterministicComplianceScore)));
  } else {
    if (typeof obj.complianceScore !== 'number' || !Number.isFinite(obj.complianceScore)) {
      throw new AiCoachError('invalid_json', 'Skor kepatuhan evaluasi program AI tidak valid.');
    }
    complianceScore = Math.max(0, Math.min(100, Math.round(obj.complianceScore)));
  }

  const summary = typeof obj.summary === 'string' ? cleanPointText(obj.summary) : '';
  if (!summary) {
    throw new AiCoachError('invalid_json', 'Ringkasan evaluasi program AI tidak boleh kosong.');
  }

  if (!Array.isArray(obj.analysisPoints)) {
    throw new AiCoachError('invalid_json', 'Poin analisis program AI tidak valid.');
  }
  const analysisPoints = obj.analysisPoints
    .filter((p): p is string => typeof p === 'string')
    .map(cleanPointText)
    .filter(Boolean)
    .slice(0, 3);
  if (analysisPoints.length === 0) {
    throw new AiCoachError('invalid_json', 'Daftar poin analisis program AI tidak boleh kosong.');
  }

  const nextAdjustments = Array.isArray(obj.nextAdjustments)
    ? obj.nextAdjustments
        .filter((p): p is string => typeof p === 'string')
        .map(cleanPointText)
        .filter(Boolean)
        .slice(0, 4)
    : [];
  if (nextAdjustments.length === 0) {
    throw new AiCoachError('invalid_json', 'Rekomendasi penyesuaian jadwal AI tidak boleh kosong.');
  }

  return {
    complianceScore,
    summary,
    analysisPoints,
    nextAdjustments,
  };
}
