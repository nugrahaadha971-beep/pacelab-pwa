import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { getDisplayZoneBpm, type WorkoutBlock } from '../engine/planner/workoutTypes.ts';
import {
  buildFallbackGarminBlocks,
  buildGarminBlockSummaryLine,
  buildGarminMiniList,
  buildSessionGuidancePack,
  buildSessionHeroSpec,
  describeRpe,
  flattenInteractiveGarminBlocks,
  pickDefaultGarminSegmentId,
  resolveSessionModalCategory,
  type SessionLikeForGuide,
} from '../engine/planner/sessionModalGuide.ts';

const MAX_HR = 195;
const REST_HR = 59;

const BASE_SESSIONS: Record<
  'recovery' | 'easy' | 'long' | 'tempo' | 'vo2max' | 'race',
  SessionLikeForGuide
> = {
  recovery: {
    kind: 'recovery',
    name: 'Recovery Z1',
    zone: 1,
    sessionPattern: 'recovery',
    durationMin: 25,
    distanceKm: null,
  },
  easy: {
    kind: 'recovery',
    name: 'Easy Z2',
    zone: 2,
    sessionPattern: 'easy',
    durationMin: 35,
    distanceKm: null,
  },
  long: {
    kind: 'long',
    name: 'Long Run Z2',
    zone: 2,
    sessionPattern: 'long',
    durationMin: 60,
    distanceKm: null,
  },
  tempo: {
    kind: 'speed',
    name: 'Cruise Tempo',
    zone: 3,
    sessionPattern: 'tempo',
    durationMin: 40,
    distanceKm: null,
  },
  vo2max: {
    kind: 'speed',
    name: 'Interval VO2max 4×3m',
    zone: 5,
    sessionPattern: 'vo2max',
    durationMin: 36,
    distanceKm: null,
  },
  race: {
    kind: 'race',
    name: '5K Hari Lomba',
    zone: 4,
    sessionPattern: 'race',
    durationMin: 30,
    distanceKm: 5,
  },
};

