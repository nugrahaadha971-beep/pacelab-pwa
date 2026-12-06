import {
  AiCoachError,
  parseAiTrainingPlanResponse,
  parseProgramEvaluationResponse,
  type AiTrainingPlanResult,
  type DailyAiWorkoutResult,
  type ProgramEvaluationResult,
} from './aiResponseParser.ts';
import { SLEEP_LOW_THRESHOLD } from './thresholds.ts';
import { computeProgramCompliancePct } from './progressSummary.ts';
import {
  buildAiCoachPrompt,
  buildAiTrainingPlanPrompt,
  buildDailyAiWorkoutPrompt,
  buildProgramEvaluationPrompt,
  buildRuleBasedDailyWorkout,
  buildRuleBasedWeeklySchedule,
  parseDailyAiWorkoutResponse,
  type AiCoachContext,
  type AiTrainingPlanInput,
  type DailyAiWorkoutInput,
  type ProgramEvaluationInput,
} from './aiPromptBuilder.ts';

export const GEMINI_API_KEY_STORAGE_KEY = 'laju_gemini_api_key';
export const GEMINI_MODEL_STORAGE_KEY = 'laju_gemini_model';
export const AI_COACH_CACHE_STORAGE_KEY = 'laju_ai_cache_v1';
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
    if (
      input.sleepScore != null &&
      Number.isFinite(input.sleepScore) &&
      input.sleepScore < SLEEP_LOW_THRESHOLD &&
      res.sessions[0]?.kind === 'speed'
    ) {
      const dailyFallback = buildRuleBasedDailyWorkout({
        dateIso: res.sessions[0].date,
        sleepScore: input.sleepScore,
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

export async function evaluateProgramResultsWithAi(
  ctx: ProgramEvaluationInput,
  opts: RequestAiCoachOptions = {},
): Promise<ProgramEvaluationResult> {
  const deterministicCompliance =
    ctx.deterministicComplianceScore ?? computeProgramCompliancePct(ctx.plannedSessions);
  const prompt = buildProgramEvaluationPrompt({
    ...ctx,
    deterministicComplianceScore: deterministicCompliance,
  });
  const raw = await callGeminiText(prompt, opts, {
    responseMimeType: 'application/json',
    temperature: 0.3,
  });
  return parseProgramEvaluationResponse(raw, deterministicCompliance);
}
