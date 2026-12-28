// Penyusun narasi murni untuk halaman Analitik LAJU (tanpa React/DOM/I/O).
import { DAY_MS } from '../core/math.ts';
import { fmtPace } from '../format.ts';
import { ACWR_SWEET_SPOT_MAX } from '../thresholds.ts';
import {
  H2H_CADENCE_BAD_THRESHOLD_SPM,
  H2H_CADENCE_GOOD_THRESHOLD_SPM,
  H2H_EF_BAD_THRESHOLD_PCT,
  H2H_EF_GOOD_THRESHOLD_PCT,
  H2H_HR_BAD_THRESHOLD_BPM,
  H2H_HR_GOOD_THRESHOLD_BPM,
  H2H_PACE_BAD_THRESHOLD_SEC,
  H2H_PACE_GOOD_THRESHOLD_SEC,
  type ActiveTargetProjection,
  type DevelopmentStatus30d,
  type HeadToHeadComparison,
  type HeadToHeadMetricRow,
} from './progressionStats.ts';

export type NarrativeHighlightKind = 'good' | 'watch' | 'next';

export interface NarrativeHighlight {
  kind: NarrativeHighlightKind;
  label?: string;
  text: string;
}

export interface AnalyticsNarrativeInput {
  status30d: DevelopmentStatus30d;
  headToHead: HeadToHeadComparison;
  activeTarget: ActiveTargetProjection;
  now?: number;
}

export interface AnalyticsNarrative {
  headline: string;
  highlights: NarrativeHighlight[];
  targetWarning: string | null;
}

type HeadlineMetricKey = 'acwr' | 'ef' | 'easyPace' | 'hr' | 'cadence';

const DEFAULT_PREDICTION_WINDOW_DAYS = 42;

const isFiniteNum = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

const fmtDec = (n: number, digits = 1): string =>
  n.toFixed(digits).replace('.', ',');

const fmtSignedSecPerKm = (deltaSec: number): string => {
  const rounded = Math.round(deltaSec);
  return `${rounded > 0 ? '+' : ''}${rounded} dtk/km`;
};

const formatAcwrAboveLimit = (acwr: number, limit: number): string => {
  const limitLabel = fmtDec(limit, 2);
  if (Number(acwr.toFixed(2)) <= limit) {
    return `sedikit di atas batas ${limitLabel} (ACWR ${fmtDec(acwr, 3)})`;
  }
  return `ACWR ${fmtDec(acwr, 2)}, di atas batas ${limitLabel}`;
};

const isCleanDisplay = (val: string | null | undefined): val is string => {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed || trimmed === '–' || trimmed === '—' || trimmed === '-') return false;
  return !/\b(null|undefined|NaN)\b/i.test(trimmed);
};

function getNumericDelta(row: HeadToHeadMetricRow | null): number | null {
  if (!row || !isFiniteNum(row.deltaValue)) return null;
  return row.deltaValue;
}

function getH2HRow(
  headToHead: HeadToHeadComparison,
  id: HeadToHeadMetricRow['id'],
): HeadToHeadMetricRow | null {
  if (!headToHead.available || !Array.isArray(headToHead.rows)) return null;
  return headToHead.rows.find((row) => row.id === id) ?? null;
}

export interface ParsedH2HDeltas {
  paceSecDelta: number | null;
  hrBpmDelta: number | null;
  efPctDelta: number | null;
  cadenceSpmDelta: number | null;
}

/** Helper tunggal pembacaan delta numerik H2H (tanpa regex/string parsing dari teks tampilan). */
export function parseHeadToHeadDeltas(headToHead: HeadToHeadComparison): ParsedH2HDeltas {
  if (!headToHead.available || !Array.isArray(headToHead.rows)) {
    return {
      paceSecDelta: null,
      hrBpmDelta: null,
      efPctDelta: null,
      cadenceSpmDelta: null,
    };
  }
  return {
    paceSecDelta: getNumericDelta(getH2HRow(headToHead, 'pace')),
    hrBpmDelta: getNumericDelta(getH2HRow(headToHead, 'hr')),
    efPctDelta: getNumericDelta(getH2HRow(headToHead, 'ef')),
    cadenceSpmDelta: getNumericDelta(getH2HRow(headToHead, 'cadence_step')),
  };
}

interface H2HMetricPhrase {
  metric: 'pace' | 'hr' | 'ef' | 'cadence';
  shortName: string;
  phrase: string;
}