test('setiap jenis sesi memetakan metrik primer hero dan panduan teknik/eksekusi spesifik kategori', () => {
  const z1 = getDisplayZoneBpm(1, MAX_HR, REST_HR);
  const z2 = getDisplayZoneBpm(2, MAX_HR, REST_HR);
  const z3 = getDisplayZoneBpm(3, MAX_HR, REST_HR);
  const z4 = getDisplayZoneBpm(4, MAX_HR, REST_HR);
  const z5 = getDisplayZoneBpm(5, MAX_HR, REST_HR);

  const recHero = buildSessionHeroSpec({
    session: BASE_SESSIONS.recovery,
    maxHr: MAX_HR,
    restingHr: REST_HR,
    displayDurationMin: 25,
    displayDistanceKm: null,
    paceText: null,
    cadenceText: null,
    cadenceEstimated: true,
  });
  assert.equal(resolveSessionModalCategory(BASE_SESSIONS.recovery), 'recovery');
  assert.equal(recHero.primary.value, `${z1[0]}–${z1[1]} bpm`);
  assert.equal(recHero.supporting.length, 2);
  assert.equal(recHero.supporting[0].value, '25 mnt');

  const easyHero = buildSessionHeroSpec({
    session: BASE_SESSIONS.easy,
    maxHr: MAX_HR,
    restingHr: REST_HR,
    displayDurationMin: 35,
    displayDistanceKm: null,
    paceText: null,
    cadenceText: null,
    cadenceEstimated: true,
  });
  assert.equal(easyHero.primary.value, `${z2[0]}–${z2[1]} bpm`);
  assert.match(easyHero.supporting[0].value, /HR Z2/i);
  assert.match(easyHero.supporting[1].value, /3–4/);

  const longHero = buildSessionHeroSpec({
    session: BASE_SESSIONS.long,
    maxHr: MAX_HR,
    restingHr: REST_HR,
    displayDurationMin: 60,
    displayDistanceKm: null,
    paceText: null,
    cadenceText: null,
    cadenceEstimated: true,
  });
  assert.equal(longHero.primary.label, 'Durasi + HR Z2');
  assert.equal(longHero.primary.value, '60 mnt');
  assert.match(longHero.primary.sub ?? '', new RegExp(`${z2[0]}–${z2[1]}`));
  assert.match(longHero.supporting[1].value, /4–5/);

  const tempoHero = buildSessionHeroSpec({
    session: BASE_SESSIONS.tempo,
    maxHr: MAX_HR,
    restingHr: REST_HR,
    displayDurationMin: 40,
    displayDistanceKm: null,
    paceText: '5:30–5:50 /km',
    paceSourceLabel: 'est. dari riwayat Z2',
    cadenceText: null,
    cadenceEstimated: false,
  });
  assert.equal(tempoHero.primary.label, 'HR Z3–Z4 · Est. Pace');
  assert.equal(tempoHero.primary.value, '5:30–5:50 /km');
  assert.match(tempoHero.primary.sub ?? '', new RegExp(`${z3[0]}–${z4[1]}`));
  assert.match(tempoHero.primary.sub ?? '', /est\. dari riwayat Z2/i);
  assert.match(tempoHero.supporting[1].value, /7/);

  const easyHeroWithPace = buildSessionHeroSpec({
    session: BASE_SESSIONS.easy,
    maxHr: MAX_HR,
    restingHr: REST_HR,
    displayDurationMin: 35,
    displayDistanceKm: null,
    paceText: '6:50–7:20 /km',
    paceSourceLabel: 'riwayat zona 60 hari',
    cadenceText: null,
    cadenceEstimated: true,
  });
  assert.equal(easyHeroWithPace.supporting[0].label, 'Est. Pace');
  assert.equal(easyHeroWithPace.supporting[0].sub, 'riwayat zona 60 hari');

  const recHeroWithPace = buildSessionHeroSpec({
    session: BASE_SESSIONS.recovery,
    maxHr: MAX_HR,
    restingHr: REST_HR,
    displayDurationMin: 25,
    displayDistanceKm: null,
    paceText: '7:40–8:05 /km',
    paceSourceLabel: 'est. dari riwayat Z2',
    cadenceText: null,
    cadenceEstimated: true,
  });
  assert.match(recHeroWithPace.summaryNote ?? '', /Est\. Pace: 7:40–8:05 \/km · est\. dari riwayat Z2/);

  const vo2HeroWithPace = buildSessionHeroSpec({
    session: BASE_SESSIONS.vo2max,
    maxHr: MAX_HR,
    restingHr: REST_HR,
    displayDurationMin: 36,
    displayDistanceKm: null,
    paceText: '4:45–5:00 /km',
    paceSourceLabel: 'est. dari riwayat Z2',
    cadenceText: '170–176 spm',
    cadenceEstimated: true,
  });
  assert.equal(vo2HeroWithPace.primary.label, 'Est. Pace Kerja');
  assert.equal(vo2HeroWithPace.primary.value, '4:45–5:00 /km');
  assert.equal(vo2HeroWithPace.primary.sub, 'est. dari riwayat Z2');
  assert.match(vo2HeroWithPace.supporting[0].value, new RegExp(`${z4[0]}–${z5[1]}`));
  assert.equal(vo2HeroWithPace.supporting[1].value, '170–176 spm');
  assert.match(vo2HeroWithPace.supporting[1].sub ?? '', /estimasi/i);

  const raceHero = buildSessionHeroSpec({
    session: BASE_SESSIONS.race,
    maxHr: MAX_HR,
    restingHr: REST_HR,
    displayDurationMin: 30,
    displayDistanceKm: 5,
    paceText: null,
    racePaceText: '6:00 /km',
    raceDistanceLabel: '5K',
    cadenceText: null,
    cadenceEstimated: false,
  });
  assert.equal(raceHero.primary.label, 'Target Pace Lomba');
  assert.equal(raceHero.primary.value, '6:00 /km');
  assert.equal(raceHero.supporting[1].label, 'Strategi Split');

  // Fokus Teknik (<=3) & Tips Eksekusi (<=3) unik per kategori
  const categories = ['recovery', 'easy', 'long', 'tempo', 'vo2max', 'race'] as const;
  const firstCueSet = new Set<string>();
  const firstTipTitleSet = new Set<string>();
  for (const cat of categories) {
    const pack = buildSessionGuidancePack(BASE_SESSIONS[cat], 164, BASE_SESSIONS[cat].durationMin);
    assert.ok(pack.formCues.length >= 1 && pack.formCues.length <= 3, `${cat} formCues <= 3`);
    assert.ok(
      pack.executionTips.length >= 1 && pack.executionTips.length <= 3,
      `${cat} executionTips <= 3`,
    );
    firstCueSet.add(pack.formCues[0]);
    firstTipTitleSet.add(pack.executionTips[0].title);
  }
  assert.equal(firstCueSet.size, categories.length, 'Setiap kategori punya Fokus Teknik unik');
  assert.equal(firstTipTitleSet.size, categories.length, 'Setiap kategori punya Tips Eksekusi unik');
});

