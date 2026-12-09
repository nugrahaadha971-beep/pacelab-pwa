import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { WorkoutBlock } from '../plans/workoutTypes.ts';
import {
  clampCustomHrBpm,
  finalizeWorkoutBlocks,
  normalizeCompactKm,
  normalizeCustomHrRange,
  normalizeDistanceMeters,
  normalizePaceRangeDraft,
  normalizeTimeDurationSec,
} from './workoutBuilderUtils.ts';
import { parseStructuredSessionNotes } from './sessionNotesParser.ts';

describe('workoutBuilderUtils numeric draft normalization', () => {
  it('clampCustomHrBpm memvalidasi batas 40–230 bpm dan fallback saat input kosong', () => {
    assert.equal(clampCustomHrBpm('132', 165), 132);
    assert.equal(clampCustomHrBpm('20', 165), 40);
    assert.equal(clampCustomHrBpm('260', 185), 230);
    assert.equal(clampCustomHrBpm('', 165), 165);
    assert.equal(clampCustomHrBpm('abc', 170), 170);
  });

  it('normalizeCustomHrRange menunda sinkronisasi hrMin <= hrMax ke blur/save dengan batas 40–230', () => {
    assert.deepEqual(normalizeCustomHrRange('132', '155', [165, 185], 'min'), [132, 155]);
    assert.deepEqual(normalizeCustomHrRange('180', '170', [165, 185], 'min'), [180, 180]);
    assert.deepEqual(normalizeCustomHrRange('180', '150', [165, 185], 'max'), [150, 150]);
    assert.deepEqual(normalizeCustomHrRange('25', '250', [165, 185]), [40, 230]);
    assert.deepEqual(normalizeCustomHrRange('', '180', [165, 185]), [165, 180]);
  });

  it('normalizeTimeDurationSec dan normalizeDistanceMeters & normalizeCompactKm aman untuk draft string', () => {
    assert.equal(normalizeTimeDurationSec('10', '0', 300), 600);
    assert.equal(normalizeTimeDurationSec('0', '2', 300), 5);
    assert.equal(normalizeTimeDurationSec('', '45', 300), 345);
    assert.equal(normalizeDistanceMeters('400', 1000), 400);
    assert.equal(normalizeDistanceMeters('0', 1000), 1);
    assert.equal(normalizeDistanceMeters('', 1000), 1000);
    assert.equal(normalizeCompactKm('10,5', 5), 10.5);
    assert.equal(normalizeCompactKm('', 5), 5);
  });

  it('normalizePaceRangeDraft mem-parse MM:SS dan menjaga pace cepat <= pace lambat', () => {
    assert.deepEqual(normalizePaceRangeDraft('4:15', '4:35', [270, 290], 'min'), [255, 275]);
    assert.deepEqual(normalizePaceRangeDraft('5:00', '4:40', [270, 290], 'min'), [300, 300]);
    assert.deepEqual(normalizePaceRangeDraft('invalid', '4:40', [270, 290], 'max'), [270, 280]);
  });

  it('finalizeWorkoutBlocks menerapkan draft tertunda pada langkah & repeat block saat disimpan', () => {
    const blocks: WorkoutBlock[] = [
      {
        id: 'w1',
        type: 'step',
        kind: 'warmup',
        durationType: 'time',
        durationValue: 300,
        targetType: 'custom_hr',
        hrRange: [165, 185],
      },
      {
        id: 'r1',
        type: 'repeat',
        count: 4,
        steps: [
          {
            id: 's1',
            type: 'step',
            kind: 'run',
            durationType: 'distance',
            durationValue: 1000,
            targetType: 'pace',
            paceRange: [270, 290],
          },
        ],
      },
    ];

    const finalized = finalizeWorkoutBlocks(blocks, {
      w1: { hrMin: '132', hrMax: '148', min: '12', sec: '30' },
      s1: { dist: '800', paceMin: '4:05', paceMax: '4:20' },
    });

    assert.equal(finalized[0].type, 'step');
    if (finalized[0].type === 'step') {
      assert.deepEqual(finalized[0].hrRange, [132, 148]);
      assert.equal(finalized[0].durationValue, 750);
    }
    assert.equal(finalized[1].type, 'repeat');
    if (finalized[1].type === 'repeat') {
      assert.equal(finalized[1].steps[0].durationValue, 800);
      assert.deepEqual(finalized[1].steps[0].paceRange, [245, 260]);
    }
  });
});

describe('parseStructuredSessionNotes', () => {
  it('memisahkan label panduan terstruktur tanpa memecah rasio 3:3, 2:2, 80:20, atau pace 5:30/km', () => {
    const raw =
      'Eksekusi: Lari 80:20 di pace 5:30/km. Teknik Napas: Pola 3:3 saat easy dan 2:2 saat push. Kadens & Postur: Bahu rileks, 174 spm. Latihan Berdiri: 2x12 calf raise. Strategi Pacing 5K: Negatif split. Hidrasi: Minum 200ml.';
    const parsed = parseStructuredSessionNotes(raw);

    assert.equal(parsed.isLong, true);
    assert.equal(parsed.items.length, 6);
    assert.deepEqual(parsed.items[0], {
      label: 'Eksekusi:',
      body: 'Lari 80:20 di pace 5:30/km.',
      tone: 'lime',
    });
    assert.deepEqual(parsed.items[1], {
      label: 'Teknik Napas:',
      body: 'Pola 3:3 saat easy dan 2:2 saat push.',
      tone: 'lime',
    });
    assert.deepEqual(parsed.items[2], {
      label: 'Kadens & Postur:',
      body: 'Bahu rileks, 174 spm.',
      tone: 'sky',
    });
    assert.deepEqual(parsed.items[3], {
      label: 'Latihan Berdiri:',
      body: '2x12 calf raise.',
      tone: 'lime',
    });
    assert.deepEqual(parsed.items[4], {
      label: 'Strategi Pacing 5K:',
      body: 'Negatif split.',
      tone: 'lime',
    });
    assert.deepEqual(parsed.items[5], {
      label: 'Hidrasi:',
      body: 'Minum 200ml.',
      tone: 'sky',
    });
  });

  it('menghitung isLong false untuk catatan pendek <= 3 baris dan mengosongkan catatan kosong', () => {
    const empty = parseStructuredSessionNotes('   ');
    assert.deepEqual(empty, { items: [], isLong: false });

    const short = parseStructuredSessionNotes('Teknik Napas: Pola 3:3 rileks.\nKadens: Langkah ringan.');
    assert.equal(short.items.length, 2);
    assert.equal(short.isLong, false);
  });
});