function extractH2HDeltaPhrases(
  headToHead: HeadToHeadComparison,
  toneFilter: 'good' | 'bad',
): H2HMetricPhrase[] {
  if (!headToHead.available) return [];
  const items: H2HMetricPhrase[] = [];

  const paceRow = getH2HRow(headToHead, 'pace');
  if (paceRow && paceRow.tone === toneFilter) {
    const val = getNumericDelta(paceRow);
    if (val != null) {
      const rounded = Math.round(val);
      if (toneFilter === 'good' && rounded <= H2H_PACE_GOOD_THRESHOLD_SEC) {
        items.push({
          metric: 'pace',
          shortName: 'pace',
          phrase: `pace lebih cepat ${Math.abs(rounded)} dtk/km`,
        });
      } else if (toneFilter === 'bad' && rounded >= H2H_PACE_BAD_THRESHOLD_SEC) {
        items.push({
          metric: 'pace',
          shortName: 'pace',
          phrase: `pace lebih lambat +${rounded} dtk/km`,
        });
      }
    }
  }

  const hrRow = getH2HRow(headToHead, 'hr');
  if (hrRow && hrRow.tone === toneFilter) {
    const val = getNumericDelta(hrRow);
    if (val != null) {
      const rounded = Math.round(val);
      if (toneFilter === 'good' && rounded <= H2H_HR_GOOD_THRESHOLD_BPM) {
        items.push({
          metric: 'hr',
          shortName: 'HR',
          phrase: `HR lebih rendah ${Math.abs(rounded)} bpm`,
        });
      } else if (toneFilter === 'bad' && rounded >= H2H_HR_BAD_THRESHOLD_BPM) {
        items.push({
          metric: 'hr',
          shortName: 'HR',
          phrase: `HR lebih tinggi +${rounded} bpm`,
        });
      }
    }
  }

  const efRow = getH2HRow(headToHead, 'ef');
  if (efRow && efRow.tone === toneFilter) {
    const val = getNumericDelta(efRow);
    if (val != null) {
      if (toneFilter === 'good' && val >= H2H_EF_GOOD_THRESHOLD_PCT) {
        items.push({
          metric: 'ef',
          shortName: 'EF',
          phrase: `EF naik +${fmtDec(val, 1)}%`,
        });
      } else if (toneFilter === 'bad' && val <= H2H_EF_BAD_THRESHOLD_PCT) {
        items.push({
          metric: 'ef',
          shortName: 'EF',
          phrase: `EF turun ${fmtDec(Math.abs(val), 1)}%`,
        });
      }
    }
  }

  const cadRow = getH2HRow(headToHead, 'cadence_step');
  if (cadRow && cadRow.tone === toneFilter) {
    const val = getNumericDelta(cadRow);
    if (val != null) {
      const rounded = Math.round(val);
      if (toneFilter === 'good' && rounded >= H2H_CADENCE_GOOD_THRESHOLD_SPM) {
        items.push({
          metric: 'cadence',
          shortName: 'kadens',
          phrase: `kadens naik +${rounded} spm`,
        });
      } else if (toneFilter === 'bad' && rounded <= H2H_CADENCE_BAD_THRESHOLD_SPM) {
        items.push({
          metric: 'cadence',
          shortName: 'kadens',
          phrase: `kadens turun ${Math.abs(rounded)} spm`,
        });
      }
    }
  }

  return items;
}

function joinId(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  if (parts.length === 2) return `${parts[0]} dan ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')}, dan ${parts[parts.length - 1]}`;
}

function buildTargetWarning(
  activeTarget: ActiveTargetProjection,
  status30d: DevelopmentStatus30d,
  now: number,
): string | null {
  if (!activeTarget.hasTarget || !activeTarget.hasData || !isFiniteNum(activeTarget.estimatedSec)) {
    return null;
  }

  const reasons: string[] = [];

  if (isFiniteNum(activeTarget.basisDateMs) && isFiniteNum(now)) {
    const ageDays = Math.max(0, Math.round((now - activeTarget.basisDateMs) / DAY_MS));
    const windowDays =
      isFiniteNum(activeTarget.windowDays) && activeTarget.windowDays > 0
        ? Math.round(activeTarget.windowDays)
        : DEFAULT_PREDICTION_WINDOW_DAYS;
    if (ageDays > windowDays) {
      reasons.push(
        `estimasi memakai sesi acuan ${ageDays} hari lalu (di luar jendela ${windowDays} hari)`,
      );
    }
  }

  if (
    isFiniteNum(activeTarget.estimatedPaceSecPerKm) &&
    activeTarget.estimatedPaceSecPerKm > 0 &&
    isFiniteNum(status30d.easyPace.currentSec) &&
    status30d.easyPace.currentSec > 0 &&
    activeTarget.estimatedPaceSecPerKm > status30d.easyPace.currentSec
  ) {
    const estPaceLabel = fmtPace(activeTarget.estimatedPaceSecPerKm);
    const easyPaceLabel = fmtPace(status30d.easyPace.currentSec);
    reasons.push(
      `pace estimasi (${estPaceLabel}/km) lebih lambat dari rata-rata lari santai terbaru (${easyPaceLabel}/km)`,
    );
  }

  if (reasons.length === 0) return null;

  const combined = joinId(reasons);
  const capitalized = combined.charAt(0).toUpperCase() + combined.slice(1);
  return `${capitalized} — catat sesi lari baru yang mewakili kondisi terkini agar proyeksi lebih akurat.`;
}

