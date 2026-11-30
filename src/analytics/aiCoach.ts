import type { RaceDistance, UserProfile, Workout, WorkoutType } from './types.ts';
import type { Acwr, EfTrend } from './workload.ts';
import { addDays, dayNum, fromDayNum, isoFromLocal, isoFromRaceTs, isValidIso, weekdayOf, WEEKDAY_SHORT } from '../plans/schedule.ts';
import type { CurriculumId, IsoDate, PlanSession } from '../plans/schedule.ts';
import type { SessionKind } from '../plans/nike5k.ts';
import { calcHrZonePresetRange, resolveMaxHr, zoneRestingHr, type HrZoneNumber, type Zone } from '../plans/hrZones.ts';
import { WORKOUT_PRESETS } from '../plans/workoutTypes.ts';
import { fmtPace } from '../plans/pace.ts';

const CURRICULUM_LABEL: Record<CurriculumId, string> = {
  progressive5k: 'Progresif 5K (Lari-Jalan + HR-First)',
  nike5k: 'Nike 5K (Kontinu Berbasis Pace)',
  maf: 'MAF (Maffetone): Fondasi Aerobik',
  custom: 'Program Latihan Kustom',
};

export const GEMINI_API_KEY_STORAGE_KEY = 'pacelab_gemini_api_key';
export const GEMINI_MODEL_STORAGE_KEY = 'pacelab_gemini_model';
export const AI_COACH_CACHE_STORAGE_KEY = 'pacelab_ai_coach_cache';
export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
export const GEMINI_MODEL_PRIORITY: readonly string[] = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
];
export const DEFAULT_GEMINI_MODEL = GEMINI_MODEL_PRIORITY[0];
export const FALLBACK_GEMINI_MODEL = GEMINI_MODEL_PRIORITY[1];
export const GEMINI_ENDPOINT = `${GEMINI_API_BASE}/${DEFAULT_GEMINI_MODEL}:generateContent`;
export const REQUEST_TIMEOUT_MS = 30_000;
/** Batas total seluruh percobaan model + daftar model, agar fallback tidak berjalan berpuluh detik. */
export const TOTAL_BUDGET_MS = 75_000;
const secText = (ms: number) => (ms >= 1000 ? `${Math.round(ms / 1000)} detik` : `${ms} ms`);
const timeoutMessage = (ms: number) =>
  `Permintaan ke Gemini melewati batas waktu ${secText(ms)}. Silakan coba lagi.`;
const ALL_429_MESSAGE =
  'Kuota gratis harian semua model Gemini untuk API key ini sedang habis. Coba lagi dalam beberapa jam atau ganti API key dari project Google Cloud lain di tab Profil.';

const WORKOUT_TYPE_ID: Record<WorkoutType, string> = {
  easy: 'Easy Run',
  tempo: 'Tempo Run',
  interval: 'Interval',
  long_run: 'Long Run',
  race: 'Lomba',
};

const ACWR_STATUS_ID: Record<Acwr['status'], string> = {
  unknown: 'Data belum cukup',
  undertraining: 'Beban rendah (<0,8)',
  sweet_spot: 'Optimal (0,8–1,3)',
  high_fatigue: 'Kelelahan tinggi (>1,3)',
};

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

