// Helper murni untuk tampilan hero "Fokus Utama", panduan kategori, dan blok Garmin interaktif di ScheduleSessionModal.
import { getDisplayZoneBpm } from './workoutTypes.ts';
import type { SingleStep, StepKind, WorkoutBlock } from './workoutTypes.ts';
import { formatDuration } from './workoutTypes.ts';
import {
  buildPatternGuidance,
  DEFAULT_BASE_CADENCE_SPM,
  type ExecutionTip,
  type PlanSessionPattern,
} from './sessionGuidance.ts';

export type SessionModalCategory =
  | 'recovery'
  | 'easy'
  | 'long'
  | 'tempo'
  | 'vo2max'
  | 'race'
  | 'rest';

export interface HeroMetric {
  label: string;
  value: string;
  sub?: string;
  tone?: 'lime' | 'neutral' | 'sky' | 'amber';
}

export interface SessionHeroSpec {
  category: SessionModalCategory;
  eyebrow: string;
  primary: HeroMetric;
  supporting: [HeroMetric, HeroMetric];
  summaryNote?: string;
}

export interface SessionGuidancePack {
  category: SessionModalCategory;
  formCues: string[];
  executionTips: ExecutionTip[];
}

export interface GarminMiniStepRow {
  id: string;
  phaseLabel: string;
  text: string;
  kind: StepKind;
}

export interface GarminInteractiveSegment {
  id: string;
  index: number;
  label: string;
  shortCode: string;
  kind: StepKind;
  repeatIndex?: number;
  repeatCount?: number;
  weight: number;
  heightRatio: number;
  durationText: string;
  hrText: string | null;
  paceText: string | null;
  paceLabel: 'Est. Pace' | 'Target Pace';
  cadenceText: string | null;
  rpeText: string | null;
  note: string | null;
  ignoreHr: boolean;
}

export interface SessionLikeForGuide {
  kind: 'recovery' | 'long' | 'speed' | 'race' | 'rest';
  name: string;
  zone?: 1 | 2 | 3 | 4 | 5 | string;
  sessionPattern?: PlanSessionPattern;
  targetCadenceSpm?: [number, number];
  targetRpe?: [number, number];
  ignoreHr?: boolean;
  formCues?: string[];
  executionTips?: ExecutionTip[];
  durationMin?: number | null;
  distanceKm?: number | null;
  hr?: [number, number] | null;
  pace?: [number, number] | null;
}

const fmtMmSs = (sec: number): string => {
  const safe = Number.isFinite(sec) ? Math.max(0, Math.round(sec)) : 0;
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
};

const fmtShortDur = (sec: number): string => {
  const s = Math.max(0, Math.round(sec));
  if (s >= 60 && s % 60 === 0) return `${s / 60}m`;
  if (s >= 60) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  return `${s}d`;
};

const fmtStepDurShort = (step: SingleStep): string => {
  if (step.durationType === 'distance' && step.durationValue) {
    return step.durationValue >= 1000 && step.durationValue % 1000 === 0
      ? `${step.durationValue / 1000}km`
      : step.durationValue >= 1000
        ? `${(step.durationValue / 1000).toFixed(1)}km`
        : `${Math.round(step.durationValue)}m`;
  }
  if (step.durationType === 'time' && step.durationValue) {
    return fmtShortDur(step.durationValue);
  }
  return 'Lap';
};

const fmtPaceRange = (range: [number, number] | null | undefined): string | null => {
  if (!range || !(range[0] > 0) || !(range[1] > 0)) return null;
  const lo = Math.min(range[0], range[1]);
  const hi = Math.max(range[0], range[1]);
  return lo === hi
    ? `${fmtMmSs(lo)} /km`
    : `${fmtMmSs(lo)}–${fmtMmSs(hi)} /km`;
};

const fmtPaceRangeCompact = (range: [number, number] | null | undefined): string | null => {
  if (!range || !(range[0] > 0) || !(range[1] > 0)) return null;
  const lo = Math.min(range[0], range[1]);
  const hi = Math.max(range[0], range[1]);
  return lo === hi
    ? `${fmtMmSs(lo)}/km`
    : `${fmtMmSs(lo)}–${fmtMmSs(hi)}/km`;
};

const fmtRpeRange = (range: [number, number] | null | undefined): string | null => {
  if (!range) return null;
  return range[0] === range[1] ? `RPE ${range[0]}` : `RPE ${range[0]}–${range[1]}`;
};