function sanitizeText(text: string): string {
  return text
    .replace(/(?:^|\s)\u2013(?=\s|$)/g, ' ')
    .replace(/\b(null|undefined|NaN)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function buildAnalyticsNarrative({
  status30d,
  headToHead,
  activeTarget,
  now = Date.now(),
}: AnalyticsNarrativeInput): AnalyticsNarrative {
  const usedInHeadline = new Set<HeadlineMetricKey>();
  const acwr = isFiniteNum(status30d.ewmaAcwr) ? status30d.ewmaAcwr : null;
  const acwrLimitLabel = fmtDec(ACWR_SWEET_SPOT_MAX, 2);
  const efDelta = isFiniteNum(status30d.aerobicEf.deltaPct) ? status30d.aerobicEf.deltaPct : null;
  const easyPaceDelta = isFiniteNum(status30d.easyPace.deltaSec) ? status30d.easyPace.deltaSec : null;
  const hrDelta = isFiniteNum(status30d.aerobicEf.hrDeltaBpm) ? status30d.aerobicEf.hrDeltaBpm : null;
  const cadCurrent = isFiniteNum(status30d.cadence.currentSpm) ? Math.round(status30d.cadence.currentSpm) : null;
  const cadPrev = isFiniteNum(status30d.cadence.previousSpm) && status30d.cadence.previousSpm > 0
    ? Math.round(status30d.cadence.previousSpm)
    : null;
  const cadDelta = isFiniteNum(status30d.cadence.deltaSpm) ? Math.round(status30d.cadence.deltaSpm) : null;

  let headline: string;

  if (!status30d.hasData || status30d.badge === 'Data Awal') {
    headline =
      'Data latihan awal belum cukup untuk membaca tren dua minggu. Catat sesi lari secara rutin agar analisis mulai terbentuk.';
  } else if (status30d.badge === 'Beban Terlalu Cepat') {
    // Aturan ketat: headline untuk Beban Terlalu Cepat tidak boleh memuat kabar baik.
    if (acwr != null) {
      usedInHeadline.add('acwr');
      headline = `Beban latihan melonjak terlalu cepat (${formatAcwrAboveLimit(acwr, ACWR_SWEET_SPOT_MAX)}). Prioritaskan pemulihan sebelum menambah intensitas.`;
    } else {
      headline =
        'Beban latihan melonjak terlalu cepat dalam 7 hari terakhir. Prioritaskan pemulihan sebelum menambah intensitas.';
    }
  } else if (status30d.badge === 'Butuh Pemulihan') {
    const parts: string[] = [];
    if (efDelta != null && efDelta <= H2H_EF_BAD_THRESHOLD_PCT) {
      usedInHeadline.add('ef');
      parts.push(`EF turun ${fmtDec(Math.abs(efDelta), 1)}%`);
    }
    if (easyPaceDelta != null && Math.round(easyPaceDelta) >= H2H_PACE_BAD_THRESHOLD_SEC) {
      usedInHeadline.add('easyPace');
      parts.push(`pace santai melambat ${fmtSignedSecPerKm(easyPaceDelta)}`);
    }
    if (
      hrDelta != null &&
      Math.round(hrDelta) >= H2H_HR_BAD_THRESHOLD_BPM &&
      (Math.round(hrDelta) >= 5 || !usedInHeadline.has('easyPace'))
    ) {
      usedInHeadline.add('hr');
      parts.push(`rata-rata HR naik +${Math.round(hrDelta)} bpm`);
    }

    headline =
      parts.length > 0
        ? `Tubuh menunjukkan tanda butuh pemulihan: ${joinId(parts)} dalam 2 minggu terakhir.`
        : 'Tubuh menunjukkan tanda butuh pemulihan. Kurangi intensitas sementara agar kebugaran kembali segar.';
  } else if (status30d.badge === 'Berkembang Positif') {
    const parts: string[] = [];
    if (efDelta != null && efDelta >= H2H_EF_GOOD_THRESHOLD_PCT) {
      usedInHeadline.add('ef');
      parts.push(`EF naik +${fmtDec(efDelta, 1)}%`);
    }
    if (easyPaceDelta != null && easyPaceDelta <= -4) {
      usedInHeadline.add('easyPace');
      parts.push(`pace santai lebih cepat ${Math.round(Math.abs(easyPaceDelta))} dtk/km`);
    }
    if (parts.length === 0 && cadDelta != null && cadDelta >= 3) {
      usedInHeadline.add('cadence');
      parts.push(`kadens meningkat +${cadDelta} spm`);
    }

    headline =
      parts.length > 0
        ? `Perkembangan positif: ${joinId(parts)} dibanding 2 minggu sebelumnya.`
        : 'Perkembangan bergerak positif dengan respons latihan yang terjaga.';
  } else {
    // Adaptasi Stabil
    if (status30d.runsCurrent14Count === 0 && status30d.runsPrev14Count > 0) {
      headline =
        'Belum ada sesi lari dalam 14 hari terakhir. Mulai kembali dengan lari santai ringan agar perbandingan dua minggu kembali aktif.';
    } else if (status30d.runsPrev14Count === 0) {
      const snap: string[] = [];
      if (isFiniteNum(status30d.easyPace.currentSec) && status30d.easyPace.currentSec > 0) {
        usedInHeadline.add('easyPace');
        snap.push(`pace santai ${fmtPace(status30d.easyPace.currentSec)}/km`);
      }
      if (isFiniteNum(status30d.aerobicEf.currentEf) && status30d.aerobicEf.currentEf > 0) {
        usedInHeadline.add('ef');
        snap.push(`EF ${fmtDec(status30d.aerobicEf.currentEf, 2)}`);
      }
      headline =
        snap.length > 0
          ? `Baseline awal mulai terbentuk (${joinId(snap)}). Lanjutkan ritme rutin untuk membuka perbandingan dua minggu.`
          : 'Baseline awal mulai terbentuk. Lanjutkan ritme rutin untuk membuka perbandingan dua minggu.';
    } else if (efDelta != null && Math.abs(efDelta) < 1.5) {
      usedInHeadline.add('ef');
      headline = `Adaptasi stabil dengan perubahan EF ${efDelta >= 0 ? '+' : ''}${fmtDec(efDelta, 1)}% dibanding 2 minggu sebelumnya.`;
    } else {
      headline =
        'Adaptasi berada pada fase stabil dibanding 2 minggu sebelumnya.';
    }
  }

  const highlights: NarrativeHighlight[] = [];
  const h2hTypeLabel = isCleanDisplay(headToHead.workoutTypeLabel)
    ? headToHead.workoutTypeLabel
    : 'sesi sejenis';
  const h2hGoodItems = headToHead.available ? extractH2HDeltaPhrases(headToHead, 'good') : [];
  const h2hBadItems = headToHead.available ? extractH2HDeltaPhrases(headToHead, 'bad') : [];
  const h2hDistNote = (() => {
    if (!headToHead.available || !headToHead.distanceWarning) return null;
    const distRow = getH2HRow(headToHead, 'distance');
    const baseVal = distRow?.baselineValue;
    const latVal = distRow?.latestValue;
    if (isFiniteNum(baseVal) && isFiniteNum(latVal) && baseVal > 0 && latVal > 0) {
      return `jarak berbeda: ${fmtDec(baseVal, 2)} km vs ${fmtDec(latVal, 2)} km`;
    }
    return 'jarak berbeda lebih dari 10%';
  })();
  let h2hDistanceMentioned = false;

  // Sorotan "good" — disembunyikan sepenuhnya saat Beban Terlalu Cepat
  if (status30d.badge !== 'Beban Terlalu Cepat') {
    if (h2hGoodItems.length > 0) {
      const goodPhrases = h2hGoodItems.map((item) => item.phrase);
      const distSuffix = h2hDistNote ? ` (${h2hDistNote})` : '';
      if (h2hDistNote) h2hDistanceMentioned = true;
      if (h2hBadItems.length > 0) {
        highlights.push({
          kind: 'good',
          label: 'Sebagian membaik',
          text: `Head-to-head ${h2hTypeLabel} sebagian membaik: ${joinId(goodPhrases)}${distSuffix}.`,
        });
      } else {
        highlights.push({
          kind: 'good',
          label: 'Membaik',
          text: `Head-to-head ${h2hTypeLabel} membaik: ${joinId(goodPhrases)}${distSuffix}.`,
        });
      }
    } else if (status30d.hasData) {
      const goodParts: string[] = [];
      if (efDelta != null && efDelta >= H2H_EF_GOOD_THRESHOLD_PCT && !usedInHeadline.has('ef')) {
        goodParts.push(`EF naik +${fmtDec(efDelta, 1)}%`);
      }
      if (easyPaceDelta != null && easyPaceDelta <= -4 && !usedInHeadline.has('easyPace')) {
        goodParts.push(`pace santai lebih cepat ${Math.round(Math.abs(easyPaceDelta))} dtk/km`);
      }
      if (hrDelta != null && hrDelta <= H2H_HR_GOOD_THRESHOLD_BPM && !usedInHeadline.has('hr')) {
        goodParts.push(`rata-rata HR lebih hemat ${Math.round(Math.abs(hrDelta))} bpm`);
      }
      if (
        cadPrev != null &&
        cadDelta != null &&
        cadDelta >= 3 &&
        !usedInHeadline.has('cadence')
      ) {
        goodParts.push(`kadens naik +${cadDelta} spm dari rata-rata ${cadPrev} spm`);
      }
      if (goodParts.length > 0) {
        highlights.push({
          kind: 'good',
          label: 'Membaik',
          text: `Sinyal positif lainnya: ${joinId(goodParts)}.`,
        });
      }
    }
  }

  // Sorotan "watch" — metrik agregat dan metrik buruk H2H dipisahkan agar H2H tidak pernah tertutup peringatan lain
  if (status30d.hasData && status30d.badge !== 'Data Awal') {
    const watchParts: string[] = [];
    if (acwr != null && acwr > ACWR_SWEET_SPOT_MAX && !usedInHeadline.has('acwr')) {
      watchParts.push(`beban latihan ${formatAcwrAboveLimit(acwr, ACWR_SWEET_SPOT_MAX)}`);
    }
    if (efDelta != null && efDelta <= H2H_EF_BAD_THRESHOLD_PCT && !usedInHeadline.has('ef')) {
      watchParts.push(`EF turun ${fmtDec(Math.abs(efDelta), 1)}%`);
    }
    if (easyPaceDelta != null && easyPaceDelta >= H2H_PACE_BAD_THRESHOLD_SEC && !usedInHeadline.has('easyPace')) {
      watchParts.push(`pace santai melambat ${fmtSignedSecPerKm(easyPaceDelta)}`);
    }
    if (hrDelta != null && hrDelta >= H2H_HR_BAD_THRESHOLD_BPM && !usedInHeadline.has('hr')) {
      watchParts.push(`rata-rata HR naik +${Math.round(hrDelta)} bpm`);
    }
    if (
      cadPrev != null &&
      cadCurrent != null &&
      cadDelta != null &&
      cadDelta <= H2H_CADENCE_BAD_THRESHOLD_SPM &&
      !usedInHeadline.has('cadence')
    ) {
      watchParts.push(
        `kadens turun ${Math.abs(cadDelta)} spm dibanding rata-rata pribadi sebelumnya (${cadPrev} spm)`,
      );
    }

    if (watchParts.length > 0) {
      highlights.push({
        kind: 'watch',
        text: `Perlu dipantau: ${joinId(watchParts)}.`,
      });
    }

    if (headToHead.available && h2hBadItems.length > 0) {
      const filteredBad = h2hBadItems
        .filter((item) => {
          if (
            usedInHeadline.has('ef') &&
            item.metric === 'ef' &&
            efDelta != null &&
            item.phrase.includes(`${fmtDec(Math.abs(efDelta), 1)}%`)
          ) {
            return false;
          }
          if (
            usedInHeadline.has('easyPace') &&
            item.metric === 'pace' &&
            easyPaceDelta != null &&
            item.phrase.includes(`${Math.round(Math.abs(easyPaceDelta))} dtk/km`)
          ) {
            return false;
          }
          if (
            usedInHeadline.has('hr') &&
            item.metric === 'hr' &&
            hrDelta != null &&
            item.phrase.includes(`${Math.round(Math.abs(hrDelta))} bpm`)
          ) {
            return false;
          }
          if (
            usedInHeadline.has('cadence') &&
            item.metric === 'cadence' &&
            cadDelta != null &&
            item.phrase.includes(`${Math.round(Math.abs(cadDelta))} spm`)
          ) {
            return false;
          }
          return true;
        })
        .map((item) => item.phrase);

      if (filteredBad.length > 0) {
        const distSuffix = h2hDistNote && !h2hDistanceMentioned ? ` (${h2hDistNote})` : '';
        if (distSuffix) h2hDistanceMentioned = true;
        highlights.push({
          kind: 'watch',
          text: `Pada head-to-head ${h2hTypeLabel}, ${joinId(filteredBad)}${distSuffix}.`,
        });
      }
    }

    if (headToHead.available && h2hDistNote && !h2hDistanceMentioned) {
      highlights.push({
        kind: 'watch',
        text: `Pada head-to-head ${h2hTypeLabel}, ${h2hDistNote}.`,
      });
    }
  }

  // Sorotan "next" — selalu 1 langkah konkret berikutnya
  const h2hMissingNote =
    status30d.hasData && status30d.badge !== 'Data Awal' && !headToHead.available
      ? ' Tambahkan satu sesi sejenis berjarak 2 sampai 4 minggu agar perbandingan head-to-head terbuka.'
      : '';

  if (!status30d.hasData || status30d.badge === 'Data Awal') {
    highlights.push({
      kind: 'next',
      text: 'Catat atau impor beberapa sesi lari dalam 2 sampai 4 minggu ke depan agar tren dan perbandingan head-to-head mulai aktif.',
    });
  } else if (status30d.badge === 'Beban Terlalu Cepat') {
    highlights.push({
      kind: 'next',
      text: `Turunkan volume atau pilih Easy Run santai selama 1 sampai 2 hari agar beban kembali di bawah ${acwrLimitLabel}.${h2hMissingNote}`,
    });
  } else if (status30d.badge === 'Butuh Pemulihan') {
    highlights.push({
      kind: 'next',
      text: `Sisipkan 1 sampai 2 hari pemulihan ringan dan tunda sesi tempo atau interval hingga detak jantung terasa lebih stabil.${h2hMissingNote}`,
    });
  } else if (status30d.badge === 'Berkembang Positif') {
    highlights.push({
      kind: 'next',
      text: `Pertahankan konsistensi pola 80:20 dan naikkan beban mingguan bertahap maksimal 10%.${h2hMissingNote}`,
    });
  } else {
    highlights.push({
      kind: 'next',
      text: `Jaga ritme latihan saat ini sesuai jadwal agar adaptasi aerobik terus menguat.${h2hMissingNote}`,
    });
  }

  const rawWarning = buildTargetWarning(activeTarget, status30d, now);

  return {
    headline: sanitizeText(headline),
    highlights: highlights.map((h) => ({
      kind: h.kind,
      ...(h.label != null ? { label: h.label } : {}),
      text: sanitizeText(h.text),
    })),
    targetWarning: rawWarning != null ? sanitizeText(rawWarning) : null,
  };
}

export type H2HConclusionStatus = 'berkembang' | 'stabil' | 'menurun' | 'data_kurang';

export interface H2HConclusionMeta {
  latestRpe?: number | null;
  baselineRpe?: number | null;
  latestIsUnscheduled?: boolean;
  baselineIsUnscheduled?: boolean;
}

export interface H2HConclusion {
  status: H2HConclusionStatus;
  label: string;
  narrative: string;
  contextNotes: string[];
}

const H2H_CONCLUSION_LABEL: Record<H2HConclusionStatus, string> = {
  berkembang: 'Berkembang',
  stabil: 'Stabil',
  menurun: 'Menurun',
  data_kurang: 'Data belum cukup',
};

/**
 * Menyusun kesimpulan perbandingan head-to-head berbasis aturan deterministik (tanpa AI/API).
 * Selaras dengan ambang tabel `computeHeadToHeadComparison` dan bebas panjang langkah.
 */
export function buildH2HConclusion(
  headToHead: HeadToHeadComparison,
  meta?: H2HConclusionMeta,
): H2HConclusion {
  if (!headToHead.available || !Array.isArray(headToHead.rows)) {
    return {
      status: 'data_kurang',
      label: H2H_CONCLUSION_LABEL.data_kurang,
      narrative: 'Belum ada dua sesi sejenis yang dapat dibandingkan untuk menarik kesimpulan.',
      contextNotes: [],
    };
  }

  const { paceSecDelta, hrBpmDelta, efPctDelta, cadenceSpmDelta } =
    parseHeadToHeadDeltas(headToHead);
  const distDelta = getNumericDelta(getH2HRow(headToHead, 'distance'));

  const hasEf = efPctDelta != null && isFiniteNum(efPctDelta);
  const hasPace = paceSecDelta != null && isFiniteNum(paceSecDelta);
  const hasHr = hrBpmDelta != null && isFiniteNum(hrBpmDelta);

  let status: H2HConclusionStatus;
  const usedPaceFallbackOnly = !hasEf;

  if (hasEf) {
    const isDeveloping =
      efPctDelta >= H2H_EF_GOOD_THRESHOLD_PCT ||
      (hasPace && hasHr && paceSecDelta <= H2H_PACE_GOOD_THRESHOLD_SEC && hrBpmDelta <= 0) ||
      (hasPace && hasHr && paceSecDelta <= 0 && hrBpmDelta <= H2H_HR_GOOD_THRESHOLD_BPM);
    const isDeclining =
      efPctDelta <= H2H_EF_BAD_THRESHOLD_PCT ||
      (hasPace && hasHr && paceSecDelta >= H2H_PACE_BAD_THRESHOLD_SEC && hrBpmDelta >= 0) ||
      (hasPace && hasHr && paceSecDelta >= 0 && hrBpmDelta >= H2H_HR_BAD_THRESHOLD_BPM);

    if (isDeveloping) status = 'berkembang';
    else if (isDeclining) status = 'menurun';
    else status = 'stabil';
  } else if (hasPace) {
    if (paceSecDelta <= H2H_PACE_GOOD_THRESHOLD_SEC) status = 'berkembang';
    else if (paceSecDelta >= H2H_PACE_BAD_THRESHOLD_SEC) status = 'menurun';
    else status = 'stabil';
  } else {
    status = 'data_kurang';
  }

  const sentences: string[] = [];

  if (status === 'data_kurang') {
    sentences.push('Data pace dan detak jantung belum memadai untuk menilai arah perkembangan.');
  } else if (usedPaceFallbackOnly) {
    if (status === 'berkembang') {
      sentences.push(
        'Laju sesi terbaru tercatat lebih cepat dibanding pembanding, namun penilaian ini hanya mengacu pada pace tanpa data HR.',
      );
    } else if (status === 'menurun') {
      sentences.push(
        'Laju sesi terbaru cenderung melambat dibanding pembanding, namun penilaian ini hanya mengacu pada pace tanpa data HR.',
      );
    } else {
      sentences.push(
        'Laju kedua sesi berada di kisaran serupa, namun penilaian ini hanya mengacu pada pace tanpa data HR.',
      );
    }
  } else {
    const efSign = efPctDelta! > 0 ? '+' : '';
    const efStr = `${efSign}${fmtDec(efPctDelta!, 1)}%`;

    if (status === 'berkembang') {
      if (hasPace && hasHr && paceSecDelta <= H2H_PACE_GOOD_THRESHOLD_SEC && hrBpmDelta <= H2H_HR_GOOD_THRESHOLD_BPM) {
        sentences.push(
          `Kecepatan meningkat sementara detak jantung lebih terkendali, sehingga efisiensi aerobik membaik (EF ${efStr}).`,
        );
      } else if (hasPace && hasHr && paceSecDelta <= 0 && hrBpmDelta <= H2H_HR_GOOD_THRESHOLD_BPM) {
        sentences.push(
          `Detak jantung lebih hemat pada laju yang terjaga, menandakan efisiensi aerobik meningkat (EF ${efStr}).`,
        );
      } else if (hasPace && hasHr && paceSecDelta <= H2H_PACE_GOOD_THRESHOLD_SEC && hrBpmDelta <= 0) {
        sentences.push(
          `Laju lari meningkat tanpa menambah beban detak jantung, membuat efisiensi aerobik menguat (EF ${efStr}).`,
        );
      } else {
        sentences.push(
          `Rasio kecepatan terhadap detak jantung membaik dibandingkan pembanding (EF ${efStr}).`,
        );
      }
    } else if (status === 'menurun') {
      if (hasPace && hasHr && paceSecDelta >= H2H_PACE_BAD_THRESHOLD_SEC && hrBpmDelta >= H2H_HR_BAD_THRESHOLD_BPM) {
        sentences.push(
          `Laju melambat meski detak jantung lebih tinggi, sehingga efisiensi aerobik tertekan (EF ${efStr}).`,
        );
      } else if (hasPace && hasHr && paceSecDelta >= H2H_PACE_BAD_THRESHOLD_SEC && hrBpmDelta >= 0) {
        sentences.push(
          `Kecepatan turun sementara detak jantung tidak ikut melandai, menekan efisiensi aerobik (EF ${efStr}).`,
        );
      } else if (hasPace && hasHr && paceSecDelta >= 0 && hrBpmDelta >= H2H_HR_BAD_THRESHOLD_BPM) {
        sentences.push(
          `Beban detak jantung meningkat pada laju yang sebanding atau lebih lambat, sehingga efisiensi aerobik menurun (EF ${efStr}).`,
        );
      } else {
        sentences.push(
          `Efisiensi aerobik sedikit merosot dibandingkan sesi pembanding (EF ${efStr}).`,
        );
      }
    } else {
      if (hasPace && hasHr && paceSecDelta > 0 && hrBpmDelta < 0) {
        sentences.push(
          `Sesi terbaru dijalankan lebih santai sehingga kecepatan dan detak jantung bergerak searah; efisiensi aerobik relatif bertahan (EF ${efStr}).`,
        );
      } else if (hasPace && hasHr && paceSecDelta < 0 && hrBpmDelta > 0) {
        sentences.push(
          `Peningkatan laju disertai kenaikan detak jantung yang sebanding, sehingga efisiensi aerobik tetap di kisaran serupa (EF ${efStr}).`,
        );
      } else {
        sentences.push(
          `Kombinasi kecepatan dan detak jantung tidak bergeser jauh, sehingga efisiensi aerobik terjaga stabil (EF ${efStr}).`,
        );
      }
    }
  }

  const secondaryParts: string[] = [];
  if (cadenceSpmDelta != null && isFiniteNum(cadenceSpmDelta) && Math.abs(cadenceSpmDelta) >= 5) {
    const roundedCad = Math.round(Math.abs(cadenceSpmDelta));
    secondaryParts.push(
      cadenceSpmDelta > 0
        ? `kadens meningkat ${roundedCad} spm`
        : `kadens turun ${roundedCad} spm`,
    );
  }
  if (distDelta != null && isFiniteNum(distDelta) && Math.abs(distDelta) >= 0.1) {
    const absDist = fmtDec(Math.abs(distDelta), 2);
    secondaryParts.push(
      distDelta > 0
        ? `jarak lebih panjang ${absDist} km`
        : `jarak lebih pendek ${absDist} km`,
    );
  }
  if (secondaryParts.length > 0) {
    sentences.push(`Selain itu, ${joinId(secondaryParts)}.`);
  }

  const contextNotes: string[] = [];
  if (headToHead.usedActivePhaseLatest !== headToHead.usedActivePhaseBaseline) {
    contextNotes.push(
      'Satu sesi memakai segmen aktif atau interval, sedangkan pembanding memakai rata-rata seluruh sesi.',
    );
  } else if (headToHead.usedActivePhaseLatest && headToHead.usedActivePhaseBaseline) {
    contextNotes.push(
      'Pace, HR, EF, dan Kadens membandingkan fase kerja/aktif, sedangkan Jarak adalah total sesi.',
    );
  }

  if (hasHr && Math.abs(hrBpmDelta) >= 10) {
    contextNotes.push(
      `Intensitas/upaya kedua sesi berbeda cukup jauh (selisih rata-rata HR ${Math.round(Math.abs(hrBpmDelta))} bpm).`,
    );
  }

  if (
    isFiniteNum(meta?.latestRpe) &&
    isFiniteNum(meta?.baselineRpe) &&
    Math.abs(meta.latestRpe - meta.baselineRpe) >= 2
  ) {
    contextNotes.push(
      `RPE berbeda cukup jelas: ${meta.baselineRpe} menjadi ${meta.latestRpe}.`,
    );
  }

  if (meta?.latestIsUnscheduled && meta?.baselineIsUnscheduled) {
    contextNotes.push('Kedua sesi tercatat sebagai Lari Bebas (di luar program).');
  } else if (meta?.latestIsUnscheduled) {
    contextNotes.push('Sesi terbaru tercatat sebagai Lari Bebas (di luar program).');
  } else if (meta?.baselineIsUnscheduled) {
    contextNotes.push('Sesi pembanding tercatat sebagai Lari Bebas (di luar program).');
  }

  if (headToHead.distanceWarning) {
    contextNotes.push('Selisih jarak di atas 10%, baca perbandingan dengan konteks tersebut.');
  }

  return {
    status,
    label: H2H_CONCLUSION_LABEL[status],
    narrative: sanitizeText(sentences.join(' ')),
    contextNotes: contextNotes.map((n) => sanitizeText(n)),
  };
}
