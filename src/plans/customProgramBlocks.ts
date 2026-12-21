// Konversi zona HR, parsing cue warmup/cooldown, dan pembentuk WorkoutBlock untuk CustomProgram.
import type { SessionKind } from './nike5k.ts';
import type { HrZoneNumber } from './hrZones.ts';
import { getZoneBpm, normalizeStructuredSteps } from './workoutTypes.ts';
import type { SingleStep, WorkoutBlock } from './workoutTypes.ts';
import type { CustomDaySession, CustomDaySessionType } from './customProgramTypes.ts';

/** Ekstrak nomor zona HR (1–5) dari kata kunci judul seperti "Z2", "Zone 2", "Zona 3", atau "Z1–Z2". */
export function extractZoneFromTitle(title: string): HrZoneNumber | null {
  if (!title) return null;
  const re = /(?:^|[^a-z0-9])(?:zone|zona|z)\s*([1-5])(?:\s*[-–/]\s*(?:zone|zona|z)?\s*([1-5]))?(?=$|[^a-z0-9])/gi;
  const candidates: HrZoneNumber[] = [];
  for (const m of title.matchAll(re)) {
    const a = Number(m[1]) as HrZoneNumber;
    const b = m[2] ? (Number(m[2]) as HrZoneNumber) : null;
    candidates.push(b ?? a);
  }
  if (candidates.length === 0) return null;
  const nonZ1 = candidates.find((z) => z !== 1);
  return nonZ1 ?? candidates[0];
}

/**
 * Tentukan zona HR Karvonen utama untuk satu hari program:
 * 1) Kata kunci zona eksplisit di `title` (mis. Z2 / Zone 2 / Z3 / Z4 / Z5 / Z1)
 * 2) `sessionType` 'easy_z2' atau 'long_run' -> default Zona 2
 * 3) `sessionType` 'recovery' (tanpa label Z2 di judul) -> Zona 1
 * 4) Nilai `hrZone` tersimpan bila ada, atau fallback berdasarkan `sessionType`
 */
export function resolveCustomDayHrZone(
  day: Pick<CustomDaySession, 'sessionType' | 'title' | 'hrZone'>,
): HrZoneNumber {
  const fromTitle = extractZoneFromTitle(day.title);
  if (fromTitle != null) return fromTitle;

  if (day.sessionType === 'easy_z2' || day.sessionType === 'long_run') {
    return 2;
  }
  if (day.sessionType === 'recovery') {
    return 1;
  }
  if (day.hrZone != null && day.hrZone >= 1 && day.hrZone <= 5) {
    return day.hrZone;
  }
  if (day.sessionType === 'run_walk') return 2;
  if (day.sessionType === 'tempo') return 3;
  if (day.sessionType === 'quality_8020' || day.sessionType === 'race') return 4;
  return 2;
}

export function customDayTypeToSessionKind(type: CustomDaySessionType): SessionKind {
  if (type === 'race') return 'race';
  if (type === 'quality_8020' || type === 'tempo') return 'speed';
  if (type === 'long_run') return 'long';
  return 'recovery';
}

export interface ParsedWarmupCooldown {
  warmupSec?: number;
  warmupZone?: HrZoneNumber;
  cooldownSec?: number;
  cooldownZone?: HrZoneNumber;
}

function toDurationSec(numStr: string, unitStr: string): number {
  const val = Number(numStr.replace(',', '.'));
  if (!Number.isFinite(val) || val <= 0) return 0;
  const u = unitStr.toLowerCase();
  if (u.startsWith('s') || u.startsWith('d')) {
    return Math.max(30, Math.round(val));
  }
  return Math.max(30, Math.round(val * 60));
}