const RPE_DESCRIPTIONS: Record<number, string> = {
  1: 'Sangat ringan · jalan santai',
  2: 'Ringan · napas hidung lega',
  3: 'Mudah · bisa ngobrol penuh',
  4: 'Nyaman · aerobik stabil',
  5: 'Sedang · mulai terasa kerja',
  6: 'Agak berat · kalimat pendek',
  7: 'Berat terkontrol · ritme tempo',
  8: 'Sangat berat · 2–3 kata saja',
  9: 'Hampir maksimal · rep VO2max',
  10: 'Maksimal · usaha penuh lomba',
};

export function describeRpe(rpe: number | null): string {
  if (rpe == null || !Number.isFinite(rpe)) return 'Pilih tingkat usaha 1–10';
  const clamped = Math.max(1, Math.min(10, Math.round(rpe)));
  return RPE_DESCRIPTIONS[clamped] ?? 'Pilih tingkat usaha 1–10';
}

export function resolveSessionModalCategory(
  session: Pick<SessionLikeForGuide, 'kind' | 'name' | 'zone' | 'sessionPattern'>,
): SessionModalCategory {
  if (session.kind === 'rest') return 'rest';
  if (session.kind === 'race') return 'race';

  switch (session.sessionPattern) {
    case 'recovery':
      return 'recovery';
    case 'long':
      return 'long';
    case 'vo2max':
    case 'checkpoint_tt':
      return 'vo2max';
    case 'tempo':
    case 'race_pace':
    case 'dress_rehearsal':
      return 'tempo';
    case 'easy':
    case 'easy_strides':
    case 'cadence':
    case 'strides':
      return 'easy';
    default:
      break;
  }

  if (session.kind === 'long') return 'long';
  if (session.kind === 'speed') {
    return /interval|vo2|rep|billat|fartlek|4×4|4x4|30-30|800m|400m/i.test(session.name)
      ? 'vo2max'
      : 'tempo';
  }
  if (
    session.zone === 1 ||
    (/recovery|pemulihan|jalan santai|\bz1\b/i.test(session.name) &&
      !/easy\s*z2/i.test(session.name))
  ) {
    return 'recovery';
  }
  return 'easy';
}

export interface BuildSessionHeroInput {
  session: SessionLikeForGuide;
  maxHr: number;
  restingHr: number | null;
  displayDurationMin: number | null;
  displayDistanceKm: number | null;
  /** Est. Pace dari riwayat 60 hari / turunan lintas zona (null untuk non-race bila riwayat kosong). */
  paceText: string | null;
  /** Label sumber jujur untuk Est. Pace, mis. "riwayat zona 60 hari" atau "est. dari riwayat Z2". */
  paceSourceLabel?: string | null;
  /** Target pace khusus lomba (hanya boleh dipakai untuk `kind === 'race'`). */
  racePaceText?: string | null;
  raceDistanceLabel?: string | null;
  cadenceText: string | null;
  cadenceEstimated: boolean;
}

