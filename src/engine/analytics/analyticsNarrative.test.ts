import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DAY_MS } from '../core/math.ts';
import { buildAnalyticsNarrative, parseHeadToHeadDeltas } from './analyticsNarrative.ts';
import type {
  ActiveTargetProjection,
  DevelopmentStatus30d,
  HeadToHeadComparison,
} from './progressionStats.ts';

const NOW = Date.UTC(2026, 11, 20, 8, 0, 0);

const makeStatus = (overrides: Partial<DevelopmentStatus30d> = {}): DevelopmentStatus30d => ({
  hasData: true,
  runs30dCount: 8,
  runsCurrent14Count: 4,
  runsPrev14Count: 4,
  badge: 'Adaptasi Stabil',
  tone: 'info',
  summaryText: '',
  easyPace: { currentSec: 480, previousSec: 480, deltaSec: 0 },
  aerobicEf: {
    currentEf: 0.92,
    previousEf: 0.92,
    deltaPct: 0,
    currentAvgHr: 145,
    previousAvgHr: 145,
    hrDeltaBpm: 0,
  },
  cadence: { currentSpm: 164, previousSpm: 164, deltaSpm: 0, targetStatus: 'optimal' },
  ewmaAcwr: 1.05,
  ...overrides,
});

const makeH2H = (overrides: Partial<HeadToHeadComparison> = {}): HeadToHeadComparison => ({
  available: true,
  workoutTypeLabel: 'Easy Run',
  latestDateLabel: 'Sab, 19 Des',
  baselineDateLabel: 'Sab, 28 Nov',
  daysBetween: 21,
  latestTitle: 'Easy Run 5 km',
  baselineTitle: 'Easy Run 5 km',
  usedActivePhaseLatest: true,
  usedActivePhaseBaseline: true,
  rows: [
    {
      id: 'pace',
      label: 'Pace Rata-rata',
      latestDisplay: '7:48 /km',
      baselineDisplay: '8:00 /km',
      deltaDisplay: '-12 dtk/km',
      tone: 'good',
    },
    {
      id: 'hr',
      label: 'Detak Jantung',
      latestDisplay: '140 bpm',
      baselineDisplay: '147 bpm',
      deltaDisplay: '-7 bpm',
      tone: 'good',
    },
    {
      id: 'ef',
      label: 'Efficiency (EF)',
      latestDisplay: '0,92',
      baselineDisplay: '0,89',
      deltaDisplay: '+3,4%',
      tone: 'good',
    },
    {
      id: 'cadence_step',
      label: 'Kadens & Langkah',
      latestDisplay: '164 spm · 0,78 m',
      baselineDisplay: '162 spm · 0,77 m',
      deltaDisplay: '+2 spm',
      tone: 'good',
    },
  ],
  ...overrides,
});

const makeTarget = (overrides: Partial<ActiveTargetProjection> = {}): ActiveTargetProjection => ({
  hasTarget: true,
  hasData: true,
  distanceLabel: '5K',
  distanceKm: 5,
  estimatedSec: 2250,
  estimatedFormatted: '37:30',
  estimatedPaceSecPerKm: 450, // 7:30/km
  estimatedPaceFormatted: '7:30/km',
  targetSec: 2400,
  targetFormatted: '40:00',
  targetPaceFormatted: '8:00/km',
  baselineSec: 3600,
  baselineFormatted: '1:00:00',
  gapSec: -150,
  gapPaceSecPerKm: -30,
  achieved: true,
  progressPct: 100,
  successProbabilityPct: 80,
  vdotScore: 24,
  basisLabel: 'Tempo Run 5 km',
  basisDateMs: NOW - 5 * DAY_MS,
  qualifyingSessions: 4,
  windowDays: 42,
  extrapolationWarning: null,
  statusMessage: '',
  ...overrides,
});

