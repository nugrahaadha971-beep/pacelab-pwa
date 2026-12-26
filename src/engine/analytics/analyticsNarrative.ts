// Penyusun narasi murni untuk halaman Analitik LAJU (tanpa React/DOM/I/O).
import { DAY_MS } from '../core/math.ts';
import { fmtPace } from '../format.ts';
import { ACWR_SWEET_SPOT_MAX } from '../thresholds.ts';
import {
  CADENCE_TARGET_RANGE,
  type ActiveTargetProjection,
  type DevelopmentStatus30d,
  type HeadToHeadComparison,
  type HeadToHeadMetricRow,
} from './progressionStats.ts';

export type NarrativeHighlightKind = 'good' | 'watch' | 'next';

export interface NarrativeHighlight {
  kind: NarrativeHighlightKind;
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

const [CADENCE_IDEAL_MIN, CADENCE_IDEAL_MAX] = CADENCE_TARGET_RANGE;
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

function parseSignedNumber(display: string | null | undefined): number | null {
  if (!isCleanDisplay(display)) return null;
  const normalized = display.replace(/\u2212/g, '-').replace(',', '.');
  const match = normalized.match(/[+-]?\d+(?:\.\d+)?/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : null;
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

/** Helper tunggal parsing delta H2H (dipakai bersama oleh `analyticsNarrative.ts` dan `Analitik.tsx`). */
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
    paceSecDelta: parseSignedNumber(getH2HRow(headToHead, 'pace')?.deltaDisplay),
    hrBpmDelta: parseSignedNumber(getH2HRow(headToHead, 'hr')?.deltaDisplay),
    efPctDelta: parseSignedNumber(getH2HRow(headToHead, 'ef')?.deltaDisplay),
    cadenceSpmDelta: parseSignedNumber(getH2HRow(headToHead, 'cadence_step')?.deltaDisplay),
  };
}

function extractH2HDeltaPhrases(
  headToHead: HeadToHeadComparison,
  toneFilter: 'good' | 'bad',
): string[] {
  if (!headToHead.available) return [];
  const phrases: string[] = [];

  const paceRow = getH2HRow(headToHead, 'pace');
  if (paceRow && paceRow.tone === toneFilter) {
    const val = parseSignedNumber(paceRow.deltaDisplay);
    if (val != null) {
      const absRounded = Math.round(Math.abs(val));
      if (absRounded > 0) {
        phrases.push(
          val < 0
            ? `pace lebih cepat ${absRounded} dtk/km`
            : `pace lebih lambat +${absRounded} dtk/km`,
        );
      }
    }
  }

  const hrRow = getH2HRow(headToHead, 'hr');
  if (hrRow && hrRow.tone === toneFilter) {
    const val = parseSignedNumber(hrRow.deltaDisplay);
    if (val != null) {
      const absRounded = Math.round(Math.abs(val));
      if (absRounded > 0) {
        phrases.push(
          val < 0
            ? `HR lebih rendah ${absRounded} bpm`
            : `HR lebih tinggi +${absRounded} bpm`,
        );
      }
    }
  }

  const efRow = getH2HRow(headToHead, 'ef');
  if (efRow && efRow.tone === toneFilter) {
    const val = parseSignedNumber(efRow.deltaDisplay);
    if (val != null && Number(Math.abs(val).toFixed(1)) > 0) {
      phrases.push(
        val > 0
          ? `EF naik +${fmtDec(val, 1)}%`
          : `EF turun ${fmtDec(Math.abs(val), 1)}%`,
      );
    }
  }

  const cadRow = getH2HRow(headToHead, 'cadence_step');
  if (cadRow && cadRow.tone === toneFilter) {
    const val = parseSignedNumber(cadRow.deltaDisplay);
    if (val != null) {
      const absRounded = Math.round(Math.abs(val));
      if (absRounded > 0) {
        phrases.push(
          val > 0
            ? `kadens naik +${absRounded} spm`
            : `kadens turun ${absRounded} spm`,
        );
      }
    }
  }

  return phrases;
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
    if (efDelta != null && efDelta < 0 && Number(Math.abs(efDelta).toFixed(1)) > 0) {
      usedInHeadline.add('ef');
      parts.push(`EF turun ${fmtDec(Math.abs(efDelta), 1)}%`);
    }
    if (easyPaceDelta != null && Math.round(easyPaceDelta) > 0) {
      usedInHeadline.add('easyPace');
      parts.push(`pace santai melambat ${fmtSignedSecPerKm(easyPaceDelta)}`);
    }
    if (
      hrDelta != null &&
      Math.round(hrDelta) > 0 &&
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
    if (efDelta != null && efDelta >= 1.5) {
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

  // Sorotan "good" — disembunyikan sepenuhnya saat Beban Terlalu Cepat
  if (status30d.badge !== 'Beban Terlalu Cepat') {
    const h2hGoodPhrases = extractH2HDeltaPhrases(headToHead, 'good');
    if (h2hGoodPhrases.length > 0) {
      const typeLabel = isCleanDisplay(headToHead.workoutTypeLabel)
        ? headToHead.workoutTypeLabel
        : 'sesi sejenis';
      highlights.push({
        kind: 'good',
        text: `Head-to-head ${typeLabel} membaik: ${joinId(h2hGoodPhrases)}.`,
      });
    } else if (status30d.hasData) {
      const goodParts: string[] = [];
      if (efDelta != null && efDelta >= 1.5 && !usedInHeadline.has('ef')) {
        goodParts.push(`EF naik +${fmtDec(efDelta, 1)}%`);
      }
      if (easyPaceDelta != null && easyPaceDelta <= -4 && !usedInHeadline.has('easyPace')) {
        goodParts.push(`pace santai lebih cepat ${Math.round(Math.abs(easyPaceDelta))} dtk/km`);
      }
      if (hrDelta != null && hrDelta <= -2 && !usedInHeadline.has('hr')) {
        goodParts.push(`rata-rata HR lebih hemat ${Math.round(Math.abs(hrDelta))} bpm`);
      }
      if (status30d.cadence.targetStatus === 'optimal' && cadCurrent != null && !usedInHeadline.has('cadence')) {
        goodParts.push(`kadens ideal di ${cadCurrent} spm`);
      }
      if (goodParts.length > 0) {
        highlights.push({
          kind: 'good',
          text: `Sinyal positif lainnya: ${joinId(goodParts)}.`,
        });
      }
    }
  }

  // Sorotan "watch" — tidak mengulang metrik/angka yang sudah muncul di headline
  if (status30d.hasData && status30d.badge !== 'Data Awal') {
    const watchParts: string[] = [];
    if (acwr != null && acwr > ACWR_SWEET_SPOT_MAX && !usedInHeadline.has('acwr')) {
      watchParts.push(`beban latihan ${formatAcwrAboveLimit(acwr, ACWR_SWEET_SPOT_MAX)}`);
    }
    if (efDelta != null && efDelta <= -3 && !usedInHeadline.has('ef')) {
      watchParts.push(`EF turun ${fmtDec(Math.abs(efDelta), 1)}%`);
    }
    if (easyPaceDelta != null && easyPaceDelta >= 4 && !usedInHeadline.has('easyPace')) {
      watchParts.push(`pace santai melambat ${fmtSignedSecPerKm(easyPaceDelta)}`);
    }
    // Ambang peringatan dini (watch) sengaja 1 bpm lebih rendah dari pemicu 'Butuh Pemulihan' (>= 5 bpm di progressionStats.ts).
    if (hrDelta != null && hrDelta >= 4 && !usedInHeadline.has('hr')) {
      watchParts.push(`rata-rata HR naik +${Math.round(hrDelta)} bpm`);
    }
    if (
      status30d.cadence.targetStatus === 'below' &&
      cadCurrent != null &&
      !usedInHeadline.has('cadence')
    ) {
      watchParts.push(
        `kadens rata-rata ${cadCurrent} spm masih di bawah target ${CADENCE_IDEAL_MIN} sampai ${CADENCE_IDEAL_MAX} spm`,
      );
    }

    if (watchParts.length > 0) {
      highlights.push({
        kind: 'watch',
        text: `Perlu dipantau: ${joinId(watchParts)}.`,
      });
    } else if (headToHead.available) {
      const h2hBadPhrases = extractH2HDeltaPhrases(headToHead, 'bad');
      const filteredBad = h2hBadPhrases.filter((phrase) => {
        if (
          usedInHeadline.has('ef') &&
          /^EF turun/.test(phrase) &&
          efDelta != null &&
          phrase.includes(`${fmtDec(Math.abs(efDelta), 1)}%`)
        ) {
          return false;
        }
        if (
          usedInHeadline.has('easyPace') &&
          /^pace lebih lambat/.test(phrase) &&
          easyPaceDelta != null &&
          phrase.includes(`${Math.round(Math.abs(easyPaceDelta))} dtk/km`)
        ) {
          return false;
        }
        if (
          usedInHeadline.has('hr') &&
          /^HR lebih tinggi/.test(phrase) &&
          hrDelta != null &&
          phrase.includes(`${Math.round(Math.abs(hrDelta))} bpm`)
        ) {
          return false;
        }
        if (
          usedInHeadline.has('cadence') &&
          /^kadens turun/.test(phrase) &&
          cadDelta != null &&
          phrase.includes(`${Math.round(Math.abs(cadDelta))} spm`)
        ) {
          return false;
        }
        return true;
      });
      if (filteredBad.length > 0) {
        const typeLabel = isCleanDisplay(headToHead.workoutTypeLabel)
          ? headToHead.workoutTypeLabel
          : 'sesi sejenis';
        highlights.push({
          kind: 'watch',
          text: `Pada head-to-head ${typeLabel}, ${joinId(filteredBad)}.`,
        });
      }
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
    highlights: highlights.map((h) => ({ kind: h.kind, text: sanitizeText(h.text) })),
    targetWarning: rawWarning != null ? sanitizeText(rawWarning) : null,
  };
}