function parsePhaseCue(
  text: string,
  keywordPattern: string,
): { durationSec: number; zone?: HrZoneNumber } | null {
  const durFirst = new RegExp(
    `(?:^|[^a-z0-9])(?:${keywordPattern})\\s*[:\\-–]?\\s*(\\d+(?:[.,]\\d+)?)\\s*(m(?:in(?:utes?|it)?|nt|enit)?|dtk|detik|s(?:ec)?)\\b(?:\\s*(?:di|in|@)?\\s*\\(?\\s*(?:zone|zona|z)\\s*([1-5])(?:\\s*[-–/]\\s*(?:zone|zona|z)?\\s*([1-5]))?\\s*\\)?)?`,
    'i',
  );
  const m1 = durFirst.exec(text);
  if (m1) {
    const durationSec = toDurationSec(m1[1], m1[2]);
    const z2 = m1[4] ? (Number(m1[4]) as HrZoneNumber) : undefined;
    const z1 = m1[3] ? (Number(m1[3]) as HrZoneNumber) : undefined;
    if (durationSec > 0) return { durationSec, ...(z2 ?? z1 ? { zone: z2 ?? z1 } : {}) };
  }

  const zoneFirst = new RegExp(
    `(?:^|[^a-z0-9])(?:${keywordPattern})\\s*[:\\-–]?\\s*(?:zone|zona|z)\\s*([1-5])(?:\\s*[-–/]\\s*(?:zone|zona|z)?\\s*([1-5]))?\\s+(\\d+(?:[.,]\\d+)?)\\s*(m(?:in(?:utes?|it)?|nt|enit)?|dtk|detik|s(?:ec)?)\\b`,
    'i',
  );
  const m2 = zoneFirst.exec(text);
  if (m2) {
    const durationSec = toDurationSec(m2[3], m2[4]);
    const z2 = m2[2] ? (Number(m2[2]) as HrZoneNumber) : undefined;
    const z1 = m2[1] ? (Number(m2[1]) as HrZoneNumber) : undefined;
    if (durationSec > 0) return { durationSec, ...(z2 ?? z1 ? { zone: z2 ?? z1 } : {}) };
  }

  return null;
}

/** Pindai `notes` untuk pola Warm Up (`WU 8m Z2`, `Pemanasan 10m`) dan Cool Down (`CD 4m`, `pendinginan 8m`). */
export function extractWarmupCooldownFromNotes(notes?: string | null): ParsedWarmupCooldown {
  if (!notes || !notes.trim()) return {};
  const wu = parsePhaseCue(notes, 'wu|warm[\\s-]?up|pemanasan');
  const cd = parsePhaseCue(notes, 'cd|cool[\\s-]?down|pendinginan');
  return {
    ...(wu ? { warmupSec: wu.durationSec, ...(wu.zone ? { warmupZone: wu.zone } : {}) } : {}),
    ...(cd ? { cooldownSec: cd.durationSec, ...(cd.zone ? { cooldownZone: cd.zone } : {}) } : {}),
  };
}

/**
 * Deteksi interval pendek (<= 90 dtk) yang target HR-nya berada di perbatasan Z4 dan Z5
 * (mis. 168–182 bpm saat Z4=165–178 & Z5=178–191) agar tidak dipaksa mengejar Z5 penuh.
 */
export function isBorderlineZ4Z5ShortInterval(
  day: Pick<CustomDaySession, 'sessionType' | 'title' | 'workSec' | 'targetHrMin' | 'targetHrMax'>,
  maxHr?: number | null,
  restingHr?: number | null,
): boolean {
  if (day.sessionType !== 'quality_8020' && day.sessionType !== 'tempo') return false;
  if (day.workSec == null || day.workSec <= 0 || day.workSec > 90) return false;

  const hasZ4Z5Title = /(?:zone|zona|z)\s*4\s*[-–/]\s*(?:zone|zona|z)?\s*5\b/i.test(day.title);
  if (day.targetHrMin == null || day.targetHrMax == null) {
    return hasZ4Z5Title;
  }

  const safeMax = maxHr != null && Number.isFinite(maxHr) && maxHr > 0 ? maxHr : 191;
  const safeRhr = restingHr !== undefined ? restingHr : null;
  const [z4Lo, z4Hi] = getZoneBpm(4, safeMax, safeRhr);
  const [z5Lo, z5Hi] = getZoneBpm(5, safeMax, safeRhr);

  const spansBorder =
    day.targetHrMin >= z4Lo - 5 &&
    day.targetHrMin < z5Lo &&
    day.targetHrMax > z4Hi &&
    day.targetHrMax <= z5Hi;

  return spansBorder || hasZ4Z5Title;
}