export function buildSessionHeroSpec(input: BuildSessionHeroInput): SessionHeroSpec {
  const {
    session,
    maxHr,
    restingHr,
    displayDurationMin,
    displayDistanceKm,
    paceText,
    paceSourceLabel,
    racePaceText,
    raceDistanceLabel,
    cadenceText,
    cadenceEstimated,
  } = input;

  const category = resolveSessionModalCategory(session);
  const safeMaxHr = Number.isFinite(maxHr) && maxHr > 0 ? maxHr : 190;
  const durText = displayDurationMin != null && displayDurationMin > 0
    ? `${Math.round(displayDurationMin)} mnt`
    : 'Sesuai panduan';
  const rpeText = fmtRpeRange(session.targetRpe);

  const z1 = getDisplayZoneBpm(1, safeMaxHr, restingHr);
  const z2 = getDisplayZoneBpm(2, safeMaxHr, restingHr);
  const z3 = getDisplayZoneBpm(3, safeMaxHr, restingHr);
  const z4 = getDisplayZoneBpm(4, safeMaxHr, restingHr);
  const z5 = getDisplayZoneBpm(5, safeMaxHr, restingHr);

  const sessionHrRange =
    !session.ignoreHr && session.hr && session.hr[0] > 0 && session.hr[1] > 0
      ? `${session.hr[0]}–${session.hr[1]} bpm`
      : null;

  const cleanPace = paceText && paceText.trim().length > 0 ? paceText.trim() : null;
  const cleanSource = paceSourceLabel && paceSourceLabel.trim().length > 0 ? paceSourceLabel.trim() : null;
  const hasRealPace = cleanPace != null;

  switch (category) {
    case 'rest':
      return {
        category,
        eyebrow: 'Fokus Utama',
        primary: {
          label: 'Pemulihan Penuh',
          value: 'Istirahat',
          sub: 'Tanpa beban lari hari ini',
          tone: 'neutral',
        },
        supporting: [
          { label: 'Aktivitas', value: 'Mobilitas ringan' },
          { label: 'Target RPE', value: 'RPE 1' },
        ],
      };

    case 'recovery':
      return {
        category,
        eyebrow: 'Fokus Utama',
        primary: {
          label: 'Target HR Z1',
          value: session.ignoreHr ? (rpeText ?? 'RPE 2–3') : `${z1[0]}–${z1[1]} bpm`,
          sub: session.ignoreHr ? 'Fokus rasa santai' : 'Zona pemulihan aktif',
          tone: 'lime',
        },
        supporting: [
          { label: 'Durasi', value: durText },
          { label: 'Usaha', value: rpeText ?? 'RPE 2–3' },
        ],
        ...(hasRealPace
          ? {
              summaryNote: `Est. Pace: ${cleanPace}${cleanSource ? ` · ${cleanSource}` : ''}`,
            }
          : {}),
      };

    case 'easy':
      return {
        category,
        eyebrow: 'Fokus Utama',
        primary: {
          label: 'Target HR Z2',
          value: `${z2[0]}–${z2[1]} bpm`,
          sub: 'Zona aerobik dasar',
          tone: 'lime',
        },
        supporting: [
          hasRealPace
            ? { label: 'Est. Pace', value: cleanPace, ...(cleanSource ? { sub: cleanSource } : {}) }
            : { label: 'Panduan Pace', value: 'Ikuti HR Z2' },
          { label: 'Usaha', value: rpeText ?? 'RPE 3–4' },
        ],
        ...(!hasRealPace
          ? { summaryNote: 'Riwayat lari belum cukup — atur kecepatan murni mengikuti HR Z2 dan napas santai.' }
          : {}),
      };

    case 'long':
      return {
        category,
        eyebrow: 'Fokus Utama',
        primary: {
          label: 'Durasi + HR Z2',
          value: durText,
          sub: `Z2 · ${z2[0]}–${z2[1]} bpm`,
          tone: 'lime',
        },
        supporting: [
          hasRealPace
            ? { label: 'Est. Pace', value: cleanPace, ...(cleanSource ? { sub: cleanSource } : {}) }
            : { label: 'Panduan Pace', value: 'Ikuti HR Z2' },
          { label: 'Usaha', value: rpeText ?? 'RPE 4–5' },
        ],
        ...(!hasRealPace
          ? { summaryNote: 'Prioritaskan durasi dan HR Z2 stabil; kecepatan mengikuti kondisi & cuaca.' }
          : {}),
      };

    case 'tempo': {
      const tempoHr = `${z3[0]}–${z4[1]} bpm`;
      return {
        category,
        eyebrow: 'Fokus Utama',
        primary: hasRealPace
          ? {
              label: 'HR Z3–Z4 · Est. Pace',
              value: cleanPace,
              sub: `Z3–Z4 · ${tempoHr}${cleanSource ? ` · ${cleanSource}` : ''}`,
              tone: 'lime',
            }
          : {
              label: 'Target HR Z3–Z4',
              value: tempoHr,
              sub: 'Ritme ambang terkontrol',
              tone: 'lime',
            },
        supporting: [
          hasRealPace
            ? { label: 'HR Z3–Z4', value: tempoHr }
            : { label: 'Durasi', value: durText },
          { label: 'Usaha', value: rpeText ?? 'RPE 7' },
        ],
        ...(!hasRealPace
          ? { summaryNote: 'Est. Pace tempo belum tersedia — kunci di HR Z3–Z4 / RPE 7.' }
          : {}),
      };
    }

    case 'vo2max': {
      const vo2Hr = `${z4[0]}–${z5[1]} bpm`;
      const cadenceVal = cadenceText ?? 'Cepat & ringan';
      return {
        category,
        eyebrow: 'Fokus Utama',
        primary: hasRealPace
          ? {
              label: 'Est. Pace Kerja',
              value: cleanPace,
              sub: cleanSource ?? 'Target repetisi inti',
              tone: 'lime',
            }
          : {
              label: 'Usaha Kerja',
              value: rpeText ?? 'RPE 8–9',
              sub: 'Panduan utama repetisi inti',
              tone: 'lime',
            },
        supporting: [
          {
            label: 'HR Z4–Z5',
            value: vo2Hr,
            sub: 'Abaikan di rep 1',
          },
          {
            label: 'Kadens',
            value: cadenceVal,
            sub: cadenceText ? (cadenceEstimated ? 'estimasi awal' : 'irama kerja') : undefined,
          },
        ],
        ...(!hasRealPace
          ? { summaryNote: 'Riwayat lari belum cukup — pandu repetisi kerja dengan RPE 8–9 & irama langkah.' }
          : {}),
      };
    }

    case 'race': {
      const raceTarget = racePaceText && racePaceText.trim().length > 0
        ? racePaceText.trim()
        : cleanPace;
      const distLabel =
        raceDistanceLabel ??
        (displayDistanceKm != null && displayDistanceKm > 0
          ? `${displayDistanceKm.toFixed(1)} km`
          : 'Target Lomba');
      return {
        category,
        eyebrow: 'Fokus Utama',
        primary: {
          label: 'Target Pace Lomba',
          value: raceTarget ?? 'Sesuai target',
          sub: distLabel,
          tone: 'lime',
        },
        supporting: [
          { label: 'Target HR', value: sessionHrRange ?? `${z4[0]}–${z5[1]} bpm` },
          { label: 'Strategi Split', value: 'Even / Negative', sub: 'Start tenang' },
        ],
      };
    }
  }
}