export function loadGeminiApiKey(): string {
  try {
    return (localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function saveGeminiApiKey(apiKey: string): void {
  const trimmed = apiKey.trim();
  try {
    if (!trimmed) localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
    else localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, trimmed);
  } catch {
    throw new Error('Gagal menyimpan API Key ke penyimpanan lokal browser.');
  }
}

export function clearGeminiApiKey(): void {
  try {
    localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
  } catch {
    /* penyimpanan tidak tersedia: abaikan */
  }
}

function normalizeModelName(model: string): string {
  return model.replace(/^models\//, '').trim();
}

export function loadGeminiModel(): string {
  try {
    const saved = normalizeModelName(localStorage.getItem(GEMINI_MODEL_STORAGE_KEY) ?? '');
    return saved || DEFAULT_GEMINI_MODEL;
  } catch {
    return DEFAULT_GEMINI_MODEL;
  }
}

export function saveGeminiModel(model: string): void {
  const clean = normalizeModelName(model);
  try {
    if (!clean) localStorage.removeItem(GEMINI_MODEL_STORAGE_KEY);
    else localStorage.setItem(GEMINI_MODEL_STORAGE_KEY, clean);
  } catch {
    /* penyimpanan tidak tersedia: abaikan */
  }
}

function fmtShortDateId(ts: number): string {
  return new Date(ts).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function fmtDurationMinSec(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface AiCoachContext {
  profile: Pick<UserProfile, 'age' | 'targetDistance' | 'targetRaceDate'>;
  curriculum?: CurriculumId;
  programTitle?: string;
  acwr: Acwr;
  efTrend: EfTrend;
  latestMafPaceSec: number | null;
  workouts: Workout[];
  now?: number;
}

export interface AiCoachSummaryData {
  age: number;
  curriculumLabel: string;
  targetDistance: RaceDistance;
  targetRaceDateText: string;
  acwrText: string;
  efTrendText: string;
  latestMafPaceText: string;
  recentSessionsText: string[];
}

export function buildAiCoachSummary(ctx: AiCoachContext): AiCoachSummaryData {
  const curriculumLabel =
    ctx.programTitle?.trim() || (ctx.curriculum ? CURRICULUM_LABEL[ctx.curriculum] : undefined) || 'Program Latihan Saya';
  const targetRaceDateText =
    ctx.profile.targetRaceDate > 0 ? fmtShortDateId(ctx.profile.targetRaceDate) : 'Belum diatur';

  const acwrText =
    ctx.acwr.ratio != null
      ? `${ctx.acwr.ratio.toFixed(2)} (${ACWR_STATUS_ID[ctx.acwr.status]})`
      : ACWR_STATUS_ID[ctx.acwr.status];

  let efTrendText = 'Belum cukup data (butuh sesi aerobik di 2 periode 14 hari)';
  if (ctx.efTrend.recent != null && ctx.efTrend.changePct != null) {
    const sign = ctx.efTrend.changePct > 0 ? '+' : '';
    const direction = ctx.efTrend.improving
      ? 'meningkat'
      : ctx.efTrend.changePct < -2
        ? 'menurun'
        : 'stabil';
    efTrendText = `EF 14 hari terakhir ${ctx.efTrend.recent.toFixed(2)} (${sign}${ctx.efTrend.changePct.toFixed(1)}% vs 14 hari sebelumnya, ${direction})`;
  } else if (ctx.efTrend.recent != null) {
    efTrendText = `EF 14 hari terakhir ${ctx.efTrend.recent.toFixed(2)} (belum ada pembanding sebelumnya)`;
  }

  const latestMafPaceText =
    ctx.latestMafPaceSec != null && Number.isFinite(ctx.latestMafPaceSec) && ctx.latestMafPaceSec > 0
      ? `${fmtPace(ctx.latestMafPaceSec)} /km`
      : 'Belum ada catatan di zona MAF';

  const cutoff = ctx.now;
  const recent = [...ctx.workouts]
    .filter((w) => (cutoff == null ? true : w.date <= cutoff))
    .sort((a, b) => b.date - a.date)
    .slice(0, 7);

  const recentSessionsText = recent.map((w) => {
    const pace =
      w.avgPaceSecPerKm > 0
        ? fmtPace(w.avgPaceSecPerKm)
        : w.distanceKm > 0
          ? fmtPace(w.durationSec / w.distanceKm)
          : '-';
    const parts = [
      fmtShortDateId(w.date),
      WORKOUT_TYPE_ID[w.workoutType] ?? w.workoutType,
      `${w.distanceKm.toFixed(1)} km`,
      fmtDurationMinSec(w.durationSec),
      `pace ${pace}/km`,
    ];
    if (w.avgHr != null) parts.push(`HR ${Math.round(w.avgHr)} bpm`);
    if (w.rpe != null) parts.push(`RPE ${w.rpe}/10`);
    return parts.join(' · ');
  });

  return {
    age: ctx.profile.age,
    curriculumLabel,
    targetDistance: ctx.profile.targetDistance,
    targetRaceDateText,
    acwrText,
    efTrendText,
    latestMafPaceText,
    recentSessionsText,
  };
}

export function buildAiCoachPrompt(ctx: AiCoachContext): string {
  const s = buildAiCoachSummary(ctx);
  const sessionsBlock =
    s.recentSessionsText.length > 0
      ? s.recentSessionsText.map((line, i) => `${i + 1}. ${line}`).join('\n')
      : 'Belum ada sesi latihan tercatat.';

  return [
    'Anda adalah pelatih lari pribadi berbasis sains olahraga. Berikan evaluasi latihan personal dan rekomendasi sesi berikutnya dalam Bahasa Indonesia.',
    'Aturan jawaban: tulis tepat 3–4 poin ringkas (pakai awalan "- "), langsung ke inti, praktis, dan tanpa basa-basi pembuka/penutup.',
    '',
    'Ringkasan Pelari:',
    `- Usia: ${s.age} tahun`,
    `- Kurikulum aktif: ${s.curriculumLabel}`,
    `- Target lomba: ${s.targetDistance} (Tanggal: ${s.targetRaceDateText})`,
    `- Nilai ACWR: ${s.acwrText}`,
    `- Tren Efficiency Factor (EF): ${s.efTrendText}`,
    `- Pace MAF terbaru: ${s.latestMafPaceText}`,
    '- Maksimal 7 sesi terakhir:',
    sessionsBlock,
  ].join('\n');
}

export interface RequestAiCoachOptions {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  isOnline?: boolean;
  retryDelayMs?: number;
  timeoutMs?: number;
  /** Batas total semua percobaan model (default TOTAL_BUDGET_MS). */
  totalBudgetMs?: number;
  forceRefresh?: boolean;
}

interface GeminiApiErrorBody {
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
    finishReason?: string;
  }>;
  promptFeedback?: {
    blockReason?: string;
  };
}

interface GeminiModelInfo {
  name?: string;
  supportedGenerationMethods?: string[];
}

interface GeminiModelsListResponse {
  models?: GeminiModelInfo[];
}

function modelEndpoint(model: string): string {
  return `${GEMINI_API_BASE}/${normalizeModelName(model)}:generateContent`;
}

function isFallbackStatus(status: number): boolean {
  return status === 400 || status === 404 || status === 429 || status === 503;
}

function isMediaOnlyModel(lowerName: string): boolean {
  return (
    lowerName.includes('tts') ||
    lowerName.includes('image') ||
    lowerName.includes('audio') ||
    lowerName.includes('live') ||
    lowerName.includes('transcribe')
  );
}

function modelVersionScore(name: string): number {
  const m = /gemini-(\d+(?:\.\d+)?)/.exec(name);
  return m ? Number(m[1]) : 0;
}

function discoveredModelScore(rawName: string): number {
  const n = normalizeModelName(rawName).toLowerCase();
  const ver = modelVersionScore(n) * 100;
  const stability = (!n.includes('exp') && !n.includes('thinking') ? 20 : 0) + (!n.includes('preview') ? 5 : 0);
  if (n.includes('flash-lite')) return 300_000 + ver + stability;
  if (n.includes('flash')) return 200_000 + ver + stability;
  if (n.includes('pro')) return 100_000 + ver + stability;
  return 0;
}

async function fetchActiveModels(
  fetchFn: typeof fetch,
  apiKey: string,
  excludeLower: ReadonlySet<string>,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<string[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let listRes: Response;
  try {
    listRes = await fetchFn(GEMINI_API_BASE, {
      method: 'GET',
      headers: {
        'x-goog-api-key': apiKey,
      },
      signal: controller.signal,
    });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }

  if (!listRes.ok) return [];
  const data = (await listRes.json().catch(() => null)) as GeminiModelsListResponse | null;
  const seen = new Set<string>(excludeLower);
  return (data?.models ?? [])
    .map((m) => ({
      clean: normalizeModelName(m.name ?? ''),
      methods: m.supportedGenerationMethods ?? [],
    }))
    .filter((m) => {
      const lower = m.clean.toLowerCase();
      if (!m.clean || seen.has(lower)) return false;
      if (!m.methods.includes('generateContent')) return false;
      if (isMediaOnlyModel(lower)) return false;
      if (!lower.includes('flash') && !lower.includes('pro')) return false;
      seen.add(lower);
      return true;
    })
    .sort((a, b) => {
      const diff = discoveredModelScore(b.clean) - discoveredModelScore(a.clean);
      return diff !== 0 ? diff : b.clean.localeCompare(a.clean);
    })
    .map((m) => m.clean);
}

async function callGenerateContent(
  fetchFn: typeof fetch,
  model: string,
  apiKey: string,
  prompt: string,
  generationConfig?: Record<string, unknown>,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const payload: Record<string, unknown> = {
    contents: [{ parts: [{ text: prompt }] }],
  };
  if (generationConfig) {
    payload.generationConfig = generationConfig;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(modelEndpoint(model), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw new AiCoachError('timeout', timeoutMessage(timeoutMs));
    }
    throw new AiCoachError(
      'network',
      'Gagal terhubung ke server Gemini. Periksa koneksi internet Anda lalu coba lagi.',
    );
  } finally {
    clearTimeout(timer);
  }
}

export interface CachedAiCoachAnalysis {
  hash: string;
  text: string;
  updatedAt: number;
}

function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Konteks minimal untuk kunci cache. profile/curriculum/programTitle/latestMafPaceSec opsional agar pemanggil lama tetap valid. */
export type AiCoachCacheCtx = Pick<AiCoachContext, 'workouts' | 'acwr' | 'now'> &
  Partial<Pick<AiCoachContext, 'profile' | 'curriculum' | 'programTitle' | 'latestMafPaceSec'>>;

export function buildAiCoachCacheHash(ctx: AiCoachCacheCtx): string {
  const cutoff = ctx.now;
  const relevant = cutoff == null ? ctx.workouts : ctx.workouts.filter((w) => w.date <= cutoff);
  const latestDate = relevant.reduce((max, w) => (w.date > max ? w.date : max), 0);
  const acwrVal =
    ctx.acwr.ratio != null && Number.isFinite(ctx.acwr.ratio)
      ? ctx.acwr.ratio.toFixed(2)
      : ctx.acwr.status;
  const sig = relevant
    .map((w) => `${w.date}:${w.workoutType}:${w.rpe ?? ''}:${w.avgHr ?? ''}:${w.distanceKm.toFixed(2)}:${Math.round(w.durationSec)}`)
    .join(',');
  const p = ctx.profile;
  return fnv1aHash(
    [
      relevant.length,
      latestDate,
      acwrVal,
      p?.age,
      p?.targetDistance,
      p?.targetRaceDate,
      ctx.curriculum,
      ctx.programTitle,
      ctx.latestMafPaceSec != null ? Math.round(ctx.latestMafPaceSec) : '',
      sig,
    ].join('|'),
  );
}

export function loadCachedAiCoachAnalysis(ctx: AiCoachCacheCtx): string | null {
  try {
    const raw = localStorage.getItem(AI_COACH_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedAiCoachAnalysis> | null;
    if (
      !parsed ||
      typeof parsed.hash !== 'string' ||
      typeof parsed.text !== 'string' ||
      !parsed.text.trim()
    ) {
      return null;
    }
    return parsed.hash === buildAiCoachCacheHash(ctx) ? parsed.text : null;
  } catch {
    return null;
  }
}

export function saveCachedAiCoachAnalysis(
  ctx: AiCoachCacheCtx,
  text: string,
): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  try {
    const entry: CachedAiCoachAnalysis = {
      hash: buildAiCoachCacheHash(ctx),
      text: trimmed,
      updatedAt: Date.now(),
    };
    localStorage.setItem(AI_COACH_CACHE_STORAGE_KEY, JSON.stringify(entry));
  } catch {
    /* penyimpanan tidak tersedia: abaikan */
  }
}

export function clearCachedAiCoachAnalysis(): void {
  try {
    localStorage.removeItem(AI_COACH_CACHE_STORAGE_KEY);
  } catch {
    /* penyimpanan tidak tersedia: abaikan */
  }
}

async function callGeminiText(
  prompt: string,
  opts: RequestAiCoachOptions = {},
  generationConfig?: Record<string, unknown>,
): Promise<string> {
  const apiKey = (opts.apiKey ?? loadGeminiApiKey()).trim();
  if (!apiKey) {
    throw new AiCoachError(
      'missing_key',
      'API Key Gemini belum diisi. Simpan API Key Anda di tab Profil terlebih dahulu.',
    );
  }

  const online =
    opts.isOnline ?? (typeof navigator !== 'undefined' ? navigator.onLine : true);
  if (!online) {
    throw new AiCoachError(
      'offline',
      'Perangkat sedang offline. Hubungkan ke internet untuk memakai Analisis Mendalam AI.',
    );
  }

  const fetchFn = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;

  let res: Response | null = null;
  let lastTimeoutErr: AiCoachError | null = null;
  const triedLower = new Set<string>();
  const attemptStatuses: number[] = [];
  let stopEarly = false;

  const deadline = Date.now() + (opts.totalBudgetMs ?? TOTAL_BUDGET_MS);

  const tryCandidates = async (models: readonly string[]) => {
    for (const rawModel of models) {
      const remainingBudget = deadline - Date.now();
      if (remainingBudget <= 0) return;
      if (lastTimeoutErr && remainingBudget < timeoutMs) return;
      const model = normalizeModelName(rawModel);
      const lower = model.toLowerCase();
      if (!model || triedLower.has(lower)) continue;
      triedLower.add(lower);

      try {
        const perCallTimeout = Math.min(timeoutMs, remainingBudget);
        const attempt = await callGenerateContent(fetchFn, model, apiKey, prompt, generationConfig, perCallTimeout);
        (res as Response | null)?.body?.cancel().catch(() => undefined);
        res = attempt;
        attemptStatuses.push(attempt.status);
        if (attempt.ok) {
          saveGeminiModel(model);
          stopEarly = true;
          return;
        }
        if (!isFallbackStatus(attempt.status)) {
          stopEarly = true;
          return;
        }
      } catch (err) {
        if (err instanceof AiCoachError && err.code === 'timeout') {
          lastTimeoutErr = err;
          (res as Response | null)?.body?.cancel().catch(() => undefined);
          res = null;
          continue;
        }
        throw err;
      }
    }
  };

  await tryCandidates(GEMINI_MODEL_PRIORITY);
  const afterPriorityBudget = deadline - Date.now();
  if (!stopEarly && afterPriorityBudget > 0 && !(lastTimeoutErr && afterPriorityBudget < timeoutMs)) {
    const activeModels = await fetchActiveModels(fetchFn, apiKey, triedLower, Math.min(timeoutMs, afterPriorityBudget));
    if (activeModels.length > 0) {
      await tryCandidates(activeModels);
    }
  }

  if (!res) {
    throw (
      lastTimeoutErr ??
      new AiCoachError('timeout', timeoutMessage(timeoutMs))
    );
  }

  const finalRes: Response = res;
  if (!finalRes.ok) {
    const rawText = await finalRes.text().catch(() => '');
    if (rawText.includes('PROXY_GENERATION_DISABLED')) {
      throw new AiCoachError(
        'proxy_disabled',
        'Preview AI Studio memblokir panggilan langsung ke Gemini API. Push ke GitHub dan buka aplikasi dari URL GitHub Pages Anda untuk menggunakan AI Coach.',
      );
    }

    let errData: GeminiApiErrorBody | null = null;
    try {
      errData = rawText ? (JSON.parse(rawText) as GeminiApiErrorBody) : null;
    } catch {
      errData = null;
    }
    const apiMessage = errData?.error?.message?.trim() ?? '';
    const statusText = errData?.error?.status ?? '';

    if (finalRes.status === 429 || statusText === 'RESOURCE_EXHAUSTED') {
      const exhaustedBy429 =
        attemptStatuses.some((s) => s === 429) &&
        attemptStatuses.every((s) => s === 429 || s === 404);
      throw new AiCoachError(
        'quota_exceeded',
        exhaustedBy429
          ? ALL_429_MESSAGE
          : apiMessage
            ? `Gemini (429): ${apiMessage}`
            : ALL_429_MESSAGE,
      );
    }

    if (
      finalRes.status === 401 ||
      finalRes.status === 403 ||
      statusText === 'PERMISSION_DENIED' ||
      (finalRes.status === 400 && /api[_ ]?key|key not valid|invalid.*key/i.test(apiMessage))
    ) {
      throw new AiCoachError(
        'invalid_key',
        apiMessage
          ? `Gemini (${finalRes.status}): ${apiMessage}`
          : `API Key Gemini tidak valid atau ditolak (${finalRes.status}). Periksa kembali key Anda di tab Profil.`,
      );
    }

    if (finalRes.status === 400) {
      throw new AiCoachError(
        'bad_request',
        apiMessage ? `Gemini (400): ${apiMessage}` : 'Permintaan ke Gemini tidak valid (400).',
      );
    }

    throw new AiCoachError(
      'api_error',
      apiMessage
        ? `Gemini (${finalRes.status}): ${apiMessage}`
        : rawText.trim()
          ? `Gemini (${finalRes.status}): ${rawText.trim()}`
          : `Layanan Gemini mengalami gangguan (${finalRes.status}). Silakan coba lagi nanti.`,
    );
  }

  const data = (await finalRes.json().catch(() => null)) as GeminiGenerateResponse | null;
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .map((p) => (typeof p.text === 'string' ? p.text : ''))
    .join('\n')
    .trim();

  if (!text) {
    throw new AiCoachError(
      'empty_response',
      'Gemini tidak memberikan respons teks. Silakan coba beberapa saat lagi.',
    );
  }

  return text;
}

export async function requestAiCoachAnalysis(
  ctx: AiCoachContext,
  opts: RequestAiCoachOptions = {},
): Promise<string> {
  const apiKey = (opts.apiKey ?? loadGeminiApiKey()).trim();
  if (!apiKey) {
    throw new AiCoachError(
      'missing_key',
      'API Key Gemini belum diisi. Simpan API Key Anda di tab Profil terlebih dahulu.',
    );
  }

  if (!opts.forceRefresh) {
    const cached = loadCachedAiCoachAnalysis(ctx);
    if (cached) return cached;
  }

  const text = await callGeminiText(buildAiCoachPrompt(ctx), { ...opts, apiKey }, {
    maxOutputTokens: 450,
    temperature: 0.3,
  });
  saveCachedAiCoachAnalysis(ctx, text);
  return text;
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

// ───────────────────────── Sleep Score Readiness & AI Generators ─────────────────────────

export type SleepReadinessStatus = 'prima' | 'cukup' | 'pemulihan';

export interface SleepReadinessInfo {
  score: number;
  status: SleepReadinessStatus;
  label: 'Prima' | 'Cukup' | 'Pemulihan';
  description: string;
}

export function getSleepReadiness(score: number): SleepReadinessInfo {
  const safe = Math.max(1, Math.min(100, Math.round(Number.isFinite(score) ? score : 78)));
  if (safe >= 80) {
    return {
      score: safe,
      status: 'prima',
      label: 'Prima',
      description: 'Siap latihan intensitas tinggi (VO2 Max / Norwegian 4×4) atau Long Run.',
    };
  }
  if (safe >= 60) {
    return {
      score: safe,
      status: 'cukup',
      label: 'Cukup',
      description: 'Volume dan intensitas sedang; dominan Zona 2–3 Karvonen.',
    };
  }
  return {
    score: safe,
    status: 'pemulihan',
    label: 'Pemulihan',
    description: 'Turunkan beban ke Easy Recovery Z1–Z2 (25–30 mnt) atau istirahat aktif.',
  };
}

function getKarvonenZoneMap(
  profile: Pick<UserProfile, 'maxHr' | 'restingHr' | 'hrMethod'>,
  workouts: Workout[],
): Record<HrZoneNumber, [number, number]> {
  const maxHr = resolveMaxHr(profile, workouts) ?? 195;
  const restingHr = zoneRestingHr({
    restingHr: profile.restingHr,
    hrMethod: profile.hrMethod ?? 'hrr',
  });
  const zone = (z: HrZoneNumber): [number, number] => {
    const res = calcHrZonePresetRange(z, maxHr, restingHr);
    return res ? [res.min, res.max] : [130, 150];
  };
  return {
    1: zone(1),
    2: zone(2),
    3: zone(3),
    4: zone(4),
    5: zone(5),
  };
}

function hasRecentHardSession48h(workouts: Workout[], refDateIso: IsoDate, now: number): boolean {
  const refDay = dayNum(refDateIso);
  return workouts.some((w) => {
    if (w.date > now) return false;
    const wIso = isoFromLocal(w.date);
    const diffDays = refDay - dayNum(wIso);
    if (diffDays < 0 || diffDays > 2) return false;
    return (
      w.workoutType === 'interval' ||
      w.workoutType === 'tempo' ||
      w.workoutType === 'race' ||
      (w.rpe != null && w.rpe >= 7)
    );
  });
}

function formatZonesText(zones: Record<HrZoneNumber, [number, number]>): string {
  return ([1, 2, 3, 4, 5] as const)
    .map((z) => `Z${z}: ${zones[z][0]}–${zones[z][1]} bpm`)
    .join(', ');
}

export type AiWeekCondition = 'normal' | 'night_shift' | 'hot_humid';

export const AI_WEEK_CONDITION_LABEL: Record<AiWeekCondition, string> = {
  normal: 'Normal',
  night_shift: 'Habis Shift Malam',
  hot_humid: 'Cuaca Panas/Lembap',
};

const AI_WEEK_CONDITION_RULE: Record<AiWeekCondition, string> = {
  normal: 'Normal: Kondisi fisik standar; jaga keseimbangan Easy/Long/Speed sesuai ACWR.',
  night_shift:
    'Habis Shift Malam (kurang tidur/pemulihan parsial): Kurangi volume atau hindari interval berat di awal minggu; prioritaskan lari santai Zona 1–2 atau pemulihan.',
  hot_humid:
    'Cuaca Panas/Lembap: Terapkan aturan HR-First secara ketat, turunkan target pace atau perpanjang waktu pemulihan antar ulangan, dan tekankan hidrasi.',
};

export interface AiTrainingPlanInput {
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'targetDistance' | 'targetRaceDate' | 'targetTimeSec'> & {
    hrMethod?: UserProfile['hrMethod'];
  };
  curriculum?: CurriculumId;
  programTitle?: string;
  trainingDays: number[];
  condition?: AiWeekCondition;
  sleepScore?: number;
  weekStartIso?: IsoDate;
  weekEndIso?: IsoDate;
  acwr: Acwr;
  efTrend: EfTrend;
  latestDriftPct: number | null;
  weeklyVolumeKm: number;
  latestAvgPaceSec: number | null;
  workouts: Workout[];
  todayIso?: IsoDate;
  now?: number;
}

export interface AiTrainingPlanResult {
  summary: string;
  sessions: PlanSession[];
  source?: 'gemini' | 'fallback';
}

const VALID_PLAN_KINDS: readonly Exclude<SessionKind, 'race'>[] = ['recovery', 'long', 'speed'];

export function buildAiTrainingPlanPrompt(input: AiTrainingPlanInput): string {
  const now = input.now ?? Date.now();
  const todayIso = input.todayIso ?? isoFromLocal(now);
  const raceIso = input.profile.targetRaceDate > 0 ? isoFromRaceTs(input.profile.targetRaceDate) : null;
  const curriculumLabel =
    input.programTitle?.trim() || (input.curriculum ? CURRICULUM_LABEL[input.curriculum] : undefined) || 'Program Latihan Kustom';
  const daysText = input.trainingDays.length > 0
    ? input.trainingDays.map((d) => WEEKDAY_SHORT[d] ?? String(d)).join(', ')
    : 'Sel, Kam, Min';

  const acwrText =
    input.acwr.ratio != null
      ? `${input.acwr.ratio.toFixed(2)} (${ACWR_STATUS_ID[input.acwr.status]})`
      : ACWR_STATUS_ID[input.acwr.status];

  let efText = 'Belum cukup data';
  if (input.efTrend.recent != null && input.efTrend.changePct != null) {
    const sign = input.efTrend.changePct > 0 ? '+' : '';
    efText = `${input.efTrend.recent.toFixed(2)} (${sign}${input.efTrend.changePct.toFixed(1)}% vs 14 hari sebelumnya)`;
  } else if (input.efTrend.recent != null) {
    efText = `${input.efTrend.recent.toFixed(2)} (belum ada pembanding)`;
  }

  const driftText =
    input.latestDriftPct != null && Number.isFinite(input.latestDriftPct)
      ? `${input.latestDriftPct.toFixed(1)}%`
      : 'Belum ada data';

  const latestPaceText =
    input.latestAvgPaceSec != null && Number.isFinite(input.latestAvgPaceSec) && input.latestAvgPaceSec > 0
      ? `${fmtPace(input.latestAvgPaceSec)} /km`
      : 'Belum ada data';

  const recentWorkouts = [...input.workouts]
    .filter((w) => w.date <= now)
    .sort((a, b) => b.date - a.date)
    .slice(0, 10);

  const historyBlock =
    recentWorkouts.length > 0
      ? recentWorkouts
          .map((w, i) => {
            const pace =
              w.avgPaceSecPerKm > 0
                ? fmtPace(w.avgPaceSecPerKm)
                : w.distanceKm > 0
                  ? fmtPace(w.durationSec / w.distanceKm)
                  : '-';
            const parts = [
              isoFromLocal(w.date),
              WORKOUT_TYPE_ID[w.workoutType] ?? w.workoutType,
              `${w.distanceKm.toFixed(1)} km`,
              fmtDurationMinSec(w.durationSec),
              `pace ${pace}/km`,
            ];
            if (w.avgHr != null) parts.push(`HR ${Math.round(w.avgHr)} bpm`);
            if (w.rpe != null) parts.push(`RPE ${w.rpe}/10`);
            return `${i + 1}. ${parts.join(' · ')}`;
          })
          .join('\n')
      : 'Belum ada riwayat latihan tercatat.';

  const zones = getKarvonenZoneMap(input.profile, input.workouts);
  const sleep = getSleepReadiness(input.sleepScore ?? 78);
  const recentHard = hasRecentHardSession48h(input.workouts, todayIso, now);
  const conditionRule = input.condition ? AI_WEEK_CONDITION_RULE[input.condition] : null;
  const hasWeekWindow = Boolean(input.weekStartIso && input.weekEndIso);
  const horizonLine = hasWeekWindow
    ? `Anda adalah pelatih lari pribadi berbasis sains olahraga. Susun jadwal latihan terstruktur (target 3 sesi terdistribusi merata) untuk minggu aktif ${input.weekStartIso} s.d. ${input.weekEndIso} (atau hingga sebelum hari lomba bila lebih dekat) dalam Bahasa Indonesia.`
    : 'Anda adalah pelatih lari pribadi berbasis sains olahraga. Susun program latihan terstruktur untuk 2–4 minggu ke depan (atau hingga sebelum hari lomba bila lebih dekat) dalam Bahasa Indonesia.';

  return [
    horizonLine,
    'Kembalikan HANYA JSON valid tanpa teks tambahan di luar JSON, sesuai skema persis berikut:',
    '{ "summary": string, "sessions": [{ "date": "YYYY-MM-DD", "kind": "recovery" | "long" | "speed", "name": string, "distanceKm": number | null, "durationMin": number | null, "hr": [number, number] | null, "steps": string[], "note": string }] }',
    '',
    'Aturan penyusunan:',
    `- Tanggal hari ini: ${todayIso}. Tanggal sesi harus >= ${todayIso}${hasWeekWindow ? ` dan berada dalam minggu ${input.weekStartIso} s.d. ${input.weekEndIso}` : ''}${raceIso ? ` dan WAJIB lebih awal dari tanggal lomba (${raceIso}) — jangan buat sesi pada atau setelah ${raceIso}` : ''}.`,
    `- Utamakan hari latihan rutin pelari: ${daysText} (prioritas pola lari 3×/minggu dengan jeda pemulihan).`,
    `- Sleep Score terkini: ${sleep.score}/100 (Status: ${sleep.label} — ${sleep.description}).`,
    '- Aturan Sleep Score & Zona Karvonen (% HRR):',
    '  * Jika Sleep Score < 60 (Pemulihan): turunkan sesi hari dekat menjadi Easy Recovery Z1–Z2 (25–30 menit) atau Rest Day.',
    '  * Jika Sleep Score 60–79 (Cukup): pangkas volume ±15%, dominan Zona 2–3 Karvonen (Easy / Tempo ringan).',
    '  * Jika Sleep Score 80–100 (Prima) dan tidak ada sesi berat dalam 48 jam terakhir: boleh menjadwalkan interval VO2 Max (Zona 4–5 Karvonen) dan Long Run Zona 2.',
    ...(conditionRule ? [`- Catatan kondisi tambahan: ${conditionRule}`] : []),
    `- Sesi berat dalam 48 jam terakhir: ${recentHard ? 'Ya (hindari interval berat beruntun)' : 'Tidak'}.`,
    `- Zona HR Karvonen (% HRR) pelari: ${formatZonesText(zones)}.`,
    '- Gunakan kind "recovery" untuk lari santai/pemulihan, "long" untuk lari terjauh mingguan, dan "speed" untuk interval/tempo/tes.',
    '- Untuk recovery/long sertakan durationMin dan distanceKm yang realistis; untuk speed sertakan durationMin, steps detail (pemanasan, ulangan, pendinginan), dan note.',
    '',
    'Profil Pelari:',
    `- Usia: ${input.profile.age} tahun`,
    `- HR istirahat: ${input.profile.restingHr} bpm`,
    `- HR maksimal: ${input.profile.maxHr} bpm`,
    `- Target jarak lomba: ${input.profile.targetDistance}`,
    `- Tanggal target lomba: ${raceIso ?? 'Belum diatur'}`,
    `- Target waktu lomba: ${fmtDurationMinSec(input.profile.targetTimeSec)}`,
    '',
    'Metrik Terkini:',
    `- Program aktif: ${curriculumLabel}`,
    ...(input.condition ? [`- Kondisi pelari: ${AI_WEEK_CONDITION_LABEL[input.condition]}`] : []),
    `- Sleep Score: ${sleep.score}/100 (${sleep.label})`,
    `- Hari latihan rutin: ${daysText}`,
    `- ACWR: ${acwrText}`,
    `- Tren EF: ${efText}`,
    `- Cardiac drift terakhir: ${driftText}`,
    `- Volume mingguan rata-rata (28 hari): ${input.weeklyVolumeKm.toFixed(1)} km/minggu`,
    `- Pace rata-rata terbaru: ${latestPaceText}`,
    '',
    'Maksimal 10 riwayat sesi terakhir:',
    historyBlock,
  ].join('\n');
}

function stripJsonCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

export function parseAiTrainingPlanResponse(raw: string, input: AiTrainingPlanInput): AiTrainingPlanResult {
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

  const raceIso = input.profile.targetRaceDate > 0 ? isoFromRaceTs(input.profile.targetRaceDate) : null;
  const raceDayNum = raceIso ? dayNum(raceIso) : null;

  const sessions: PlanSession[] = obj.sessions.map((item, index) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new AiCoachError('invalid_json', `Sesi AI ke-${index + 1} tidak berbentuk objek yang valid.`);
    }
    const r = item as Record<string, unknown>;

    const date = r.date;
    if (!isValidIso(date)) {
      throw new AiCoachError('invalid_json', `Tanggal sesi AI ke-${index + 1} tidak valid.`);
    }
    if (raceDayNum != null && dayNum(date) >= raceDayNum) {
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
    const zone: Zone = kind === 'speed' ? 'interval' : input.curriculum === 'maf' ? 'maf' : 'easy';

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

export async function generateAiTrainingPlan(
  input: AiTrainingPlanInput,
  opts: RequestAiCoachOptions = {},
): Promise<AiTrainingPlanResult> {
  const prompt = buildAiTrainingPlanPrompt(input);
  const raw = await callGeminiText(prompt, opts, {
    responseMimeType: 'application/json',
    temperature: 0.4,
  });
  return parseAiTrainingPlanResponse(raw, input);
}

// ───────────────────── Daily & Weekly Sleep-Adapted AI Schedules ─────────────────────

export interface DailyAiWorkoutInput {
  dateIso: IsoDate;
  sleepScore: number;
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'targetDistance' | 'targetRaceDate' | 'targetTimeSec'> & {
    hrMethod?: UserProfile['hrMethod'];
  };
  acwr: Acwr;
  efTrend: EfTrend;
  latestDriftPct: number | null;
  weeklyVolumeKm: number;
  latestAvgPaceSec: number | null;
  workouts: Workout[];
  now?: number;
}

export interface DailyAiWorkoutResult {
  summary: string;
  session: PlanSession;
  source: 'gemini' | 'fallback';
}

function shouldFallbackFromError(err: unknown): boolean {
  return (
    err instanceof AiCoachError &&
    (err.code === 'missing_key' ||
      err.code === 'offline' ||
      err.code === 'network' ||
      err.code === 'timeout' ||
      err.code === 'proxy_disabled')
  );
}

export function buildRuleBasedDailyWorkout(input: DailyAiWorkoutInput): DailyAiWorkoutResult {
  const now = input.now ?? Date.now();
  const readiness = getSleepReadiness(input.sleepScore);
  const zones = getKarvonenZoneMap(input.profile, input.workouts);
  const recentHard = hasRecentHardSession48h(input.workouts, input.dateIso, now);
  const paceEst = input.latestAvgPaceSec && input.latestAvgPaceSec > 0 ? input.latestAvgPaceSec : 390;
  const weekday = weekdayOf(input.dateIso);
  const isWeekend = weekday === 0 || weekday === 6;

  // 1. Pemulihan wajib bila Sleep Score < 60 atau ACWR kelelahan tinggi
  if (readiness.status === 'pemulihan' || input.acwr.status === 'high_fatigue') {
    const hr: [number, number] = [zones[1][0], zones[2][1]];
    const durationMin = 28;
    const distanceKm = Math.round(((durationMin * 60) / (paceEst * 1.12)) * 10) / 10;
    return {
      source: 'fallback',
      summary: `Sleep Score ${readiness.score}/100 (Pemulihan): beban diturunkan ke Easy Recovery Z1–Z2 ${durationMin} menit (atau Rest Day bila tubuh terasa berat).`,
      session: {
        id: `ai-${input.dateIso}-daily`,
        weekNo: 1,
        phase: 'build',
        kind: 'recovery',
        name: 'Easy Recovery (Pemulihan)',
        steps: [
          `Lari sangat santai ${durationMin} menit di Zona 1–2 (${hr[0]}–${hr[1]} bpm).`,
          'Jika napas berat atau kaki pegal, ubah menjadi jalan santai atau Rest Day.',
        ],
        structuredSteps: [
          {
            id: `daily-rec-${input.dateIso}`,
            type: 'step',
            kind: 'run',
            durationType: 'time',
            durationValue: durationMin * 60,
            targetType: 'custom_hr',
            hrRange: hr,
          },
        ],
        date: input.dateIso,
        baseDate: input.dateIso,
        distanceKm,
        durationMin,
        zone: 'easy',
        hr,
        note: 'Prioritaskan tidur malam lebih awal dan hidrasi setelah sesi ringan.',
      },
    };
  }

  // 2. Prima (80-100) & tidak ada sesi berat dalam 48 jam terakhir
  if (readiness.status === 'prima' && !recentHard) {
    if (isWeekend) {
      const hr = zones[2];
      const baseLongKm = Math.max(6, Math.min(16, Math.round((input.weeklyVolumeKm * 0.36 || 8) * 10) / 10));
      const durationMin = Math.max(40, Math.round((baseLongKm * paceEst) / 60));
      return {
        source: 'fallback',
        summary: `Sleep Score ${readiness.score}/100 (Prima): tubuh siap untuk Long Run terukur ${baseLongKm.toFixed(1)} km di Zona 2 Karvonen.`,
        session: {
          id: `ai-${input.dateIso}-daily`,
          weekNo: 1,
          phase: 'build',
          kind: 'long',
          name: 'Long Run Terukur',
          steps: [
            `10 menit pemanasan santai (${zones[1][0]}–${zones[2][0]} bpm).`,
            `Pertahankan ritme stabil di Zona 2 (${hr[0]}–${hr[1]} bpm) hingga ${baseLongKm.toFixed(1)} km.`,
          ],
          structuredSteps: [
            {
              id: `daily-long-${input.dateIso}`,
              type: 'step',
              kind: 'run',
              durationType: 'distance',
              durationValue: Math.round(baseLongKm * 1000),
              targetType: 'hr_zone',
              hrZone: 2,
            },
          ],
          date: input.dateIso,
          baseDate: input.dateIso,
          distanceKm: baseLongKm,
          durationMin,
          zone: 'easy',
          hr,
          note: 'Jaga konsistensi detak jantung agar tidak melonjak ke Zona 3 di akhir jarak.',
        },
      };
    }

    const workHr: [number, number] = [zones[4][0], zones[5][1]];
    const blocks = structuredClone(WORKOUT_PRESETS.norwegian4x4.blocks);
    // Suntikkan rentang HR Karvonen spesifik pengguna pada blok interval
    const rep = blocks[1];
    if (rep && rep.type === 'repeat' && rep.steps[0]) {
      rep.steps[0].hrRange = workHr;
    }
    return {
      source: 'fallback',
      summary: `Sleep Score ${readiness.score}/100 (Prima) tanpa kelelahan 48 jam terakhir: sesi VO2 Max Norwegian 4×4 di Zona 4–5 (${workHr[0]}–${workHr[1]} bpm).`,
      session: {
        id: `ai-${input.dateIso}-daily`,
        weekNo: 1,
        phase: 'build',
        kind: 'speed',
        name: 'Norwegian 4×4 (VO2 Max)',
        steps: [
          `Warm Up 10 menit di Zona 2 (${zones[2][0]}–${zones[2][1]} bpm).`,
          `4× [4 menit lari Zona 4–5 (${workHr[0]}–${workHr[1]} bpm) + 3 menit recovery Zona 2].`,
          'Cool Down 5 menit santai di Zona 1.',
        ],
        structuredSteps: blocks,
        date: input.dateIso,
        baseDate: input.dateIso,
        distanceKm: 7.2,
        durationMin: 43,
        zone: 'interval',
        hr: workHr,
        note: 'Fokus menjaga HR berada di Z4–Z5 pada 2 menit terakhir tiap interval.',
      },
    };
  }

  // 3. Cukup (60-79) atau Prima tapi baru saja latihan berat < 48 jam
  if (readiness.status === 'cukup' && !recentHard) {
    const hr = zones[3];
    const durationMin = 32;
    const distanceKm = Math.round(((durationMin * 60) / (paceEst * 0.96)) * 10) / 10;
    return {
      source: 'fallback',
      summary: `Sleep Score ${readiness.score}/100 (Cukup): volume dipangkas ±15% dengan sesi Tempo/Fartlek terkontrol di Zona 3 (${hr[0]}–${hr[1]} bpm).`,
      session: {
        id: `ai-${input.dateIso}-daily`,
        weekNo: 1,
        phase: 'build',
        kind: 'speed',
        name: 'Tempo Ringan Zona 3',
        steps: [
          `10 menit pemanasan Zona 1–2.`,
          `15 menit lari tempo stabil Zona 3 (${hr[0]}–${hr[1]} bpm).`,
          '7 menit pendinginan Zona 1.',
        ],
        structuredSteps: [
          { id: `d-w-${input.dateIso}`, type: 'step', kind: 'warmup', durationType: 'time', durationValue: 600, targetType: 'hr_zone', hrZone: 2 },
          { id: `d-r-${input.dateIso}`, type: 'step', kind: 'run', durationType: 'time', durationValue: 900, targetType: 'hr_zone', hrZone: 3 },
          { id: `d-c-${input.dateIso}`, type: 'step', kind: 'cooldown', durationType: 'time', durationValue: 420, targetType: 'hr_zone', hrZone: 1 },
        ],
        date: input.dateIso,
        baseDate: input.dateIso,
        distanceKm,
        durationMin,
        zone: 'interval',
        hr,
        note: 'Jangan memaksakan ke Zona 4; jaga ritme tetap terkontrol.',
      },
    };
  }

  // Default aman: Easy Run Zona 2 (mis. habis sesi berat < 48 jam)
  const hr = zones[2];
  const durationMin = 35;
  const distanceKm = Math.round(((durationMin * 60) / paceEst) * 10) / 10;
  return {
    source: 'fallback',
    summary: recentHard
      ? `Sesi berat tercatat dalam 48 jam terakhir: jadwalkan Easy Run Aerobik Zona 2 (${hr[0]}–${hr[1]} bpm) untuk menjaga pemulihan.`
      : `Sleep Score ${readiness.score}/100 (${readiness.label}): Easy Run Aerobik Zona 2 (${hr[0]}–${hr[1]} bpm).`,
    session: {
      id: `ai-${input.dateIso}-daily`,
      weekNo: 1,
      phase: 'build',
      kind: 'recovery',
      name: 'Easy Run Aerobik',
      steps: [
        `Lari santai ${durationMin} menit di Zona 2 (${hr[0]}–${hr[1]} bpm).`,
        'Pastikan napas nyaman dan masih bisa berbicara dalam kalimat pendek.',
      ],
      structuredSteps: [
        {
          id: `daily-ez-${input.dateIso}`,
          type: 'step',
          kind: 'run',
          durationType: 'time',
          durationValue: durationMin * 60,
          targetType: 'hr_zone',
          hrZone: 2,
        },
      ],
      date: input.dateIso,
      baseDate: input.dateIso,
      distanceKm,
      durationMin,
      zone: 'easy',
      hr,
    },
  };
}

export function buildDailyAiWorkoutPrompt(input: DailyAiWorkoutInput): string {
  const now = input.now ?? Date.now();
  const raceIso = input.profile.targetRaceDate > 0 ? isoFromRaceTs(input.profile.targetRaceDate) : null;
  const readiness = getSleepReadiness(input.sleepScore);
  const zones = getKarvonenZoneMap(input.profile, input.workouts);
  const recentHard = hasRecentHardSession48h(input.workouts, input.dateIso, now);
  const acwrText =
    input.acwr.ratio != null
      ? `${input.acwr.ratio.toFixed(2)} (${ACWR_STATUS_ID[input.acwr.status]})`
      : ACWR_STATUS_ID[input.acwr.status];

  const recentWorkouts = [...input.workouts]
    .filter((w) => w.date <= now)
    .sort((a, b) => b.date - a.date)
    .slice(0, 5)
    .map((w, i) => {
      const pace = w.avgPaceSecPerKm > 0 ? fmtPace(w.avgPaceSecPerKm) : '-';
      return `${i + 1}. ${isoFromLocal(w.date)} · ${WORKOUT_TYPE_ID[w.workoutType] ?? w.workoutType} · ${w.distanceKm.toFixed(1)} km · ${fmtDurationMinSec(w.durationSec)} · pace ${pace}/km${w.avgHr ? ` · HR ${Math.round(w.avgHr)}` : ''}`;
    })
    .join('\n') || 'Belum ada riwayat aktivitas.';

  return [
    `Anda adalah pelatih lari pribadi berbasis sains olahraga. Buat tepat 1 sesi latihan lari optimal untuk tanggal ${input.dateIso} dalam Bahasa Indonesia.`,
    'Kembalikan HANYA JSON valid tanpa teks tambahan di luar JSON sesuai skema berikut:',
    '{ "summary": string, "session": { "date": "YYYY-MM-DD", "kind": "recovery" | "long" | "speed", "name": string, "distanceKm": number | null, "durationMin": number | null, "hr": [number, number] | null, "steps": string[], "note": string } }',
    '',
    'Aturan Wajib:',
    `- Tanggal sesi WAJIB persis "${input.dateIso}"${raceIso ? ` (lebih awal dari lomba ${raceIso})` : ''}.`,
    `- Sleep Score hari ini: ${readiness.score}/100 (${readiness.label} — ${readiness.description}).`,
    `- Jika Sleep Score < 60, WAJIB gunakan kind "recovery" dengan durasi 25–30 menit di Zona 1–2 Karvonen (${zones[1][0]}–${zones[2][1]} bpm).`,
    `- Jika Sleep Score 60–79, pangkas volume ±15% dan gunakan dominan Zona 2–3 Karvonen (${zones[2][0]}–${zones[3][1]} bpm).`,
    `- Jika Sleep Score >= 80 dan tidak ada sesi berat dalam 48 jam terakhir (${recentHard ? 'ADA sesi berat 48 jam terakhir' : 'TIDAK ada sesi berat 48 jam terakhir'}), boleh menjadwalkan interval VO2 Max Zona 4–5 (${zones[4][0]}–${zones[5][1]} bpm) atau Long Run Zona 2.`,
    `- Zona HR Karvonen (% HRR): ${formatZonesText(zones)}.`,
    `- ACWR terkini: ${acwrText}.`,
    `- Volume 28 hari rata-rata: ${input.weeklyVolumeKm.toFixed(1)} km/minggu.`,
    '',
    '5 Aktivitas Terakhir:',
    recentWorkouts,
  ].join('\n');
}

export function parseDailyAiWorkoutResponse(raw: string, input: DailyAiWorkoutInput): DailyAiWorkoutResult {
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
    {
      profile: input.profile,
      trainingDays: [weekdayOf(input.dateIso)],
      acwr: input.acwr,
      efTrend: input.efTrend,
      latestDriftPct: input.latestDriftPct,
      weeklyVolumeKm: input.weeklyVolumeKm,
      latestAvgPaceSec: input.latestAvgPaceSec,
      workouts: input.workouts,
      todayIso: input.dateIso,
      now: input.now,
    },
  );

  const session: PlanSession = {
    ...parsedPlan.sessions[0],
    id: `ai-${input.dateIso}-daily`,
  };

  // Guardrail keras: Sleep Score < 60 tidak boleh menghasilkan sesi intensitas tinggi
  if (input.sleepScore < 60 && session.kind === 'speed') {
    return buildRuleBasedDailyWorkout(input);
  }

  return {
    summary: parsedPlan.summary,
    session,
    source: 'gemini',
  };
}

export async function generateDailyAiWorkout(
  input: DailyAiWorkoutInput,
  opts: RequestAiCoachOptions = {},
): Promise<DailyAiWorkoutResult> {
  const apiKey = (opts.apiKey ?? loadGeminiApiKey()).trim();
  const online = opts.isOnline ?? (typeof navigator !== 'undefined' ? navigator.onLine : true);
  if (!apiKey || !online) {
    return buildRuleBasedDailyWorkout(input);
  }

  try {
    const raw = await callGeminiText(
      buildDailyAiWorkoutPrompt(input),
      { ...opts, apiKey, isOnline: online },
      { responseMimeType: 'application/json', temperature: 0.35 },
    );
    return parseDailyAiWorkoutResponse(raw, input);
  } catch (err) {
    if (shouldFallbackFromError(err)) {
      return buildRuleBasedDailyWorkout(input);
    }
    throw err;
  }
}

export function buildRuleBasedWeeklySchedule(input: AiTrainingPlanInput): AiTrainingPlanResult {
  const now = input.now ?? Date.now();
  const todayIso = input.todayIso ?? isoFromLocal(now);
  const weekStart = input.weekStartIso ?? todayIso;
  const weekEnd = input.weekEndIso ?? addDays(weekStart, 6);
  const raceIso = input.profile.targetRaceDate > 0 ? isoFromRaceTs(input.profile.targetRaceDate) : null;
  const raceLimit = raceIso ? dayNum(raceIso) : null;

  const minDay = Math.max(dayNum(weekStart), dayNum(todayIso));
  const maxDay = raceLimit != null ? Math.min(dayNum(weekEnd), raceLimit - 1) : dayNum(weekEnd);

  const candidateDays: IsoDate[] = [];
  for (let d = minDay; d <= maxDay; d++) {
    candidateDays.push(fromDayNum(d));
  }

  const preferredDays = input.trainingDays.length > 0 ? input.trainingDays : [2, 4, 0];
  let chosen = candidateDays.filter((iso) => preferredDays.includes(weekdayOf(iso)));
  if (chosen.length === 0) chosen = candidateDays;

  // Pertahankan pola optimal 3x/minggu bila slot tersedia cukup banyak
  if (chosen.length > 3) {
    chosen = [chosen[0], chosen[Math.floor(chosen.length / 2)], chosen[chosen.length - 1]];
  }

  if (chosen.length === 0) {
    const safeDate = raceLimit != null && dayNum(todayIso) >= raceLimit ? fromDayNum(raceLimit - 1) : todayIso;
    chosen = [safeDate];
  }

  const zones = getKarvonenZoneMap(input.profile, input.workouts);
  const readiness = getSleepReadiness(input.sleepScore ?? 78);
  const paceEst = input.latestAvgPaceSec && input.latestAvgPaceSec > 0 ? input.latestAvgPaceSec : 390;
  const baseVol = Math.max(12, input.weeklyVolumeKm || 16);
  const volFactor = readiness.status === 'pemulihan' ? 0.7 : readiness.status === 'cukup' ? 0.85 : 1;
  const targetWeekKm = Math.round(baseVol * volFactor * 10) / 10;

  const sessions: PlanSession[] = chosen.map((dateIso, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === chosen.length - 1;

    if (readiness.status === 'pemulihan' || input.acwr.status === 'high_fatigue') {
      const hr: [number, number] = [zones[1][0], zones[2][1]];
      const durationMin = isLast && chosen.length >= 2 ? 32 : 26;
      const km = Math.round((targetWeekKm / chosen.length) * 10) / 10;
      return {
        id: `ai-${dateIso}-${idx}`,
        weekNo: 1,
        phase: 'build',
        kind: 'recovery',
        name: isFirst ? 'Easy Recovery (Pemulihan)' : 'Easy Run Zona 1–2',
        steps: [`Lari santai ${durationMin} menit menjaga HR di ${hr[0]}–${hr[1]} bpm.`],
        date: dateIso,
        baseDate: dateIso,
        distanceKm: km,
        durationMin,
        zone: 'easy',
        hr,
      };
    }

    if (chosen.length >= 2 && isLast) {
      const longKm = Math.max(5, Math.round(targetWeekKm * 0.4 * 10) / 10);
      const durationMin = Math.max(35, Math.round((longKm * paceEst) / 60));
      return {
        id: `ai-${dateIso}-${idx}`,
        weekNo: 1,
        phase: 'build',
        kind: 'long',
        name: 'Long Run Aerobik',
        steps: [`Pertahankan ritme nyaman di Zona 2 (${zones[2][0]}–${zones[2][1]} bpm) sepanjang ${longKm.toFixed(1)} km.`],
        date: dateIso,
        baseDate: dateIso,
        distanceKm: longKm,
        durationMin,
        zone: 'easy',
        hr: zones[2],
      };
    }

    if (chosen.length >= 3 && idx === 1) {
      if (readiness.status === 'prima') {
        const workHr: [number, number] = [zones[4][0], zones[5][1]];
        const blocks = structuredClone(WORKOUT_PRESETS.norwegian4x4.blocks);
        const rep = blocks[1];
        if (rep && rep.type === 'repeat' && rep.steps[0]) rep.steps[0].hrRange = workHr;
        return {
          id: `ai-${dateIso}-${idx}`,
          weekNo: 1,
          phase: 'build',
          kind: 'speed',
          name: 'Norwegian 4×4 (VO2 Max)',
          steps: [
            `Warm Up 10 mnt Z2, 4×4 mnt Z4–Z5 (${workHr[0]}–${workHr[1]} bpm) jeda 3 mnt Z2, Cool Down 5 mnt.`,
          ],
          structuredSteps: blocks,
          date: dateIso,
          baseDate: dateIso,
          distanceKm: 7.0,
          durationMin: 43,
          zone: 'interval',
          hr: workHr,
        };
      }
      const hr = zones[3];
      return {
        id: `ai-${dateIso}-${idx}`,
        weekNo: 1,
        phase: 'build',
        kind: 'speed',
        name: 'Tempo Terkontrol Zona 3',
        steps: [`10 mnt pemanasan Z2, 15 mnt tempo stabil Z3 (${hr[0]}–${hr[1]} bpm), 7 mnt pendinginan.`],
        date: dateIso,
        baseDate: dateIso,
        distanceKm: 5.2,
        durationMin: 32,
        zone: 'interval',
        hr,
      };
    }

    const easyKm = Math.max(3.5, Math.round((targetWeekKm * 0.28) * 10) / 10);
    const durationMin = Math.max(25, Math.round((easyKm * paceEst) / 60));
    return {
      id: `ai-${dateIso}-${idx}`,
      weekNo: 1,
      phase: 'build',
      kind: 'recovery',
      name: 'Easy Run Aerobik',
      steps: [`Lari santai ${durationMin} menit di Zona 2 (${zones[2][0]}–${zones[2][1]} bpm).`],
      date: dateIso,
      baseDate: dateIso,
      distanceKm: easyKm,
      durationMin,
      zone: 'easy',
      hr: zones[2],
    };
  });

  const summary =
    readiness.status === 'pemulihan'
      ? `Sleep Score ${readiness.score}/100 (Pemulihan): jadwal mingguan fokus pemulihan ringan Z1–Z2 (${sessions.length} sesi).`
      : readiness.status === 'cukup'
        ? `Sleep Score ${readiness.score}/100 (Cukup): volume dipangkas ±15% dengan pola ${sessions.length} sesi/minggu di Zona 2–3 Karvonen.`
        : `Sleep Score ${readiness.score}/100 (Prima): jadwal ${sessions.length} sesi terstruktur lengkap dengan pendorong VO2 Max & Long Run Zona 2.`;

  return {
    summary,
    sessions,
    source: 'fallback',
  };
}

export async function generateWeeklyAiSchedule(
  input: AiTrainingPlanInput,
  opts: RequestAiCoachOptions = {},
): Promise<AiTrainingPlanResult & { source: 'gemini' | 'fallback' }> {
  const apiKey = (opts.apiKey ?? loadGeminiApiKey()).trim();
  const online = opts.isOnline ?? (typeof navigator !== 'undefined' ? navigator.onLine : true);
  if (!apiKey || !online) {
    return { ...buildRuleBasedWeeklySchedule(input), source: 'fallback' };
  }

  try {
    const res = await generateAiTrainingPlan(input, { ...opts, apiKey, isOnline: online });
    if ((input.sleepScore ?? 78) < 60 && res.sessions[0]?.kind === 'speed') {
      const dailyFallback = buildRuleBasedDailyWorkout({
        dateIso: res.sessions[0].date,
        sleepScore: input.sleepScore ?? 55,
        profile: input.profile,
        acwr: input.acwr,
        efTrend: input.efTrend,
        latestDriftPct: input.latestDriftPct,
        weeklyVolumeKm: input.weeklyVolumeKm,
        latestAvgPaceSec: input.latestAvgPaceSec,
        workouts: input.workouts,
        now: input.now,
      });
      res.sessions[0] = { ...dailyFallback.session, id: res.sessions[0].id };
    }
    return { ...res, source: 'gemini' };
  } catch (err) {
    if (shouldFallbackFromError(err)) {
      return { ...buildRuleBasedWeeklySchedule(input), source: 'fallback' };
    }
    throw err;
  }
}

// ───────────────────── AI Program Results Evaluator ─────────────────────

export interface ProgramSessionSnapshot {
  date: IsoDate;
  kind: SessionKind;
  name: string;
  status: 'done' | 'missed' | 'upcoming';
  targetDistanceKm?: number | null;
  targetDurationMin?: number | null;
  targetHr?: [number, number] | null;
}

export interface ProgramEvaluationInput {
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'targetDistance' | 'targetRaceDate' | 'targetTimeSec'>;
  programTitle?: string;
  plannedSessions: ProgramSessionSnapshot[];
  workouts: Workout[];
  todayIso?: IsoDate;
  now?: number;
}

export interface ProgramEvaluationResult {
  complianceScore: number;
  summary: string;
  analysisPoints: string[];
  nextAdjustments: string[];
}

const PLAN_STATUS_ID: Record<ProgramSessionSnapshot['status'], string> = {
  done: 'Selesai',
  missed: 'Terlewat',
  upcoming: 'Mendatang',
};

function cleanPointText(text: string): string {
  return text
    .replace(/^(?:[-*•]|\d+[.)])\s+/, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/[#`]/g, '')
    .trim();
}

export function buildProgramEvaluationPrompt(ctx: ProgramEvaluationInput): string {
  const now = ctx.now ?? Date.now();
  const todayIso = ctx.todayIso ?? isoFromLocal(now);
  const raceIso = ctx.profile.targetRaceDate > 0 ? isoFromRaceTs(ctx.profile.targetRaceDate) : null;
  const programName = ctx.programTitle?.trim() || 'Program Latihan Saya';

  const doneCount = ctx.plannedSessions.filter((s) => s.status === 'done').length;
  const missedCount = ctx.plannedSessions.filter((s) => s.status === 'missed').length;
  const upcomingCount = ctx.plannedSessions.filter((s) => s.status === 'upcoming').length;

  const scheduleBlock =
    ctx.plannedSessions.length > 0
      ? ctx.plannedSessions
          .slice(0, 16)
          .map((s, i) => {
            const parts = [
              s.date,
              s.kind,
              s.name,
              `status ${PLAN_STATUS_ID[s.status]}`,
            ];
            if (s.targetDistanceKm != null) parts.push(`${s.targetDistanceKm.toFixed(1)} km`);
            if (s.targetDurationMin != null) parts.push(`${Math.round(s.targetDurationMin)} mnt`);
            if (s.targetHr) parts.push(`HR ${s.targetHr[0]}–${s.targetHr[1]} bpm`);
            return `${i + 1}. ${parts.join(' · ')}`;
          })
          .join('\n')
      : 'Belum ada sesi terjadwal.';

  const recentWorkouts = [...ctx.workouts]
    .filter((w) => w.date <= now)
    .sort((a, b) => b.date - a.date)
    .slice(0, 10);

  const workoutBlock =
    recentWorkouts.length > 0
      ? recentWorkouts
          .map((w, i) => {
            const pace =
              w.avgPaceSecPerKm > 0
                ? fmtPace(w.avgPaceSecPerKm)
                : w.distanceKm > 0
                  ? fmtPace(w.durationSec / w.distanceKm)
                  : '-';
            const parts = [
              isoFromLocal(w.date),
              WORKOUT_TYPE_ID[w.workoutType] ?? w.workoutType,
              `${w.distanceKm.toFixed(1)} km`,
              fmtDurationMinSec(w.durationSec),
              `pace ${pace}/km`,
            ];
            if (w.avgHr != null) parts.push(`HR ${Math.round(w.avgHr)} bpm`);
            if (w.rpe != null) parts.push(`RPE ${w.rpe}/10`);
            return `${i + 1}. ${parts.join(' · ')}`;
          })
          .join('\n')
      : 'Belum ada realisasi latihan tercatat.';

  return [
    'Anda adalah pelatih lari pribadi berbasis sains olahraga. Evaluasi hasil pelaksanaan program latihan pelari berdasarkan perbandingan jadwal rencana vs realisasi latihan aktual dalam Bahasa Indonesia.',
    'Kembalikan HANYA JSON valid tanpa teks tambahan di luar JSON, sesuai skema persis berikut:',
    '{ "complianceScore": number, "summary": string, "analysisPoints": [string, string, string], "nextAdjustments": [string, string] }',
    '',
    'Aturan isi:',
    '- complianceScore: bilangan bulat 0–100 menilai kepatuhan jadwal, kesesuaian HR, dan konsistensi volume.',
    '- summary: 1 kalimat ringkas yang merangkum kondisi pencapaian program saat ini (tanpa markdown).',
    '- analysisPoints: tepat 3 poin singkat yang menganalisis pencapaian target, kepatuhan HR/pace, dan konsistensi sesi.',
    '- nextAdjustments: 2–3 rekomendasi konkret untuk penyesuaian jadwal minggu berikutnya.',
    '',
    'Profil & Program:',
    `- Nama program: ${programName}`,
    `- Target lomba: ${ctx.profile.targetDistance} (Tanggal: ${raceIso ?? 'Belum diatur'}, Target waktu: ${fmtDurationMinSec(ctx.profile.targetTimeSec)})`,
    `- Tanggal evaluasi: ${todayIso}`,
    `- Ringkasan status jadwal: ${doneCount} selesai, ${missedCount} terlewat, ${upcomingCount} mendatang`,
    '',
    'Jadwal Program Terencana (maks 16 sesi):',
    scheduleBlock,
    '',
    'Realisasi Latihan Terbaru (maks 10 sesi):',
    workoutBlock,
  ].join('\n');
}

export function parseProgramEvaluationResponse(raw: string): ProgramEvaluationResult {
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
  if (typeof obj.complianceScore !== 'number' || !Number.isFinite(obj.complianceScore)) {
    throw new AiCoachError('invalid_json', 'Skor kepatuhan evaluasi program AI tidak valid.');
  }
  const complianceScore = Math.max(0, Math.min(100, Math.round(obj.complianceScore)));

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

export async function evaluateProgramResultsWithAi(
  ctx: ProgramEvaluationInput,
  opts: RequestAiCoachOptions = {},
): Promise<ProgramEvaluationResult> {
  const prompt = buildProgramEvaluationPrompt(ctx);
  const raw = await callGeminiText(prompt, opts, {
    responseMimeType: 'application/json',
    temperature: 0.3,
  });
  return parseProgramEvaluationResponse(raw);
}