test('saat pace null: sesi non-race bebas placeholder pace/jarak semu, sedangkan race tetap tampilkan target pace lomba', () => {
  const nonRaceCats = ['recovery', 'easy', 'long', 'tempo', 'vo2max'] as const;
  for (const cat of nonRaceCats) {
    const hero = buildSessionHeroSpec({
      session: BASE_SESSIONS[cat],
      maxHr: MAX_HR,
      restingHr: REST_HR,
      displayDurationMin: BASE_SESSIONS[cat].durationMin ?? null,
      displayDistanceKm: null,
      paceText: null,
      cadenceText: cat === 'vo2max' ? '168–174 spm' : null,
      cadenceEstimated: true,
    });
    const allTexts = [
      hero.primary.value,
      hero.primary.sub ?? '',
      ...hero.supporting.flatMap((s) => [s.value, s.sub ?? '']),
    ].join(' ');
    assert.doesNotMatch(allTexts, /\/km|0:00|null|0\.0 km|—/, `${cat} tidak boleh tampilkan placeholder pace/jarak`);
  }

  const vo2Fallback = buildSessionHeroSpec({
    session: BASE_SESSIONS.vo2max,
    maxHr: MAX_HR,
    restingHr: REST_HR,
    displayDurationMin: 36,
    displayDistanceKm: null,
    paceText: null,
    cadenceText: null,
    cadenceEstimated: true,
  });
  assert.match(vo2Fallback.primary.value, /RPE 8–9/);

  const recFallback = buildSessionHeroSpec({
    session: { ...BASE_SESSIONS.recovery, ignoreHr: true },
    maxHr: MAX_HR,
    restingHr: REST_HR,
    displayDurationMin: 25,
    displayDistanceKm: null,
    paceText: null,
    cadenceText: null,
    cadenceEstimated: true,
  });
  assert.match(recFallback.primary.value, /RPE 2–3/);

  const raceHero = buildSessionHeroSpec({
    session: BASE_SESSIONS.race,
    maxHr: MAX_HR,
    restingHr: REST_HR,
    displayDurationMin: 45,
    displayDistanceKm: 5,
    paceText: null,
    racePaceText: '9:00 /km',
    raceDistanceLabel: '5K',
    cadenceText: null,
    cadenceEstimated: false,
  });
  assert.equal(raceHero.primary.value, '9:00 /km');
});

test('blok Garmin interaktif merangkum 1 baris WU·Kerja·CD dan memberi catatan Abaikan HR di rep 1 untuk VO2max', () => {
  const blocks: WorkoutBlock[] = [
    {
      type: 'step',
      id: 'wu',
      kind: 'warmup',
      durationType: 'time',
      durationValue: 600,
      targetType: 'hr_zone',
      hrZone: 2,
    },
    {
      type: 'repeat',
      id: 'rep',
      count: 4,
      steps: [
        {
          type: 'step',
          id: 'work',
          kind: 'run',
          durationType: 'time',
          durationValue: 180,
          targetType: 'hr_zone',
          hrZone: 5,
          rpeRange: [8, 9],
        },
        {
          type: 'step',
          id: 'rec',
          kind: 'recover',
          durationType: 'time',
          durationValue: 180,
          targetType: 'hr_zone',
          hrZone: 1,
        },
      ],
    },
    {
      type: 'step',
      id: 'cd',
      kind: 'cooldown',
      durationType: 'time',
      durationValue: 300,
      targetType: 'hr_zone',
      hrZone: 1,
    },
  ];

  const summary = buildGarminBlockSummaryLine(blocks);
  assert.equal(summary, 'WU 10m · 4×(3m Kerja / 3m Pulih) · CD 5m');

  const segments = flattenInteractiveGarminBlocks(blocks, MAX_HR, REST_HR, 'vo2max');
  assert.equal(segments.length, 10); // 1 WU + 4*(work+rec) + 1 CD
  const firstWork = segments.find((s) => s.kind === 'run');
  assert.ok(firstWork);
  assert.equal(pickDefaultGarminSegmentId(segments), firstWork.id);
  assert.equal(firstWork.paceText, null, 'Tidak boleh mengarang pace pada blok tanpa paceRange');
  assert.match(firstWork.note ?? '', /Abaikan HR di rep 1/i);

  const secondWork = segments.filter((s) => s.kind === 'run')[1];
  assert.doesNotMatch(secondWork?.note ?? '', /Abaikan HR di rep 1/i);

  // Label deskriptif RPE 1..10 selalu tersedia
  for (let r = 1; r <= 10; r++) {
    assert.ok(describeRpe(r).length > 5);
  }
});