export function buildSessionGuidancePack(
  session: SessionLikeForGuide,
  baseCadenceSpm = DEFAULT_BASE_CADENCE_SPM,
  durationMin?: number | null,
): SessionGuidancePack {
  const category = resolveSessionModalCategory(session);

  if (category === 'rest') {
    return {
      category,
      formCues: [
        'Utamakan tidur cukup dan hidrasi sepanjang hari.',
        'Lakukan peregangan statis ringan 8–10 menit bila otot terasa kaku.',
        'Hindari joging tambahan agar adaptasi latihan sebelumnya optimal.',
      ],
      executionTips: [
        {
          title: 'Fokus Pemulihan Total',
          body: 'Adaptasi kekuatan dan kebugaran justru terjadi saat tubuh beristirahat penuh.',
        },
        {
          title: 'Pemulihan Aktif Opsional',
          body: 'Jalan santai 10–15 menit di luar ruangan aman untuk melancarkan aliran darah.',
        },
        {
          title: 'Cek Kesiapan Esok',
          body: 'Siapkan hidrasi dan sepatu agar sesi latihan berikutnya terasa segar.',
        },
      ],
    };
  }

  const patternForPack: PlanSessionPattern =
    session.sessionPattern &&
    (category !== 'easy' ||
      ['easy', 'easy_strides', 'cadence', 'strides'].includes(session.sessionPattern))
      ? session.sessionPattern
      : category;

  const generated = buildPatternGuidance({
    pattern: patternForPack,
    baseCadenceSpm,
    durationMin: durationMin ?? session.durationMin ?? null,
    distanceKm: session.distanceKm ?? null,
  });

  const formCues = (session.formCues?.length ? session.formCues : generated.formCues)
    .filter((s) => s.trim().length > 0)
    .slice(0, 3);

  const executionTips = (
    session.executionTips?.length ? session.executionTips : generated.executionTips
  )
    .filter((t) => t.title.trim().length > 0 && t.body.trim().length > 0)
    .slice(0, 3);

  return {
    category,
    formCues,
    executionTips,
  };
}

export interface BuildFallbackGarminBlocksInput {
  category: SessionModalCategory;
  durationMin?: number | null;
  distanceKm?: number | null;
  maxHr: number;
  restingHr: number | null;
  estPaceRange?: [number, number] | null;
  racePaceRange?: [number, number] | null;
  raceDistanceKm?: number | null;
}

/**
 * Menyusun blok Garmin default saat `session.structuredSteps` kosong/tidak tersedia
 * sehingga bagian "Struktur & Blok Garmin" selalu seragam untuk semua 6 jenis lari.
 * Tidak pernah mengarang pace bila `estPaceRange`/`racePaceRange` bernilai `null`.
 */
