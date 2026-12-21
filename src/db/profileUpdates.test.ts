import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UserProfile } from '../analytics/types.ts';
import { parseBackup } from './validate.ts';
import {
  formatRaceDateInput,
  formatTargetTimeInput,
  mergeProfilePhysiology,
  mergeProfileTarget,
  parseRaceDateInput,
  parseTargetTimeInput,
} from './profileUpdates.ts';

const baseProfile: UserProfile = {
  id: 'default',
  age: 32,
  restingHr: 56,
  maxHr: 186,
  hrMethod: 'hrr',
  sex: 'male',
  targetDistance: '5K',
  targetRaceDate: Date.UTC(2027, 2, 31), // 2027-03-31
  targetTimeSec: 49 * 60, // 49:00
  weeklyTargetKm: 24,
};

describe('profileUpdates (pemisahan Profil vs Target)', () => {
  it('simpan perubahan fisiologis Profil tidak menghapus atau mengubah 4 field target tersimpan', () => {
    const customExisting: UserProfile = {
      ...baseProfile,
      targetDistance: '15K',
      customDistanceKm: 15,
    };

    const updated = mergeProfilePhysiology(customExisting, {
      age: 33,
      restingHr: 54,
      maxHr: 192,
      hrMethod: 'hrmax',
      sex: 'female',
    });

    assert.equal(updated.age, 33);
    assert.equal(updated.restingHr, 54);
    assert.equal(updated.maxHr, 192);
    assert.equal(updated.hrMethod, 'hrmax');
    assert.equal(updated.sex, 'female');

    // 4 field target + customDistanceKm harus tetap utuh
    assert.equal(updated.targetDistance, '15K');
    assert.equal(updated.customDistanceKm, 15);
    assert.equal(updated.targetRaceDate, baseProfile.targetRaceDate);
    assert.equal(updated.targetTimeSec, baseProfile.targetTimeSec);
    assert.equal(updated.weeklyTargetKm, baseProfile.weeklyTargetKm);
  });

  it('simpan target baru di Target tidak mengubah data fisiologis Profil dan membersihkan customDistanceKm saat pindah ke jarak standar', () => {
    const withCustom: UserProfile = {
      ...baseProfile,
      targetDistance: '7.5K',
      customDistanceKm: 7.5,
    };

    const updated = mergeProfileTarget(withCustom, {
      targetDistance: '10K',
      targetRaceDate: Date.UTC(2027, 5, 15),
      targetTimeSec: 65 * 60,
      weeklyTargetKm: 32,
    });

    // Target berubah
    assert.equal(updated.targetDistance, '10K');
    assert.equal(updated.customDistanceKm, undefined);
    assert.equal(updated.targetRaceDate, Date.UTC(2027, 5, 15));
    assert.equal(updated.targetTimeSec, 65 * 60);
    assert.equal(updated.weeklyTargetKm, 32);

    // Data fisiologis tidak berubah
    assert.equal(updated.age, baseProfile.age);
    assert.equal(updated.restingHr, baseProfile.restingHr);
    assert.equal(updated.maxHr, baseProfile.maxHr);
    assert.equal(updated.hrMethod, baseProfile.hrMethod);
    assert.equal(updated.sex, baseProfile.sex);
  });

  it('konversi Tanggal Lomba aman terhadap zona waktu (round-trip UTC tengah malam)', () => {
    const ts = parseRaceDateInput('2027-03-31');
    assert.equal(ts, Date.UTC(2027, 2, 31));
    assert.equal(formatRaceDateInput(ts), '2027-03-31');
    assert.equal(parseRaceDateInput(''), 0);
    assert.equal(parseRaceDateInput('2027-02-30'), 0);
    assert.equal(formatRaceDateInput(0), '');
  });

  it('parser Target Waktu mendukung MM:SS & HH:MM:SS dan menolak input tidak valid', () => {
    assert.equal(parseTargetTimeInput('49:00'), 2940);
    assert.equal(parseTargetTimeInput('00:49:00'), 2940);
    assert.equal(parseTargetTimeInput('1:20:00'), 4800);
    assert.equal(parseTargetTimeInput('01:05:30'), 3930);

    assert.equal(parseTargetTimeInput(''), null);
    assert.equal(parseTargetTimeInput('00:00'), null);
    assert.equal(parseTargetTimeInput('abc'), null);
    assert.equal(parseTargetTimeInput('1:99:00'), null);
    assert.equal(parseTargetTimeInput('45:70'), null);

    assert.equal(formatTargetTimeInput(2940), '49:00');
    assert.equal(formatTargetTimeInput(4800), '1:20:00');
  });

  it('backup JSON lama tetap valid penuh saat dipulihkan', () => {
    const legacyBackup = JSON.parse(
      JSON.stringify({
        app: 'pacelab',
        version: 1,
        userProfile: [
          {
            id: 'default',
            age: 32,
            restingHr: 56,
            maxHr: 186,
            hrMethod: 'hrr',
            sex: 'male',
            targetDistance: '5K',
            targetRaceDate: Date.UTC(2027, 2, 31),
            targetTimeSec: 2940,
            weeklyTargetKm: 24,
          },
        ],
        workouts: [],
      }),
    );

    const parsed = parseBackup(legacyBackup);
    assert.ok(parsed.profile != null);
    assert.equal(parsed.profile.maxHr, 186);
    assert.equal(parsed.profile.targetDistance, '5K');
    assert.equal(parsed.profile.targetTimeSec, 2940);
    assert.equal(parsed.profile.weeklyTargetKm, 24);
  });
});