describe('buildAnalyticsNarrative', () => {
  it('Butuh Pemulihan + H2H positif (pace +16, EF -4,9%; H2H pace -12, HR -7)', () => {
    const status30d = makeStatus({
      badge: 'Butuh Pemulihan',
      tone: 'warn',
      easyPace: { currentSec: 496, previousSec: 480, deltaSec: 16 },
      aerobicEf: {
        currentEf: 0.87,
        previousEf: 0.915,
        deltaPct: -4.9,
        currentAvgHr: 147,
        previousAvgHr: 145,
        hrDeltaBpm: 2,
      },
      ewmaAcwr: 1.12,
    });
    const headToHead = makeH2H({
      rows: [
        {
          id: 'pace',
          label: 'Pace Rata-rata',
          latestDisplay: '7:48 /km',
          baselineDisplay: '8:00 /km',
          deltaDisplay: '-12 dtk/km',
          tone: 'good',
        },
        {
          id: 'hr',
          label: 'Detak Jantung',
          latestDisplay: '140 bpm',
          baselineDisplay: '147 bpm',
          deltaDisplay: '-7 bpm',
          tone: 'good',
        },
      ],
    });

    const out = buildAnalyticsNarrative({
      status30d,
      headToHead,
      activeTarget: makeTarget(),
      now: NOW,
    });

    assert.match(out.headline, /butuh pemulihan/i);
    assert.match(out.headline, /4,9%/);
    assert.match(out.headline, /\+16 dtk\/km/);

    const good = out.highlights.find((h) => h.kind === 'good');
    assert.ok(good, 'Harus ada sorotan good untuk H2H positif');
    assert.match(good.text, /12 dtk\/km/);
    assert.match(good.text, /7 bpm/);

    const next = out.highlights.find((h) => h.kind === 'next');
    assert.ok(next, 'Harus ada sorotan next');

    // Angka di headline tidak boleh diulang pada sorotan watch
    const watches = out.highlights.filter((h) => h.kind === 'watch');
    for (const w of watches) {
      assert.doesNotMatch(w.text, /4,9%/);
      assert.doesNotMatch(w.text, /\+16/);
    }
    assert.equal(out.targetWarning, null);
  });

  it('Beban Terlalu Cepat: headline tidak memuat kabar baik meski metrik lain positif', () => {
    const status30d = makeStatus({
      badge: 'Beban Terlalu Cepat',
      tone: 'bad',
      ewmaAcwr: 1.42,
      easyPace: { currentSec: 465, previousSec: 480, deltaSec: -15 },
      aerobicEf: {
        currentEf: 0.96,
        previousEf: 0.92,
        deltaPct: 4.3,
        currentAvgHr: 141,
        previousAvgHr: 146,
        hrDeltaBpm: -5,
      },
      cadence: { currentSpm: 166, previousSpm: 161, deltaSpm: 5, targetStatus: 'optimal' },
    });

    const out = buildAnalyticsNarrative({
      status30d,
      headToHead: makeH2H(),
      activeTarget: makeTarget(),
      now: NOW,
    });

    assert.match(out.headline, /1,42/);
    assert.doesNotMatch(
      out.headline,
      /(positif|membaik|lebih cepat|lebih hemat|lebih rendah|ideal|optimal|4,3%|15 dtk|\+5 spm)/i,
    );
    assert.equal(
      out.highlights.some((h) => h.kind === 'good'),
      false,
      'Beban Terlalu Cepat tidak boleh menampilkan sorotan good/Membaik dari H2H maupun agregat',
    );
  });

  it('Data Awal: tidak memuat "null", "undefined", "NaN", atau "–"', () => {
    const emptyStatus: DevelopmentStatus30d = {
      hasData: false,
      runs30dCount: 0,
      runsCurrent14Count: 0,
      runsPrev14Count: 0,
      badge: 'Data Awal',
      tone: 'neutral',
      summaryText: '',
      easyPace: { currentSec: null, previousSec: null, deltaSec: null },
      aerobicEf: {
        currentEf: null,
        previousEf: null,
        deltaPct: null,
        currentAvgHr: null,
        previousAvgHr: null,
        hrDeltaBpm: null,
      },
      cadence: { currentSpm: null, previousSpm: null, deltaSpm: null, targetStatus: 'unknown' },
      ewmaAcwr: null,
    };
    const emptyH2H: HeadToHeadComparison = {
      available: false,
      workoutTypeLabel: 'Lari',
      latestDateLabel: '–',
      baselineDateLabel: '–',
      daysBetween: null,
      latestTitle: 'Belum ada data',
      baselineTitle: 'Belum ada data',
      usedActivePhaseLatest: false,
      usedActivePhaseBaseline: false,
      rows: [],
    };
    const emptyTarget = makeTarget({
      hasTarget: true,
      hasData: false,
      estimatedSec: null,
      estimatedFormatted: null,
      estimatedPaceSecPerKm: null,
      estimatedPaceFormatted: null,
      basisLabel: null,
      basisDateMs: null,
    });

    const out = buildAnalyticsNarrative({
      status30d: emptyStatus,
      headToHead: emptyH2H,
      activeTarget: emptyTarget,
      now: NOW,
    });

    const allTexts = [out.headline, ...out.highlights.map((h) => h.text), out.targetWarning ?? ''];
    for (const txt of allTexts) {
      assert.doesNotMatch(txt, /\b(null|undefined|NaN)\b/i);
      assert.equal(txt.includes('–'), false, `Tidak boleh mengandung "–": ${txt}`);
    }
    assert.ok(out.highlights.some((h) => h.kind === 'next'));
    assert.equal(out.targetWarning, null);
  });

  it('H2H tidak tersedia: tetap memberi narasi bersih tanpa sorotan H2H palsu', () => {
    const out = buildAnalyticsNarrative({
      status30d: makeStatus({
        badge: 'Berkembang Positif',
        tone: 'good',
        aerobicEf: {
          currentEf: 0.95,
          previousEf: 0.92,
          deltaPct: 3.3,
          currentAvgHr: 144,
          previousAvgHr: 146,
          hrDeltaBpm: -2,
        },
      }),
      headToHead: makeH2H({
        available: false,
        baselineDateLabel: '–',
        daysBetween: null,
        rows: [],
      }),
      activeTarget: makeTarget(),
      now: NOW,
    });

    assert.match(out.headline, /3,3%/);
    assert.equal(
      out.highlights.some((h) => /head-to-head .*membaik/i.test(h.text)),
      false,
    );
    const next = out.highlights.find((h) => h.kind === 'next');
    assert.ok(next);
    assert.match(next.text, /head-to-head/i);
    assert.equal(next.text.includes('–'), false);
  });

  it('Angka di headline tidak diulang di sorotan "watch"', () => {
    const status30d = makeStatus({
      badge: 'Beban Terlalu Cepat',
      tone: 'bad',
      ewmaAcwr: 1.38,
      aerobicEf: {
        currentEf: 0.88,
        previousEf: 0.92,
        deltaPct: -4.3,
        currentAvgHr: 151,
        previousAvgHr: 145,
        hrDeltaBpm: 6,
      },
    });

    const out = buildAnalyticsNarrative({
      status30d,
      headToHead: makeH2H({ available: false, rows: [] }),
      activeTarget: makeTarget(),
      now: NOW,
    });

    assert.match(out.headline, /1,38/);
    const watch = out.highlights.find((h) => h.kind === 'watch');
    assert.ok(watch, 'Metrik peringatan lain (EF/HR) tetap tampil di watch');
    assert.doesNotMatch(watch.text, /1,38/);
    assert.doesNotMatch(watch.text, /ACWR/i);
    assert.match(watch.text, /4,3%/);
    assert.match(watch.text, /\+6 bpm/);
  });

  it('Peringatan estimasi: usang, lebih lambat dari lari santai, dan tanpa peringatan', () => {
    const status30d = makeStatus({
      easyPace: { currentSec: 480, previousSec: 480, deltaSec: 0 }, // 8:00/km
    });
    const noH2H = makeH2H({ available: false, rows: [] });

    // 1. Usang (> windowDays 42 hari)
    const stale = buildAnalyticsNarrative({
      status30d,
      headToHead: noH2H,
      activeTarget: makeTarget({
        basisDateMs: NOW - 50 * DAY_MS,
        windowDays: 42,
        estimatedPaceSecPerKm: 450,
      }),
      now: NOW,
    });
    assert.ok(stale.targetWarning);
    assert.match(stale.targetWarning, /50 hari lalu/);

    // 2. Lebih lambat dari lari santai (9:00/km vs 8:00/km)
    const slower = buildAnalyticsNarrative({
      status30d,
      headToHead: noH2H,
      activeTarget: makeTarget({
        basisDateMs: NOW - 5 * DAY_MS,
        windowDays: 42,
        estimatedPaceSecPerKm: 540,
      }),
      now: NOW,
    });
    assert.ok(slower.targetWarning);
    assert.match(slower.targetWarning, /lebih lambat/i);
    assert.match(slower.targetWarning, /9:00\/km/);
    assert.match(slower.targetWarning, /8:00\/km/);

    // 3. Tanpa peringatan (acuan segar dan lebih cepat/setara lari santai)
    const fresh = buildAnalyticsNarrative({
      status30d,
      headToHead: noH2H,
      activeTarget: makeTarget({
        basisDateMs: NOW - 5 * DAY_MS,
        windowDays: 42,
        estimatedPaceSecPerKm: 450,
      }),
      now: NOW,
    });
    assert.equal(fresh.targetWarning, null);
  });

  it('Absen 14 hari terakhir (runsCurrent14Count: 0, runsPrev14Count: 3): tidak menyebut fase stabil', () => {
    const out = buildAnalyticsNarrative({
      status30d: makeStatus({
        hasData: true,
        runs30dCount: 3,
        runsCurrent14Count: 0,
        runsPrev14Count: 3,
        badge: 'Adaptasi Stabil',
        easyPace: { currentSec: null, previousSec: 490, deltaSec: null },
        aerobicEf: {
          currentEf: null,
          previousEf: 0.9,
          deltaPct: null,
          currentAvgHr: null,
          previousAvgHr: 146,
          hrDeltaBpm: null,
        },
        cadence: { currentSpm: null, previousSpm: 162, deltaSpm: null, targetStatus: 'unknown' },
      }),
      headToHead: makeH2H({ available: false, rows: [] }),
      activeTarget: makeTarget(),
      now: NOW,
    });

    assert.match(out.headline, /belum ada sesi lari dalam 14 hari terakhir/i);
    assert.doesNotMatch(out.headline, /fase stabil/i);
    assert.doesNotMatch(out.headline, /30 hari/i);
  });

  it('1 sesi lari pertama (runsCurrent14Count: 1, runsPrev14Count: 0): membentuk baseline awal bersih', () => {
    const out = buildAnalyticsNarrative({
      status30d: makeStatus({
        hasData: true,
        runs30dCount: 1,
        runsCurrent14Count: 1,
        runsPrev14Count: 0,
        badge: 'Adaptasi Stabil',
        easyPace: { currentSec: 510, previousSec: null, deltaSec: null },
        aerobicEf: {
          currentEf: 0.85,
          previousEf: null,
          deltaPct: null,
          currentAvgHr: 148,
          previousAvgHr: null,
          hrDeltaBpm: null,
        },
        cadence: { currentSpm: 158, previousSpm: null, deltaSpm: null, targetStatus: 'below' },
      }),
      headToHead: makeH2H({ available: false, rows: [] }),
      activeTarget: makeTarget({ hasData: false, estimatedSec: null, basisDateMs: null }),
      now: NOW,
    });

    assert.match(out.headline, /baseline awal/i);
    assert.match(out.headline, /8:30\/km/);
    assert.match(out.headline, /0,85/);
    assert.doesNotMatch(out.headline, /(null|undefined|NaN|–|30 hari)/i);
  });

  it('Boundary ACWR 1.304 dan ewmaAcwr: null pada Beban Terlalu Cepat tanpa teks kontradiktif', () => {
    const border = buildAnalyticsNarrative({
      status30d: makeStatus({
        badge: 'Beban Terlalu Cepat',
        tone: 'bad',
        ewmaAcwr: 1.304,
      }),
      headToHead: makeH2H({ available: false, rows: [] }),
      activeTarget: makeTarget(),
      now: NOW,
    });

    assert.match(border.headline, /sedikit di atas batas 1,30/i);
    assert.match(border.headline, /1,304/);
    assert.doesNotMatch(border.headline, /1,30, di atas batas 1,30/);

    const nullAcwr = buildAnalyticsNarrative({
      status30d: makeStatus({
        badge: 'Beban Terlalu Cepat',
        tone: 'bad',
        ewmaAcwr: null,
      }),
      headToHead: makeH2H({ available: false, rows: [] }),
      activeTarget: makeTarget(),
      now: NOW,
    });

    assert.match(nullAcwr.headline, /7 hari terakhir/i);
    assert.doesNotMatch(nullAcwr.headline, /(null|undefined|NaN)/i);
  });

  it('Input ekstrem NaN, Infinity, dan basisDateMs > now tetap aman', () => {
    const out = buildAnalyticsNarrative({
      status30d: makeStatus({
        badge: 'Adaptasi Stabil',
        ewmaAcwr: Number.NaN,
        easyPace: { currentSec: Number.POSITIVE_INFINITY, previousSec: 480, deltaSec: Number.NaN },
        aerobicEf: {
          currentEf: Number.NaN,
          previousEf: 0.9,
          deltaPct: Number.NEGATIVE_INFINITY,
          currentAvgHr: 145,
          previousAvgHr: 145,
          hrDeltaBpm: Number.NaN,
        },
        cadence: { currentSpm: Number.NaN, previousSpm: 162, deltaSpm: Number.NaN, targetStatus: 'below' },
      }),
      headToHead: makeH2H({ available: false, rows: [] }),
      activeTarget: makeTarget({
        basisDateMs: NOW + 3 * DAY_MS,
        estimatedPaceSecPerKm: 450,
      }),
      now: NOW,
    });

    const texts = [out.headline, ...out.highlights.map((h) => h.text), out.targetWarning ?? ''];
    for (const txt of texts) {
      assert.doesNotMatch(txt, /\b(null|undefined|NaN|Infinity)\b/i);
    }
    assert.equal(out.targetWarning, null);
  });

  it('H2H "Sama", "–", float kecil -0.4, dan kata gabung "Lari–Jalan" tertangani bersih', () => {
    const out = buildAnalyticsNarrative({
      status30d: makeStatus({
        badge: 'Adaptasi Stabil',
        easyPace: { currentSec: 480, previousSec: 480, deltaSec: 0 },
      }),
      headToHead: makeH2H({
        workoutTypeLabel: 'Lari–Jalan',
        rows: [
          {
            id: 'pace',
            label: 'Pace Rata-rata',
            latestDisplay: '8:00 /km',
            baselineDisplay: '8:00 /km',
            deltaDisplay: 'Sama',
            tone: 'neutral',
          },
          {
            id: 'hr',
            label: 'Detak Jantung',
            latestDisplay: '–',
            baselineDisplay: '–',
            deltaDisplay: '–',
            tone: 'neutral',
          },
          {
            id: 'pace',
            label: 'Pace Halus',
            latestDisplay: '7:59 /km',
            baselineDisplay: '8:00 /km',
            deltaDisplay: '-0,4 dtk/km',
            tone: 'good',
          },
        ],
      }),
      activeTarget: makeTarget(),
      now: NOW,
    });

    const allTexts = [out.headline, ...out.highlights.map((h) => h.text)].join(' ');
    assert.doesNotMatch(allTexts, /\b0 dtk\/km\b/);
    assert.doesNotMatch(allTexts, /\b0 bpm\b/);

    // Pastikan en-dash kata gabung "Lari–Jalan" tidak terhapus saat dipakai di narasi H2H
    const outCompound = buildAnalyticsNarrative({
      status30d: makeStatus({ badge: 'Adaptasi Stabil' }),
      headToHead: makeH2H({ workoutTypeLabel: 'Lari–Jalan' }),
      activeTarget: makeTarget(),
      now: NOW,
    });
    const good = outCompound.highlights.find((h) => h.kind === 'good');
    assert.ok(good);
    assert.match(good.text, /Lari–Jalan/);
  });

  it('Duplikasi H2H vs agregat (angka berbeda tetap tampil) dan regresi cadence tersaring tepat', () => {
    // Pace agregat melambat +16 dtk/km (di headline), H2H pace melambat +6 dtk/km (angka berbeda -> tetap tampil)
    const distinct = buildAnalyticsNarrative({
      status30d: makeStatus({
        badge: 'Butuh Pemulihan',
        tone: 'warn',
        easyPace: { currentSec: 496, previousSec: 480, deltaSec: 16 },
        aerobicEf: {
          currentEf: 0.9,
          previousEf: 0.91,
          deltaPct: -1.1,
          currentAvgHr: 146,
          previousAvgHr: 145,
          hrDeltaBpm: 1,
        },
        ewmaAcwr: 1.05,
        cadence: { currentSpm: 164, previousSpm: 164, deltaSpm: 0, targetStatus: 'optimal' },
      }),
      headToHead: makeH2H({
        rows: [
          {
            id: 'pace',
            label: 'Pace Rata-rata',
            latestDisplay: '8:06 /km',
            baselineDisplay: '8:00 /km',
            deltaDisplay: '+6 dtk/km',
            tone: 'bad',
          },
          {
            id: 'cadence_step',
            label: 'Kadens & Langkah',
            latestDisplay: '158 spm',
            baselineDisplay: '164 spm',
            deltaDisplay: '-6 spm',
            tone: 'bad',
          },
        ],
      }),
      activeTarget: makeTarget(),
      now: NOW,
    });

    assert.match(distinct.headline, /\+16 dtk\/km/);
    const watch = distinct.highlights.find((h) => h.kind === 'watch');
    assert.ok(watch, 'Regresi H2H dengan angka berbeda tetap harus tampil di watch');
    assert.match(watch.text, /\+6 dtk\/km/);
    assert.match(watch.text, /kadens turun 6 spm/);

    // Pace H2H identik (+16 dtk/km) -> disaring agar tidak mengulang angka di headline
    const sameVal = buildAnalyticsNarrative({
      status30d: makeStatus({
        badge: 'Butuh Pemulihan',
        tone: 'warn',
        easyPace: { currentSec: 496, previousSec: 480, deltaSec: 16 },
        aerobicEf: {
          currentEf: 0.9,
          previousEf: 0.91,
          deltaPct: -1.1,
          currentAvgHr: 146,
          previousAvgHr: 145,
          hrDeltaBpm: 1,
        },
        ewmaAcwr: 1.05,
        cadence: { currentSpm: 164, previousSpm: 164, deltaSpm: 0, targetStatus: 'optimal' },
      }),
      headToHead: makeH2H({
        rows: [
          {
            id: 'pace',
            label: 'Pace Rata-rata',
            latestDisplay: '8:16 /km',
            baselineDisplay: '8:00 /km',
            deltaDisplay: '+16 dtk/km',
            tone: 'bad',
          },
        ],
      }),
      activeTarget: makeTarget(),
      now: NOW,
    });
    assert.equal(sameVal.highlights.some((h) => h.kind === 'watch'), false);
  });

  it('Target warning: hasTarget false, basisDateMs null, dan kombinasi usang + lebih lambat', () => {
    const status30d = makeStatus({
      easyPace: { currentSec: 480, previousSec: 480, deltaSec: 0 },
    });
    const noH2H = makeH2H({ available: false, rows: [] });

    const noTarget = buildAnalyticsNarrative({
      status30d,
      headToHead: noH2H,
      activeTarget: makeTarget({ hasTarget: false, basisDateMs: NOW - 60 * DAY_MS }),
      now: NOW,
    });
    assert.equal(noTarget.targetWarning, null);

    const nullBasis = buildAnalyticsNarrative({
      status30d,
      headToHead: noH2H,
      activeTarget: makeTarget({ basisDateMs: null, estimatedPaceSecPerKm: 450 }),
      now: NOW,
    });
    assert.equal(nullBasis.targetWarning, null);

    const both = buildAnalyticsNarrative({
      status30d,
      headToHead: noH2H,
      activeTarget: makeTarget({
        basisDateMs: NOW - 55 * DAY_MS,
        windowDays: 42,
        estimatedPaceSecPerKm: 525,
      }),
      now: NOW,
    });
    assert.ok(both.targetWarning);
    assert.match(both.targetWarning, /55 hari lalu/);
    assert.match(both.targetWarning, /lebih lambat/i);
    assert.match(both.targetWarning, /8:45\/km/);
    assert.match(both.targetWarning, /8:00\/km/);
  });

  it('Berkembang Positif via kadens saja dan Butuh Pemulihan via hrDelta >= 5 dengan easyPaceDelta = 1', () => {
    const cadenceOnly = buildAnalyticsNarrative({
      status30d: makeStatus({
        badge: 'Berkembang Positif',
        tone: 'good',
        easyPace: { currentSec: 480, previousSec: 480, deltaSec: 0 },
        aerobicEf: {
          currentEf: 0.92,
          previousEf: 0.92,
          deltaPct: 0.2,
          currentAvgHr: 145,
          previousAvgHr: 145,
          hrDeltaBpm: 0,
        },
        cadence: { currentSpm: 165, previousSpm: 160, deltaSpm: 5, targetStatus: 'optimal' },
      }),
      headToHead: makeH2H({ available: false, rows: [] }),
      activeTarget: makeTarget(),
      now: NOW,
    });
    assert.match(cadenceOnly.headline, /kadens meningkat \+5 spm/i);
    assert.doesNotMatch(cadenceOnly.headline, /30 hari/i);

    const hrTriggered = buildAnalyticsNarrative({
      status30d: makeStatus({
        badge: 'Butuh Pemulihan',
        tone: 'warn',
        easyPace: { currentSec: 481, previousSec: 480, deltaSec: 1 },
        aerobicEf: {
          currentEf: 0.91,
          previousEf: 0.92,
          deltaPct: -1.1,
          currentAvgHr: 151,
          previousAvgHr: 145,
          hrDeltaBpm: 6,
        },
      }),
      headToHead: makeH2H({ available: false, rows: [] }),
      activeTarget: makeTarget(),
      now: NOW,
    });
    assert.match(hrTriggered.headline, /\+1 dtk\/km/);
    assert.match(hrTriggered.headline, /\+6 bpm/);
    // Pastikan +6 bpm tidak diulang di sorotan watch
    const watch = hrTriggered.highlights.find((h) => h.kind === 'watch');
    if (watch) {
      assert.doesNotMatch(watch.text, /\+6 bpm/);
    }
  });

  it('Batch 2: parseHeadToHeadDeltas mem-parsing delta tunggal secara konsisten', () => {
    const parsed = parseHeadToHeadDeltas(makeH2H());
    assert.equal(parsed.paceSecDelta, -12);
    assert.equal(parsed.hrBpmDelta, -7);
    assert.equal(parsed.efPctDelta, 3.4);
    assert.equal(parsed.cadenceSpmDelta, 2);

    const unavailable = parseHeadToHeadDeltas(makeH2H({ available: false }));
    assert.deepEqual(unavailable, {
      paceSecDelta: null,
      hrBpmDelta: null,
      efPctDelta: null,
      cadenceSpmDelta: null,
    });

    const neutral = parseHeadToHeadDeltas(
      makeH2H({
        rows: [
          {
            id: 'pace',
            label: 'Pace',
            latestDisplay: '8:00 /km',
            baselineDisplay: '8:00 /km',
            deltaDisplay: 'Sama',
            tone: 'neutral',
          },
          {
            id: 'hr',
            label: 'HR',
            latestDisplay: '–',
            baselineDisplay: '–',
            deltaDisplay: '–',
            tone: 'neutral',
          },
          {
            id: 'ef',
            label: 'EF',
            latestDisplay: '0,90',
            baselineDisplay: '0,91',
            deltaDisplay: '\u22121,1%',
            tone: 'neutral',
          },
        ],
      }),
    );
    assert.equal(neutral.paceSecDelta, null);
    assert.equal(neutral.hrBpmDelta, null);
    assert.equal(neutral.efPctDelta, -1.1);
    assert.equal(neutral.cadenceSpmDelta, null);
  });
});