export function buildFallbackGarminBlocks(
  input: BuildFallbackGarminBlocksInput,
): WorkoutBlock[] {
  const {
    category,
    durationMin,
    distanceKm,
    maxHr,
    restingHr,
    estPaceRange,
    racePaceRange,
    raceDistanceKm,
  } = input;

  if (category === 'rest') return [];

  const safeMaxHr = Number.isFinite(maxHr) && maxHr > 0 ? maxHr : 190;
  const z1 = getDisplayZoneBpm(1, safeMaxHr, restingHr);
  const z2 = getDisplayZoneBpm(2, safeMaxHr, restingHr);
  const z3 = getDisplayZoneBpm(3, safeMaxHr, restingHr);
  const z4 = getDisplayZoneBpm(4, safeMaxHr, restingHr);
  const z5 = getDisplayZoneBpm(5, safeMaxHr, restingHr);
  const cleanEstPace =
    estPaceRange && estPaceRange[0] > 0 && estPaceRange[1] > 0 ? estPaceRange : undefined;
  const cleanRacePace =
    racePaceRange && racePaceRange[0] > 0 && racePaceRange[1] > 0 ? racePaceRange : undefined;

  const mkStep = (
    id: string,
    kind: StepKind,
    durationType: SingleStep['durationType'],
    durationValue: number,
    target: Partial<SingleStep>,
  ): SingleStep => ({
    id,
    type: 'step',
    kind,
    durationType,
    durationValue,
    targetType: target.targetType ?? 'hr_zone',
    ...target,
  });

  switch (category) {
    case 'recovery': {
      const totalMin = durationMin && durationMin > 0 ? Math.round(durationMin) : 25;
      return [
        mkStep('fb-rec-main', 'run', 'time', Math.max(300, totalMin * 60), {
          targetType: 'hr_zone',
          hrZone: 1,
          rpeRange: [2, 3],
          ...(cleanEstPace ? { paceRange: cleanEstPace } : {}),
        }),
      ];
    }

    case 'easy': {
      const totalMin = durationMin && durationMin > 0 ? Math.round(durationMin) : 35;
      const wuMin = totalMin < 20 ? 3 : 5;
      const mainSec = Math.max(300, (totalMin - wuMin) * 60);
      return [
        mkStep('fb-easy-wu', 'warmup', 'time', wuMin * 60, {
          targetType: 'hr_zone',
          hrZone: 1,
        }),
        mkStep('fb-easy-main', 'run', 'time', mainSec, {
          targetType: 'hr_zone',
          hrZone: 2,
          rpeRange: [3, 4],
          ...(cleanEstPace ? { paceRange: cleanEstPace } : {}),
        }),
      ];
    }

    case 'long': {
      const totalMin = durationMin && durationMin > 0 ? Math.round(durationMin) : 60;
      const wuMin = 5;
      const mainSec = Math.max(600, (totalMin - wuMin) * 60);
      return [
        mkStep('fb-long-wu', 'warmup', 'time', wuMin * 60, {
          targetType: 'hr_zone',
          hrZone: 1,
        }),
        mkStep('fb-long-main', 'run', 'time', mainSec, {
          targetType: 'hr_zone',
          hrZone: 2,
          rpeRange: [4, 5],
          ...(cleanEstPace ? { paceRange: cleanEstPace } : {}),
        }),
      ];
    }

    case 'tempo': {
      const totalMin = durationMin && durationMin > 0 ? Math.round(durationMin) : 40;
      const wuMin = totalMin < 30 ? 5 : 10;
      const cdMin = 5;
      const mainSec = Math.max(300, (totalMin - wuMin - cdMin) * 60);
      return [
        mkStep('fb-tempo-wu', 'warmup', 'time', wuMin * 60, {
          targetType: 'hr_zone',
          hrZone: 2,
        }),
        mkStep('fb-tempo-main', 'run', 'time', mainSec, {
          targetType: 'custom_hr',
          hrRange: [z3[0], z4[1]],
          rpeRange: [6, 7],
          ...(cleanEstPace ? { paceRange: cleanEstPace } : {}),
        }),
        mkStep('fb-tempo-cd', 'cooldown', 'time', cdMin * 60, {
          targetType: 'hr_zone',
          hrZone: 1,
        }),
      ];
    }

    case 'vo2max': {
      const totalMin = durationMin && durationMin > 0 ? Math.round(durationMin) : 33;
      const wuMin = 8;
      const cdMin = 5;
      const workSec = 120;
      const recSec = 120;
      const remainSec = Math.max(240, (totalMin - wuMin - cdMin) * 60);
      const reps = Math.max(3, Math.min(8, Math.round(remainSec / (workSec + recSec))));
      return [
        mkStep('fb-vo2-wu', 'warmup', 'time', wuMin * 60, {
          targetType: 'hr_zone',
          hrZone: 2,
        }),
        {
          id: 'fb-vo2-rep',
          type: 'repeat',
          count: reps,
          steps: [
            mkStep('fb-vo2-work', 'run', 'time', workSec, {
              targetType: 'hr_zone',
              hrZone: 4,
              rpeRange: [8, 9],
              ...(cleanEstPace ? { paceRange: cleanEstPace } : {}),
            }),
            mkStep('fb-vo2-rec', 'recover', 'time', recSec, {
              targetType: 'custom_hr',
              hrRange: [z1[0], z2[1]],
            }),
          ],
        },
        mkStep('fb-vo2-cd', 'cooldown', 'time', cdMin * 60, {
          targetType: 'hr_zone',
          hrZone: 1,
        }),
      ];
    }

    case 'race': {
      const distKm = raceDistanceKm && raceDistanceKm > 0
        ? raceDistanceKm
        : distanceKm && distanceKm > 0
          ? distanceKm
          : 5;
      return [
        mkStep('fb-race-wu', 'warmup', 'time', 600, {
          targetType: 'custom_hr',
          hrRange: [z1[0], z2[1]],
        }),
        mkStep('fb-race-main', 'run', 'distance', Math.round(distKm * 1000), {
          targetType: 'custom_hr',
          hrRange: [z4[0], z5[1]],
          ...(cleanRacePace ? { paceRange: cleanRacePace } : {}),
        }),
      ];
    }
  }
}