test('ScheduleSessionModal menghapus Target Terukur, menutup Aturan Jadwal default, memakai palet LAJU & z-index aman', () => {
  const src = readFileSync(new URL('./ScheduleSessionModal.tsx', import.meta.url), 'utf8');

  assert.equal(src.includes('Target Terukur'), false, 'Blok Target Terukur tidak boleh dirender lagi');
  assert.match(src, /<details[^>]*>[\s\S]*Aturan Jadwal/, 'Aturan Jadwal harus memakai accordion <details>');
  assert.doesNotMatch(src, /<details[^>]*\bopen\b/, 'Accordion Aturan Jadwal harus tertutup secara default');
  assert.match(src, /z-\[100\]/, 'Overlay modal harus di atas bottom nav');
  assert.match(src, /overflow-y-auto/, 'Area konten modal harus scrollable');
  assert.match(src, /min-h-0/, 'Area scroll harus memiliki min-h-0');
  assert.match(src, /pb-6/, 'Area scroll harus memiliki padding bawah pb-6');
  assert.match(src, /safe-area-inset-bottom/, 'Modal harus menghormati safe-area-inset-bottom');
  assert.match(src, /#0D0E0C/);
  assert.match(src, /#171916/);
  assert.match(src, /#262A24/);
  assert.match(src, /\b(?:bg|text|border)-accent\b/);
  assert.match(src, /type="range"/, 'Tab Input Hasil harus menyediakan slider RPE 1-10');
  assert.match(src, /Input Hasil &amp; Selesaikan Sesi/, 'CTA harus terhubung ke alur Input Hasil & Selesaikan Sesi');
  assert.match(src, /buildFallbackGarminBlocks/, 'Modal harus membuat fallback blok Garmin saat structuredSteps kosong');
  assert.match(src, /buildGarminMiniList/, 'Modal harus merender daftar mini siap-input Garmin di atas grafik bar');
  assert.match(src, /activeGarminSegment\.paceLabel/, 'Detail box di bawah bar harus memakai label dinamis Est. Pace / Target Pace');
});

test('semua 6 jenis sesi menghasilkan blok Garmin fallback dan daftar mini siap-input seragam meski structuredSteps kosong', () => {
  const z1 = getDisplayZoneBpm(1, MAX_HR, REST_HR);
  const z2 = getDisplayZoneBpm(2, MAX_HR, REST_HR);
  const z3 = getDisplayZoneBpm(3, MAX_HR, REST_HR);
  const z4 = getDisplayZoneBpm(4, MAX_HR, REST_HR);

  const cats = ['recovery', 'easy', 'long', 'tempo', 'vo2max', 'race'] as const;

  // Kasus 1: dengan Est. Pace / Target Pace
  for (const cat of cats) {
    const isRace = cat === 'race';
    const blocks = buildFallbackGarminBlocks({
      category: cat,
      durationMin: BASE_SESSIONS[cat].durationMin,
      distanceKm: BASE_SESSIONS[cat].distanceKm,
      maxHr: MAX_HR,
      restingHr: REST_HR,
      estPaceRange: isRace ? null : [360, 380],
      racePaceRange: isRace ? [330, 330] : null,
      raceDistanceKm: isRace ? 5 : null,
    });
    assert.ok(blocks.length > 0, `${cat} harus memiliki blok Garmin fallback`);

    const rows = buildGarminMiniList(blocks, MAX_HR, REST_HR, cat, {
      estPaceRange: isRace ? null : [360, 380],
      racePaceText: isRace ? '5:30 /km' : null,
      raceDistanceKm: isRace ? 5 : null,
    });
    assert.ok(rows.length > 0, `${cat} harus memiliki baris daftar mini Garmin`);

    const joined = rows.map((r) => r.text).join(' | ');
    if (cat === 'recovery') {
      assert.match(joined, new RegExp(`Utama · 25m · Z1 \\(${z1[0]}–${z1[1]} bpm\\) · Est\\. 6:00–6:20/km`));
    } else if (cat === 'easy') {
      assert.match(joined, /WU 5m Z1/);
      assert.match(joined, new RegExp(`Utama · 30m · Z2 \\(${z2[0]}–${z2[1]} bpm\\) · Est\\. 6:00–6:20/km`));
    } else if (cat === 'long') {
      assert.match(joined, /WU 5m Z1/);
      assert.match(joined, new RegExp(`Utama · 55m · Z2 \\(${z2[0]}–${z2[1]} bpm\\) · Est\\. 6:00–6:20/km`));
    } else if (cat === 'tempo') {
      assert.match(joined, /WU 10m Z2/);
      assert.match(joined, new RegExp(`Utama · 25m · Z3–Z4 \\(${z3[0]}–${z4[1]} bpm\\) · Est\\. 6:00–6:20/km`));
      assert.match(joined, /CD 5m Z1/);
    } else if (cat === 'vo2max') {
      assert.match(joined, new RegExp(`WU 8m Z2 \\(${z2[0]}–${z2[1]} bpm\\)`));
      assert.match(joined, new RegExp(`× \\(Kerja 2m · Z4 \\(${z4[0]}–${z4[1]} bpm\\) · Est\\. 6:00–6:20/km / Pulih 2m · Z1–Z2\\)`));
      assert.match(joined, new RegExp(`CD 5m Z1 \\(${z1[0]}–${z1[1]} bpm\\)`));
    } else if (cat === 'race') {
      assert.match(joined, /WU 10m Z1–Z2/);
      assert.match(joined, /Lomba 5 km · Target Pace 5:30\/km · Target HR/);
      assert.doesNotMatch(joined, /Est\./, 'Race Day harus memakai Target Pace, bukan Est.');
    }

    const segs = flattenInteractiveGarminBlocks(
      blocks,
      MAX_HR,
      REST_HR,
      cat,
      isRace ? null : [360, 380],
    );
    assert.ok(segs.length > 0);
    const workSeg = segs.find((s) => s.kind === 'run');
    assert.ok(workSeg);
    assert.equal(workSeg.paceLabel, isRace ? 'Target Pace' : 'Est. Pace');
  }

  // Kasus 2: tanpa riwayat (Est. Pace null) -> tidak ada "Est. .../km" maupun jarak fiktif pada sesi non-race
  const nonRaceCats = ['recovery', 'easy', 'long', 'tempo', 'vo2max'] as const;
  for (const cat of nonRaceCats) {
    const blocks = buildFallbackGarminBlocks({
      category: cat,
      durationMin: BASE_SESSIONS[cat].durationMin,
      distanceKm: null,
      maxHr: MAX_HR,
      restingHr: REST_HR,
      estPaceRange: null,
    });
    const rows = buildGarminMiniList(blocks, MAX_HR, REST_HR, cat, {
      estPaceRange: null,
    });
    const joined = rows.map((r) => r.text).join(' | ');
    assert.ok(rows.length > 0, `${cat} tetap punya mini-list tanpa riwayat`);
    assert.doesNotMatch(joined, /Est\.|\/km|\b\d+(\.\d+)?\s*km\b/i, `${cat} tidak boleh tampilkan Est. .../km atau jarak fiktif`);

    const segs = flattenInteractiveGarminBlocks(blocks, MAX_HR, REST_HR, cat, null);
    const workSeg = segs.find((s) => s.kind === 'run');
    assert.equal(workSeg?.paceText, null, `${cat} segmen kerja harus null bila tanpa riwayat`);
  }
});

test('ScheduleSessionModal memisahkan tombol transisi Panduan dan tombol submit manual agar tidak auto-save', () => {
  const src = readFileSync(new URL('./ScheduleSessionModal.tsx', import.meta.url), 'utf8');

  assert.match(src, /key="panduan-to-input"/, 'Tombol pindah tab harus memiliki key unik');
  assert.match(src, /key="manual-submit"/, 'Tombol submit manual harus memiliki key unik');
  assert.match(src, /key="import-label"/, 'Label impor file harus memiliki key unik');
  assert.match(src, /data-action="manual-submit"/, 'Tombol submit harus menandai aksi eksplisit');
  assert.match(
    src,
    /if \(tab !== 'input' \|\| inputMode !== 'manual'\) return;/,
    'handleManualSubmit harus menolak submit saat tab bukan input manual',
  );
  assert.match(
    src,
    /submitter\.getAttribute\('data-action'\) !== 'manual-submit'/,
    'handleManualSubmit harus memvalidasi submitter berasal dari tombol simpan eksplisit',
  );
  assert.match(
    src,
    /onClick=\{\(e\) => \{\s*e\.preventDefault\(\);\s*setTab\('input'\);\s*\}\}/,
    'Transisi Panduan ke Input harus memanggil e.preventDefault()',
  );
});