export function resolveBorderlineZ4Z5Range(
  day: Pick<CustomDaySession, 'targetHrMin' | 'targetHrMax'>,
  maxHr?: number | null,
  restingHr?: number | null,
): [number, number] {
  if (day.targetHrMin != null && day.targetHrMax != null) {
    return [day.targetHrMin, day.targetHrMax];
  }
  const safeMax = maxHr != null && Number.isFinite(maxHr) && maxHr > 0 ? maxHr : 191;
  const safeRhr = restingHr !== undefined ? restingHr : null;
  const [z4Lo] = getZoneBpm(4, safeMax, safeRhr);
  const [z5Lo, z5Hi] = getZoneBpm(5, safeMax, safeRhr);
  return [z4Lo, Math.round((z5Lo + z5Hi) / 2)];
}

export function customDayToWorkoutBlocks(
  day: CustomDaySession,
  idPrefix: string,
  preferHrZone = false,
  maxHr?: number | null,
  restingHr?: number | null,
): WorkoutBlock[] {
  if (day.sessionType === 'rest') return [];
  const resolvedZone = resolveCustomDayHrZone(day);
  const borderlineZ4Z5 = isBorderlineZ4Z5ShortInterval(day, maxHr, restingHr);
  const useHrZone =
    !borderlineZ4Z5 &&
    (preferHrZone || day.hrZone != null || day.targetHrMin == null || day.targetHrMax == null);
  const hr: [number, number] | undefined = borderlineZ4Z5
    ? resolveBorderlineZ4Z5Range(day, maxHr, restingHr)
    : !useHrZone && day.targetHrMin != null && day.targetHrMax != null
      ? [day.targetHrMin, day.targetHrMax]
      : undefined;
  const pace: [number, number] | undefined =
    day.targetPaceMinSecPerKm != null && day.targetPaceMaxSecPerKm != null
      ? [day.targetPaceMinSecPerKm, day.targetPaceMaxSecPerKm]
      : undefined;
  const targetType: SingleStep['targetType'] = borderlineZ4Z5
    ? 'custom_hr'
    : useHrZone
      ? 'hr_zone'
      : hr
        ? 'custom_hr'
        : pace
          ? 'pace'
          : 'hr_zone';

  const parsedNotes = extractWarmupCooldownFromNotes(day.notes);
  const explicitWuSec = day.warmupSec ?? parsedNotes.warmupSec;
  const explicitWuZone = day.warmupZone ?? parsedNotes.warmupZone;
  const explicitCdSec = day.cooldownSec ?? parsedNotes.cooldownSec;
  const explicitCdZone = day.cooldownZone ?? parsedNotes.cooldownZone;
  const hasExplicitWuCd = explicitWuSec != null || explicitCdSec != null;

  const isHighIntensity =
    day.sessionType === 'quality_8020' || day.sessionType === 'tempo' || resolvedZone >= 3;

  // Pola khusus: Easy Z2 + Strides (memisahkan fase Easy Z2 & blok Stride dengan ignoreHr: true)
  if (day.sessionPattern === 'easy_strides') {
    const strideReps = day.repeatCount && day.repeatCount >= 2 ? day.repeatCount : 4;
    const strideSec = day.workSec && day.workSec >= 10 && day.workSec <= 30 ? day.workSec : 18;
    const recoverSec = day.recoverSec && day.recoverSec >= 45 ? day.recoverSec : 75;
    const repeatTotalSec = strideReps * (strideSec + recoverSec);
    const totalSec = day.durationMin != null ? day.durationMin * 60 : 1800 + repeatTotalSec;
    const easySec = Math.max(600, totalSec - repeatTotalSec);
    const easyCad: [number, number] | undefined = day.targetCadenceSpm
      ? [Math.max(145, day.targetCadenceSpm[0] - 12), Math.max(150, day.targetCadenceSpm[1] - 16)]
      : undefined;
    const stridePace: [number, number] | undefined = pace
      ? [Math.max(150, Math.round(pace[0] * 0.62)), Math.max(160, Math.round(pace[0] * 0.72))]
      : undefined;
    const recoverPace: [number, number] | undefined = pace
      ? [Math.round(pace[1] * 1.25), Math.round(pace[1] * 1.45)]
      : undefined;

    const blocks: WorkoutBlock[] = [
      {
        id: `${idPrefix}-easy`,
        type: 'step',
        kind: 'run',
        durationType: 'time',
        durationValue: easySec,
        targetType: useHrZone ? 'hr_zone' : hr ? 'custom_hr' : 'hr_zone',
        ...(useHrZone || !hr ? { hrZone: 2 } : { hrRange: hr }),
        ...(pace ? { paceRange: pace } : {}),
        ...(easyCad ? { cadenceRange: easyCad } : {}),
        rpeRange: [2, 4],
        instruction: 'Fase Easy Z2: napas santai & ritme stabil sebelum strides.',
      },
      {
        id: `${idPrefix}-strides-rep`,
        type: 'repeat',
        count: strideReps,
        steps: [
          {
            id: `${idPrefix}-stride`,
            type: 'step',
            kind: 'run',
            durationType: 'time',
            durationValue: strideSec,
            targetType: 'none',
            ignoreHr: true,
            ...(stridePace ? { paceRange: stridePace } : {}),
            ...(day.targetCadenceSpm ? { cadenceRange: day.targetCadenceSpm } : {}),
            rpeRange: day.targetRpe ?? [7, 8],
            instruction: 'Stride ~80–100 m (85–90%, bukan sprint). HR diabaikan, fokus form & dorongan pinggul.',
          },
          {
            id: `${idPrefix}-stride-rec`,
            type: 'step',
            kind: 'recover',
            durationType: 'time',
            durationValue: recoverSec,
            targetType: 'hr_zone',
            hrZone: 1,
            ...(recoverPace ? { paceRange: recoverPace } : {}),
            instruction: 'Pulih penuh jalan/jog sangat ringan (60–90 dtk) sebelum stride berikutnya.',
          },
        ],
      },
    ];
    return normalizeStructuredSteps(blocks) ?? [];
  }

  // Pola khusus: Strides berdiri/terpisah (tanpa fase Easy panjang)
  if (day.sessionPattern === 'strides') {
    const strideReps = day.repeatCount && day.repeatCount >= 2 ? day.repeatCount : 4;
    const strideSec = day.workSec && day.workSec >= 10 && day.workSec <= 30 ? day.workSec : 18;
    const recoverSec = day.recoverSec && day.recoverSec >= 45 ? day.recoverSec : 75;
    const blocks: WorkoutBlock[] = [
      {
        id: `${idPrefix}-wu`,
        type: 'step',
        kind: 'warmup',
        durationType: 'time',
        durationValue: explicitWuSec ?? 480,
        targetType: 'hr_zone',
        hrZone: explicitWuZone ?? 2,
        ...(pace ? { paceRange: pace } : {}),
        rpeRange: [2, 3],
        instruction: 'Pemanasan jog santai Z2 sebelum akselerasi strides.',
      },
      {
        id: `${idPrefix}-strides-rep`,
        type: 'repeat',
        count: strideReps,
        steps: [
          {
            id: `${idPrefix}-stride`,
            type: 'step',
            kind: 'run',
            durationType: 'time',
            durationValue: strideSec,
            targetType: 'none',
            ignoreHr: true,
            ...(day.targetCadenceSpm ? { cadenceRange: day.targetCadenceSpm } : {}),
            rpeRange: day.targetRpe ?? [7, 8],
            instruction: 'Akselerasi halus 85–90% (bukan sprint). HR diabaikan.',
          },
          {
            id: `${idPrefix}-stride-rec`,
            type: 'step',
            kind: 'recover',
            durationType: 'time',
            durationValue: recoverSec,
            targetType: 'hr_zone',
            hrZone: 1,
            instruction: 'Pemulihan penuh jalan/jog ringan hingga napas lega.',
          },
        ],
      },
    ];
    return normalizeStructuredSteps(blocks) ?? [];
  }

  const hasRepeat =
    day.repeatCount != null &&
    day.repeatCount > 1 &&
    (day.sessionType === 'easy_z2' ||
      day.sessionType === 'long_run' ||
      day.sessionType === 'run_walk' ||
      day.sessionType === 'quality_8020' ||
      day.sessionType === 'tempo');

  if (hasRepeat) {
    const workSec = day.workSec ?? (day.sessionType === 'tempo' ? 480 : 90);
    const recSec = day.recoverSec ?? 120;
    const isEasyRunWalk = day.sessionType === 'easy_z2' || day.sessionType === 'long_run';
    const repeatTotalSec = day.repeatCount! * (workSec + recSec);
    const remainingSec = day.durationMin != null ? day.durationMin * 60 - repeatTotalSec : null;

    const includeWarmCooldown =
      hasExplicitWuCd ||
      !isEasyRunWalk ||
      (remainingSec != null && remainingSec >= 240);

    const isHighZoneInterval = resolvedZone >= 4 || borderlineZ4Z5;
    let recoverTargetStep: SingleStep;
    if (isHighZoneInterval) {
      const hasValidMax = maxHr != null && Number.isFinite(maxHr) && maxHr > 0;
      const [z1Lo] = hasValidMax ? getZoneBpm(1, maxHr, restingHr ?? null) : [0];
      const [, z2Hi] = hasValidMax ? getZoneBpm(2, maxHr, restingHr ?? null) : [0, 0];
      recoverTargetStep = {
        id: `${idPrefix}-r`,
        type: 'step',
        kind: 'recover',
        durationType: 'time',
        durationValue: recSec,
        targetType: hasValidMax ? 'custom_hr' : 'hr_zone',
        ...(hasValidMax ? { hrRange: [z1Lo, z2Hi] } : { hrZone: 2 }),
        note: 'Jalan aktif Z1–Z2 (tanpa alarm HR ketat di 30 dtk awal saat HR turun).',
      };
    } else {
      recoverTargetStep = {
        id: `${idPrefix}-r`,
        type: 'step',
        kind: 'recover',
        durationType: 'time',
        durationValue: recSec,
        targetType: 'hr_zone',
        hrZone: 1,
      };
    }

    const workInstruction =
      day.sessionPattern === 'cadence'
        ? 'Langkah pendek cepat tepat di bawah tubuh, jaga ritme ringan & rileks.'
        : day.sessionPattern === 'vo2max'
          ? 'Rep 1 terkontrol; abaikan HR di rep 1 (fokus pace & RPE 8–9).'
          : day.sessionPattern === 'tempo'
            ? 'Ritme comfortably hard, napas ritmis & terkendali.'
            : day.sessionPattern === 'race_pace'
              ? 'Kunci split stabil di kecepatan target lomba.'
              : undefined;
    const recoverPaceForStep: [number, number] | undefined =
      day.sessionPattern === 'cadence' && pace
        ? pace
        : pace
          ? [Math.round(pace[1] * 1.25), Math.round(pace[1] * 1.45)]
          : undefined;
    const workStepTargetType: SingleStep['targetType'] =
      day.ignoreHr === true
        ? 'none'
        : day.sessionPattern === 'cadence' && pace
          ? 'hr_zone'
          : targetType;

    const repeatBlock: WorkoutBlock = {
      id: `${idPrefix}-rep`,
      type: 'repeat',
      count: day.repeatCount!,
      steps: [
        {
          id: `${idPrefix}-w`,
          type: 'step',
          kind: 'run',
          durationType: 'time',
          durationValue: workSec,
          targetType: workStepTargetType,
          ...(workStepTargetType === 'hr_zone' ? { hrZone: resolvedZone } : {}),
          ...(workStepTargetType !== 'none' && hr ? { hrRange: hr } : {}),
          ...(pace ? { paceRange: pace } : {}),
          ...(day.targetCadenceSpm ? { cadenceRange: day.targetCadenceSpm } : {}),
          ...(day.targetRpe ? { rpeRange: day.targetRpe } : {}),
          ...(day.ignoreHr === true ? { ignoreHr: true } : {}),
          ...(workInstruction ? { instruction: workInstruction } : {}),
        },
        {
          ...recoverTargetStep,
          ...(recoverPaceForStep ? { paceRange: recoverPaceForStep } : {}),
          ...(day.sessionPattern === 'cadence'
            ? { instruction: 'Jeda easy santai agar siap mengulang irama kadens berikutnya.' }
            : {}),
        },
      ],
    };

    if (!includeWarmCooldown) {
      return normalizeStructuredSteps([repeatBlock]) ?? [];
    }

    let wuSec: number;
    let wuZone: HrZoneNumber;
    let cdSec: number;
    let cdZone: HrZoneNumber;

    if (isHighIntensity) {
      cdSec = explicitCdSec ?? 300;
      cdZone = explicitCdZone ?? 1;
      if (explicitWuSec != null) {
        wuSec = explicitWuSec;
      } else if (remainingSec != null && remainingSec < 900) {
        wuSec = Math.min(600, Math.max(480, remainingSec - cdSec));
      } else {
        wuSec = 600;
      }
      wuZone = explicitWuZone ?? 2;
    } else {
      wuSec = explicitWuSec ?? 300;
      wuZone = explicitWuZone ?? (day.sessionType === 'run_walk' ? 1 : 2);
      if (explicitCdSec != null) {
        cdSec = explicitCdSec;
      } else if (remainingSec != null) {
        const afterWu = remainingSec - wuSec;
        cdSec = afterWu >= 270 ? 300 : afterWu >= 210 ? 240 : 180;
      } else {
        cdSec = 300;
      }
      cdZone = explicitCdZone ?? 1;
    }

    const wuCdPace: [number, number] | undefined = pace
      ? day.sessionPattern === 'vo2max'
        ? [Math.round(pace[0] * 1.28), Math.round(pace[1] * 1.38)]
        : day.sessionPattern === 'tempo'
          ? [Math.round(pace[0] * 1.14), Math.round(pace[1] * 1.22)]
          : day.sessionPattern === 'race_pace'
            ? [Math.round(pace[0] * 1.18), Math.round(pace[1] * 1.28)]
            : day.sessionPattern === 'cadence'
              ? pace
              : undefined
      : undefined;

    const blocks: WorkoutBlock[] = [
      {
        id: `${idPrefix}-wu`,
        type: 'step',
        kind: 'warmup',
        durationType: 'time',
        durationValue: wuSec,
        targetType: 'hr_zone',
        hrZone: wuZone,
        ...(wuCdPace ? { paceRange: wuCdPace } : {}),
        ...(day.sessionPattern ? { rpeRange: [2, 3] as [number, number] } : {}),
      },
      repeatBlock,
      {
        id: `${idPrefix}-cd`,
        type: 'step',
        kind: 'cooldown',
        durationType: 'time',
        durationValue: cdSec,
        targetType: 'hr_zone',
        hrZone: cdZone,
        ...(wuCdPace ? { paceRange: wuCdPace } : {}),
        ...(day.sessionPattern ? { rpeRange: [1, 2] as [number, number] } : {}),
      },
    ];
    return normalizeStructuredSteps(blocks) ?? [];
  }

  const shouldWrapContinuousHighIntensity =
    isHighIntensity && day.durationMin != null && day.durationMin >= 30;
  if (hasExplicitWuCd || shouldWrapContinuousHighIntensity) {
    const wuSec = explicitWuSec ?? (isHighIntensity ? 600 : 300);
    const wuZone: HrZoneNumber = explicitWuZone ?? (isHighIntensity ? 2 : 1);
    const cdSec = explicitCdSec ?? 300;
    const cdZone: HrZoneNumber = explicitCdZone ?? 1;
    const includeWu = explicitWuSec != null || shouldWrapContinuousHighIntensity;
    const includeCd = explicitCdSec != null || shouldWrapContinuousHighIntensity;

    const totalSec = day.durationMin != null ? day.durationMin * 60 : null;
    const overhead = (includeWu ? wuSec : 0) + (includeCd ? cdSec : 0);
    const mainTimeSec =
      totalSec != null
        ? totalSec - overhead >= 300
          ? totalSec - overhead
          : totalSec
        : null;

    const blocks: WorkoutBlock[] = [];
    if (includeWu) {
      blocks.push({
        id: `${idPrefix}-wu`,
        type: 'step',
        kind: 'warmup',
        durationType: 'time',
        durationValue: wuSec,
        targetType: 'hr_zone',
        hrZone: wuZone,
      });
    }
    blocks.push({
      id: `${idPrefix}-main`,
      type: 'step',
      kind: day.sessionType === 'recovery' ? 'recover' : 'run',
      durationType: mainTimeSec != null ? 'time' : 'distance',
      durationValue: mainTimeSec != null ? mainTimeSec : Math.round((day.distanceKm ?? 4) * 1000),
      targetType,
      ...(targetType === 'hr_zone' ? { hrZone: resolvedZone } : {}),
      ...(hr ? { hrRange: hr } : {}),
      ...(pace ? { paceRange: pace } : {}),
      ...(day.notes ? { note: day.notes } : {}),
    });
    if (includeCd) {
      blocks.push({
        id: `${idPrefix}-cd`,
        type: 'step',
        kind: 'cooldown',
        durationType: 'time',
        durationValue: cdSec,
        targetType: 'hr_zone',
        hrZone: cdZone,
      });
    }
    return normalizeStructuredSteps(blocks) ?? [];
  }

  const singleInstruction =
    day.sessionPattern === 'checkpoint_tt'
      ? day.checkpointContinuous
        ? 'Rekam blok inti terpisah dari WU/CD agar lolos validasi ±10%.'
        : 'Pace rata & terkontrol sesuai proyeksi Riegel.'
      : day.sessionPattern === 'dress_rehearsal'
        ? 'Simulasi perlengkapan & ritme lomba dengan cadangan tenaga.'
        : day.sessionPattern === 'race'
          ? 'Start konservatif, jaga split stabil, dorong di 20% akhir.'
          : day.sessionPattern === 'long'
            ? (day.durationMin != null && day.durationMin >= 40
              ? 'Jaga HR stabil Z2 & minum rutin tiap 15–20 menit.'
              : 'Lari panjang santai Z2, langkah rileks.')
            : day.sessionPattern === 'recovery'
              ? 'Sangat ringan di Z1, selingi jalan bila HR naik.'
              : undefined;

  const single: SingleStep = {
    id: `${idPrefix}-main`,
    type: 'step',
    kind: day.sessionType === 'recovery' ? 'recover' : 'run',
    durationType: day.durationMin != null ? 'time' : 'distance',
    durationValue: day.durationMin != null ? day.durationMin * 60 : Math.round((day.distanceKm ?? 4) * 1000),
    targetType: day.ignoreHr === true ? 'none' : targetType,
    ...(day.ignoreHr !== true && targetType === 'hr_zone' ? { hrZone: resolvedZone } : {}),
    ...(day.ignoreHr !== true && hr ? { hrRange: hr } : {}),
    ...(pace ? { paceRange: pace } : {}),
    ...(day.targetCadenceSpm ? { cadenceRange: day.targetCadenceSpm } : {}),
    ...(day.targetRpe ? { rpeRange: day.targetRpe } : {}),
    ...(day.ignoreHr === true ? { ignoreHr: true } : {}),
    ...(singleInstruction ? { instruction: singleInstruction } : {}),
    ...(day.notes ? { note: day.notes } : {}),
  };
  return normalizeStructuredSteps([single]) ?? [];
}