export function buildGarminBlockSummaryLine(blocks: readonly WorkoutBlock[]): string {
  if (!blocks.length) return '';
  const parts: string[] = [];

  for (const block of blocks) {
    if (block.type === 'step') {
      const dur = fmtStepDurShort(block);
      if (block.kind === 'warmup') parts.push(`WU ${dur}`);
      else if (block.kind === 'cooldown') parts.push(`CD ${dur}`);
      else if (block.kind === 'recover') parts.push(`Pulih ${dur}`);
      else parts.push(`${dur} Kerja`);
    } else {
      const inner = block.steps
        .map((st) => {
          const dur = fmtStepDurShort(st);
          const role = st.kind === 'recover' ? 'Pulih' : st.ignoreHr ? 'Stride' : 'Kerja';
          return `${dur} ${role}`;
        })
        .join(' / ');
      parts.push(`${block.count}×(${inner})`);
    }
  }

  return parts.join(' · ');
}

function resolveZoneTag(
  step: SingleStep,
  maxHr: number,
  restingHr: number | null,
): { zoneLabel: string | null; bpmLabel: string | null } {
  if (step.ignoreHr) return { zoneLabel: null, bpmLabel: null };
  if (step.targetType === 'hr_zone' && step.hrZone) {
    const [lo, hi] = getDisplayZoneBpm(step.hrZone, maxHr, restingHr);
    return { zoneLabel: `Z${step.hrZone}`, bpmLabel: `${lo}–${hi} bpm` };
  }
  if (step.targetType === 'custom_hr' && step.hrRange) {
    const [lo, hi] = step.hrRange;
    const zones = ([1, 2, 3, 4, 5] as const).map((z) => ({
      z,
      bounds: getDisplayZoneBpm(z, maxHr, restingHr),
    }));
    const startZ = zones.find((item) => Math.abs(item.bounds[0] - lo) <= 3);
    const endZ = zones.find((item) => Math.abs(item.bounds[1] - hi) <= 3);
    const zoneLabel =
      startZ && endZ
        ? startZ.z === endZ.z
          ? `Z${startZ.z}`
          : `Z${startZ.z}–Z${endZ.z}`
        : null;
    return { zoneLabel, bpmLabel: `${lo}–${hi} bpm` };
  }
  return { zoneLabel: null, bpmLabel: null };
}

export interface BuildGarminMiniListOptions {
  estPaceRange?: [number, number] | null;
  racePaceText?: string | null;
  raceDistanceKm?: number | null;
}

/**
 * Daftar mini siap-input Garmin: 1 baris ringkas per fase di atas bar warna.
 * Tidak pernah menampilkan `Est. .../km` bila pace aktual/turunan tidak tersedia.
 */
export function buildGarminMiniList(
  blocks: readonly WorkoutBlock[],
  maxHr: number,
  restingHr: number | null,
  category: SessionModalCategory,
  opts: BuildGarminMiniListOptions = {},
): GarminMiniStepRow[] {
  if (!blocks.length || category === 'rest') return [];
  const safeMaxHr = Number.isFinite(maxHr) && maxHr > 0 ? maxHr : 190;
  const hasRepeat = blocks.some((b) => b.type === 'repeat');
  const rows: GarminMiniStepRow[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.type === 'step') {
      const dur = fmtStepDurShort(block);
      const { zoneLabel, bpmLabel } = resolveZoneTag(block, safeMaxHr, restingHr);
      const zoneWithBpm =
        zoneLabel && bpmLabel
          ? `${zoneLabel} (${bpmLabel})`
          : zoneLabel ?? bpmLabel ?? null;

      if (block.kind === 'warmup') {
        const target =
          category === 'vo2max' || hasRepeat
            ? zoneWithBpm
            : zoneLabel ?? bpmLabel;
        rows.push({
          id: `mini-${block.id}-${i}`,
          phaseLabel: 'WU',
          text: `WU ${dur}${target ? ` ${target}` : ''}`,
          kind: 'warmup',
        });
      } else if (block.kind === 'cooldown') {
        const target =
          category === 'vo2max' || hasRepeat
            ? zoneWithBpm
            : zoneLabel ?? bpmLabel;
        rows.push({
          id: `mini-${block.id}-${i}`,
          phaseLabel: 'CD',
          text: `CD ${dur}${target ? ` ${target}` : ''}`,
          kind: 'cooldown',
        });
      } else if (block.kind === 'recover') {
        rows.push({
          id: `mini-${block.id}-${i}`,
          phaseLabel: 'Pulih',
          text: `Pulih ${dur}${zoneLabel ? ` · ${zoneLabel}` : ''}`,
          kind: 'recover',
        });
      } else if (category === 'race') {
        const distLabel =
          opts.raceDistanceKm && opts.raceDistanceKm > 0
            ? `${Number.isInteger(opts.raceDistanceKm) ? opts.raceDistanceKm : opts.raceDistanceKm.toFixed(1)} km`
            : dur;
        const racePaceCompact =
          opts.racePaceText && opts.racePaceText.trim().length > 0
            ? opts.racePaceText.trim().replace(/\s+\/km$/, '/km')
            : fmtPaceRangeCompact(block.paceRange);
        const parts = [`Lomba ${distLabel}`];
        if (racePaceCompact) parts.push(`Target Pace ${racePaceCompact}`);
        parts.push(bpmLabel ? `Target HR (${bpmLabel})` : 'Target HR');
        rows.push({
          id: `mini-${block.id}-${i}`,
          phaseLabel: 'Lomba',
          text: parts.join(' · '),
          kind: 'run',
        });
      } else {
        const paceCompact = fmtPaceRangeCompact(block.paceRange ?? opts.estPaceRange);
        const parts = [`Utama`, dur];
        if (zoneWithBpm) parts.push(zoneWithBpm);
        if (paceCompact) parts.push(`Est. ${paceCompact}`);
        rows.push({
          id: `mini-${block.id}-${i}`,
          phaseLabel: 'Utama',
          text: parts.join(' · '),
          kind: 'run',
        });
      }
    } else {
      const innerParts = block.steps.map((st) => {
        const dur = fmtStepDurShort(st);
        const { zoneLabel, bpmLabel } = resolveZoneTag(st, safeMaxHr, restingHr);
        if (st.kind === 'recover') {
          return `Pulih ${dur}${zoneLabel ? ` · ${zoneLabel}` : bpmLabel ? ` · ${bpmLabel}` : ''}`;
        }
        if (st.ignoreHr) {
          const cad = st.cadenceRange ? ` · ${st.cadenceRange[0]}–${st.cadenceRange[1]} spm` : '';
          return `Stride ${dur}${cad}`;
        }
        const zoneWithBpm =
          zoneLabel && bpmLabel
            ? `${zoneLabel} (${bpmLabel})`
            : zoneLabel ?? bpmLabel ?? null;
        const paceCompact = fmtPaceRangeCompact(st.paceRange ?? opts.estPaceRange);
        const workParts = [`Kerja ${dur}`];
        if (zoneWithBpm) workParts.push(zoneWithBpm);
        if (paceCompact) workParts.push(`Est. ${paceCompact}`);
        return workParts.join(' · ');
      });

      const isStrideRepeat = block.steps.some((st) => st.kind === 'run' && st.ignoreHr);
      rows.push({
        id: `mini-${block.id}-${i}`,
        phaseLabel: isStrideRepeat ? 'Stride' : 'Repeat',
        text: `${block.count}× (${innerParts.join(' / ')})`,
        kind: 'run',
      });
    }
  }

  return rows;
}

function stepWeightLocal(step: SingleStep): number {
  if (step.durationType === 'time' && step.durationValue) {
    return Math.max(20, step.durationValue);
  }
  if (step.durationType === 'distance' && step.durationValue) {
    return Math.max(20, (step.durationValue / 1000) * 390);
  }
  return 180;
}

function stepHeightRatioLocal(step: SingleStep): number {
  if (step.kind === 'warmup' || step.kind === 'cooldown') return 0.5;
  if (step.kind === 'recover') return 0.34;
  if (step.ignoreHr) return 0.92;
  if (step.targetType === 'hr_zone' && step.hrZone) {
    return 0.48 + (step.hrZone / 5) * 0.48;
  }
  return 0.84;
}

function formatSegmentHr(
  step: SingleStep,
  maxHr: number,
  restingHr: number | null,
): string | null {
  if (step.ignoreHr) return 'HR diabaikan';
  if (step.targetType === 'hr_zone' && step.hrZone) {
    const [lo, hi] = getDisplayZoneBpm(step.hrZone, maxHr, restingHr);
    return `Z${step.hrZone} · ${lo}–${hi} bpm`;
  }
  if (step.targetType === 'custom_hr' && step.hrRange) {
    return `${step.hrRange[0]}–${step.hrRange[1]} bpm`;
  }
  return null;
}

export function flattenInteractiveGarminBlocks(
  blocks: readonly WorkoutBlock[],
  maxHr: number,
  restingHr: number | null,
  category: SessionModalCategory,
  fallbackEstPaceRange?: [number, number] | null,
): GarminInteractiveSegment[] {
  if (!blocks.length) return [];
  const safeMaxHr = Number.isFinite(maxHr) && maxHr > 0 ? maxHr : 190;
  const out: GarminInteractiveSegment[] = [];
  let seenWorkRun = false;

  const pushStep = (
    step: SingleStep,
    repeatIndex?: number,
    repeatCount?: number,
  ) => {
    const isStride = step.kind === 'run' && Boolean(step.ignoreHr && step.cadenceRange);
    const isFirstWorkRun = step.kind === 'run' && !seenWorkRun;
    if (step.kind === 'run') seenWorkRun = true;

    let label: string;
    let shortCode: string;
    if (step.kind === 'warmup') {
      label = 'Warm Up';
      shortCode = 'WU';
    } else if (step.kind === 'cooldown') {
      label = 'Cool Down';
      shortCode = 'CD';
    } else if (step.kind === 'recover') {
      label = repeatIndex && repeatCount ? `Pulih ${repeatIndex}/${repeatCount}` : 'Recover';
      shortCode = 'Rec';
    } else if (isStride) {
      label = repeatIndex && repeatCount ? `Stride ${repeatIndex}/${repeatCount}` : 'Stride';
      shortCode = 'Str';
    } else if (category === 'race') {
      label = 'Lomba';
      shortCode = 'Race';
    } else {
      label = repeatIndex && repeatCount ? `Kerja ${repeatIndex}/${repeatCount}` : 'Kerja';
      shortCode = 'Run';
    }

    let note = step.instruction?.trim() || step.note?.trim() || null;
    if (category === 'vo2max' && isFirstWorkRun && repeatCount != null && repeatCount > 1) {
      const rep1Cue = 'Abaikan HR di rep 1 — respons detak jantung tertinggal; pakai Est. Pace atau RPE 8–9.';
      note = note ? (/abaikan hr|rep 1/i.test(note) ? note : `${rep1Cue} ${note}`) : rep1Cue;
    } else if (isStride && !note) {
      note = 'Akselerasi mulus 85–90% (bukan sprint penuh), fokus postur & kadens.';
    }

    const effectivePaceRange =
      step.paceRange ??
      (step.kind === 'run' && !step.ignoreHr && category !== 'race'
        ? fallbackEstPaceRange
        : null);

    out.push({
      id: `${step.id}-${out.length}`,
      index: out.length,
      label,
      shortCode,
      kind: step.kind,
      ...(repeatIndex != null ? { repeatIndex, repeatCount } : {}),
      weight: stepWeightLocal(step),
      heightRatio: stepHeightRatioLocal(step),
      durationText: formatDuration(step.durationType, step.durationValue),
      hrText: formatSegmentHr(step, safeMaxHr, restingHr),
      paceText: fmtPaceRange(effectivePaceRange),
      paceLabel: category === 'race' ? 'Target Pace' : 'Est. Pace',
      cadenceText: step.cadenceRange
        ? `${step.cadenceRange[0]}–${step.cadenceRange[1]} spm`
        : null,
      rpeText: fmtRpeRange(step.rpeRange),
      note,
      ignoreHr: Boolean(step.ignoreHr),
    });
  };

  for (const block of blocks) {
    if (block.type === 'step') {
      pushStep(block);
    } else {
      const count = Math.max(1, Math.min(20, Math.round(block.count)));
      for (let r = 1; r <= count; r++) {
        for (const sub of block.steps) {
          pushStep(sub, r, count);
        }
      }
    }
  }

  return out;
}

export function pickDefaultGarminSegmentId(
  segments: readonly GarminInteractiveSegment[],
): string | null {
  if (!segments.length) return null;
  const firstRun = segments.find((s) => s.kind === 'run');
  return (firstRun ?? segments[0]).id;
}
