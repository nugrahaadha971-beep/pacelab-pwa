import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decodeFit } from './fitDecoder.ts';
import { fitStartMs, fitToActivity, sportKindOf } from './fitActivity.ts';
import { formatFitDeviceName } from './garminProducts.ts';
import { gpxPointsToActivity, gpxToActivity, parseGpxXmlPoints, type GpxPointInput } from './gpxActivity.ts';
import { toDraft } from './toDraft.ts';
import { parseFit } from '../fitParser.ts';
import { analyzeGpxPointsLegacy } from '../gpxParser.ts';
import { analyzeFitImport, analyzeGpxImport, MAX_IMPORT_BYTES } from '../analyzeImport.ts';

const T0 = 1_100_000_000;

function wrapFit(payload: number[]): ArrayBuffer {
  const n = payload.length;
  const hdr = [
    14,
    16,
    0,
    0,
    n & 255,
    (n >>> 8) & 255,
    (n >>> 16) & 255,
    (n >>> 24) & 255,
    0x2e,
    0x46,
    0x49,
    0x54,
    0,
    0,
  ];
  return new Uint8Array([...hdr, ...payload, 0, 0]).buffer;
}

describe('FIT decoder & fitActivity (Item 5, 8, 10, 11)', () => {
  it('mendukung big-endian (arch = 1) dan beberapa local message types dalam satu berkas', () => {
    const b: number[] = [];
    const u8 = (...xs: number[]) => b.push(...xs);
    const u16be = (v: number) => b.push((v >>> 8) & 255, v & 255);
    const u32be = (v: number) => b.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);

    // Local 0: file_id (global 0), big-endian: manufacturer=1 (Garmin), product=4432 (FR 165)
    u8(0x40, 0, 1);
    u16be(0);
    u8(2, 1, 2, 0x84, 2, 2, 0x84);
    u8(0x00);
    u16be(1);
    u16be(4432);

    // Local 2: record (global 20), big-endian: ts(253), dist(5), hr(3)
    u8(0x42, 0, 1);
    u16be(20);
    u8(3, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02);
    u8(0x02);
    u32be(T0);
    u32be(0);
    u8(142);
    u8(0x02);
    u32be(T0 + 300);
    u32be(100_000);
    u8(152);

    // Local 5: session (global 18), big-endian: start(2), elapsed(7), timer(8), dist(9), sport(5)
    u8(0x45, 0, 1);
    u16be(18);
    u8(5, 2, 4, 0x86, 7, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
    u8(0x05);
    u32be(T0);
    u32be(320_000);
    u32be(300_000);
    u32be(100_000);
    u8(1);

    const act = fitToActivity(wrapFit(b));
    assert.equal(act.deviceName, 'Garmin Forerunner 165');
    assert.equal(act.distanceM, 1000);
    assert.equal(act.movingSec, 300);
    assert.equal(act.elapsedSec, 320);
    assert.equal(act.avgHr, 147);
    assert.equal(act.sportKind, 'running');
  });

  it('mendekode field developer (field_description 206 + flag 0x20 + scale/offset/units)', () => {
    const b: number[] = [];
    const u8 = (...xs: number[]) => b.push(...xs);
    const u16le = (v: number) => b.push(v & 255, (v >>> 8) & 255);
    const u32le = (v: number) => b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
    const strBytes = (s: string, len: number) => {
      const enc = new TextEncoder().encode(s);
      for (let i = 0; i < len; i++) b.push(i < enc.length ? enc[i] : 0);
    };

    // Definition global 206 (field_description): idx(0), defNum(1), baseType(2), name(3, len 8), scale(6), offset(7), units(8, len 4)
    u8(0x40, 0, 0);
    u16le(206);
    u8(7, 0, 1, 0x02, 1, 1, 0x02, 2, 1, 0x02, 3, 8, 0x07, 6, 1, 0x02, 7, 1, 0x01, 8, 4, 0x07);
    u8(0x00);
    u8(0, 1, 0x84); // devDataIndex=0, fieldDefNum=1, uint16
    strBytes('Power', 8);
    u8(10, 5); // scale=10, offset=5 -> val = raw/10 - 5
    strBytes('W', 4);

    // Definition global 20 (record) + developer field flag 0x20
    u8(0x41 | 0x20, 0, 0);
    u16le(20);
    u8(2, 253, 4, 0x86, 5, 4, 0x86); // standard fields: ts, dist
    u8(1, 1, 2, 0); // 1 dev field: num=1, size=2, devDataIndex=0
    u8(0x01);
    u32le(T0);
    u32le(0);
    u16le(2550); // 2550 / 10 - 5 = 250 W

    // Definition global 18 (session)
    u8(0x42, 0, 0);
    u16le(18);
    u8(3, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86);
    u8(0x02);
    u32le(T0);
    u32le(300_000);
    u32le(100_000);

    const decoded = decodeFit(wrapFit(b));
    assert.equal(decoded.fieldDescriptions.length, 1);
    assert.equal(decoded.fieldDescriptions[0].name, 'Power');
    assert.equal(decoded.fieldDescriptions[0].units, 'W');

    const rec = decoded.messages.find((m) => m.globalMsgNum === 20);
    assert.ok(rec);
    assert.equal(rec.developerFields.length, 1);
    assert.equal(rec.developerFields[0].name, 'Power');
    assert.equal(rec.developerFields[0].units, 'W');
    assert.equal(rec.developerFields[0].value, 250);

    const act = fitToActivity(wrapFit(b));
    assert.equal(act.developerFields?.[0]?.value, 250);
  });

  it('menangani compressed timestamp saat melewati batas modulo 32 detik secara monoton', () => {
    const b: number[] = [];
    const u8 = (...xs: number[]) => b.push(...xs);
    const u16le = (v: number) => b.push(v & 255, (v >>> 8) & 255);
    const u32le = (v: number) => b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);

    const baseTs = 1_100_000_028; // % 32 == 28 (karena 1_100_000_000 % 32 == 0)
    assert.equal(baseTs % 32, 28);

    // Local 0: record (ts, dist)
    u8(0x40, 0, 0);
    u16le(20);
    u8(2, 253, 4, 0x86, 5, 4, 0x86);

    // Normal record awal pada baseTs (mod 28)
    u8(0x00);
    u32le(baseTs);
    u32le(0);

    // Compressed timestamp offsets melewati 32 dua kali: 29 (+1s), 31 (+3s), 0 (+4s), 3 (+7s), 31 (+35s), 1 (+37s)
    const offsets = [29, 31, 0, 3, 31, 1];
    const expectedDeltas = [1, 3, 4, 7, 35, 37];
    offsets.forEach((off, idx) => {
      u8(0x80 | off); // local 0 + compressed ts
      u32le((idx + 1) * 1000);
    });

    const decoded = decodeFit(wrapFit(b));
    const tsList = decoded.messages.map((m) => m.fields[253] as number);
    assert.equal(tsList[0], baseTs);
    for (let i = 0; i < expectedDeltas.length; i++) {
      assert.equal(tsList[i + 1], baseTs + expectedDeltas[i]);
      assert.ok(tsList[i + 1] > tsList[i], 'timestamp harus naik secara monoton');
    }
  });

  it('aman terhadap ukuran field yang tidak cocok dengan base type maupun array numerik', () => {
    const b: number[] = [];
    const u8 = (...xs: number[]) => b.push(...xs);
    const u16le = (v: number) => b.push(v & 255, (v >>> 8) & 255);
    const u32le = (v: number) => b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);

    // Global 20 dengan field uint16 (0x84) ukuran 3 byte (tidak standar) + array uint16 ukuran 4 byte + field normal
    u8(0x40, 0, 0);
    u16le(20);
    u8(4, 253, 4, 0x86, 99, 3, 0x84, 100, 4, 0x84, 5, 4, 0x86);
    u8(0x00);
    u32le(T0);
    u8(1, 2, 3); // field 99 size 3
    u16le(42);
    u16le(43); // array 2x uint16
    u32le(50_000);

    const decoded = decodeFit(wrapFit(b));
    assert.equal(decoded.messages.length, 1);
    assert.equal(decoded.messages[0].fields[253], T0);
    assert.equal(decoded.messages[0].fields[99], undefined);
    assert.equal(decoded.messages[0].fields[100], 42);
    assert.equal(decoded.messages[0].fields[5], 50_000);
  });

  it('memetakan produsen/produk Garmin, sport/sub_sport SDK, dan fitStartMs', () => {
    assert.equal(formatFitDeviceName(1, 4432), 'Garmin Forerunner 165');
    assert.equal(formatFitDeviceName(1, 9999), 'Garmin (produk 9999)');
    assert.equal(formatFitDeviceName(294, 50), 'Coros (produk 50)');

    assert.equal(sportKindOf(1, 1), 'running'); // running:treadmill
    assert.equal(sportKindOf(11, 0), 'walking'); // walking
    assert.equal(sportKindOf(17, 0), 'walking'); // hiking
    assert.equal(sportKindOf(0, 15), 'walking'); // generic + sub_sport hiking (0x0F)
    assert.equal(sportKindOf(2, 0), 'cycling');

    assert.equal(fitStartMs({ 2: T0 }, { 253: T0 + 10 }), (T0 + 631_065_600) * 1000);
    assert.equal(fitStartMs(undefined, { 253: T0 + 10 }), (T0 + 10 + 631_065_600) * 1000);
    assert.equal(fitStartMs(undefined, undefined), null);

    // parseFit menerima walking/hiking (sport 11 atau sub_sport 15), menolak cycling (sport 2)
    const makeSportFit = (sport: number, subSport = 0) => {
      const b: number[] = [];
      const u8 = (...xs: number[]) => b.push(...xs);
      const u16le = (v: number) => b.push(v & 255, (v >>> 8) & 255);
      const u32le = (v: number) => b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
      u8(0x40, 0, 0);
      u16le(18);
      u8(5, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00, 6, 1, 0x00);
      u8(0x00);
      u32le(T0);
      u32le(600_000);
      u32le(150_000);
      u8(sport, subSport);
      return wrapFit(b);
    };

    assert.equal(parseFit(makeSportFit(11, 0)).distanceKm, 1.5);
    assert.equal(fitToActivity(makeSportFit(0, 15)).sportKind, 'walking');
    assert.equal(fitToActivity(makeSportFit(1, 3)).sport, 'running:trail');
    assert.throws(() => parseFit(makeSportFit(2, 0)), /bukan aktivitas lari/i);
  });
});

describe('GPX parser XML murni, noise/spike filter, parameter ambang, dan lap interpolasi (Item 3, 4, 6, 7, 9)', () => {
  it('membaca atribut lat/lon terbalik, kutip tunggal, komentar XML, CDATA, entitas, dan <trkseg>', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <metadata cadenceUnit="spm"><name>Lari &amp; Santai</name></metadata>
  <!-- <trkpt lat="-6.9" lon="107.0"><time>2026-11-20T06:00:00Z</time></trkpt> -->
  <trk>
    <type>Run &amp; Jog</type>
    <trkseg>
      <trkpt lon='106.8' lat='-6.2'><ele><![CDATA[10.5]]></ele><time>2026-11-20T06:00:00Z</time><extensions><ns3:TrackPointExtension><ns3:hr>140</ns3:hr><ns3:cad>168</ns3:cad></ns3:TrackPointExtension></extensions></trkpt>
      <trkpt lon="106.8" lat="-6.195"><!-- komentar di dalam trkpt --><ele>14.5</ele><time>2026-11-20T06:03:20Z</time><extensions><ns3:hr>150</ns3:hr><ns3:cad>172</ns3:cad></extensions></trkpt>
    </trkseg>
  </trk>
</gpx>`;

    const parsed = parseGpxXmlPoints(xml);
    assert.equal(parsed.cadenceUnitMeta, 'spm');
    assert.equal(parsed.trkType, 'run & jog');
    assert.equal(parsed.points.length, 2);
    assert.equal(parsed.points[0].lat, -6.2);
    assert.equal(parsed.points[0].lon, 106.8);
    assert.equal(parsed.points[0].ele, 10.5);
    assert.equal(parsed.points[0].cad, 168);

    const act = gpxToActivity(xml);
    assert.equal(act.cadenceUnit, 'spm');
    assert.equal(act.avgCadenceSpm, 172);
    assert.equal(act.elevationGainM, 4);
    assert.equal(act.sportKind, 'running');
  });

  it('mendeteksi GPX dengan <type>walking</type> atau hiking sebagai sportKind walking dan merekomendasikan tipe walk', () => {
    const walkXml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <trk>
    <type>Walking</type>
    <trkseg>
      <trkpt lat="-6.2000" lon="106.8"><time>2026-11-20T06:00:00Z</time><extensions><ns3:TrackPointExtension><ns3:hr>112</ns3:hr></ns3:TrackPointExtension></extensions></trkpt>
      <trkpt lat="-6.1995" lon="106.8"><time>2026-11-20T06:00:40Z</time><extensions><ns3:TrackPointExtension><ns3:hr>114</ns3:hr></ns3:TrackPointExtension></extensions></trkpt>
      <trkpt lat="-6.1990" lon="106.8"><time>2026-11-20T06:01:20Z</time><extensions><ns3:TrackPointExtension><ns3:hr>116</ns3:hr></ns3:TrackPointExtension></extensions></trkpt>
    </trkseg>
  </trk>
</gpx>`;
    const act = gpxToActivity(walkXml);
    assert.equal(act.sportKind, 'walking');
    const analyzed = analyzeGpxImport(walkXml, 190);
    assert.equal(analyzed.recommendedWorkoutType, 'walk');

    const hikeXml = walkXml.replace('<type>Walking</type>', '<type>hiking</type>');
    assert.equal(gpxToActivity(hikeXml).sportKind, 'walking');
  });

  it('menolak berkas FIT dan GPX yang melebihi batas 15 MB sebelum parsing', () => {
    const oversizedFit = new ArrayBuffer(MAX_IMPORT_BYTES + 1);
    assert.throws(() => analyzeFitImport(oversizedFit, 190), /melebihi batas maksimal 15 MB/);

    const oversizedGpx = 'a'.repeat(MAX_IMPORT_BYTES + 1);
    assert.throws(() => analyzeGpxImport(oversizedGpx, 190), /melebihi batas maksimal 15 MB/);
  });

  it('memfilter noise GPS saat berhenti (< 0.5 m/s && < 2 m) dan lonjakan GPS (> 9 m/s)', () => {
    const t0 = Date.parse('2026-11-20T06:00:00Z');
    const mPerDeg = 111_195;
    const pts: GpxPointInput[] = [
      { lat: -6.2, lon: 106.8, ele: 10, t: t0, hr: 140, cad: 85 },
      // Lari normal 200 m dalam 80 dtk (2.5 m/s)
      { lat: -6.2 + 200 / mPerDeg, lon: 106.8, ele: 10, t: t0 + 80_000, hr: 145, cad: 85 },
    ];
    // Berhenti dengan drift 0.4 m per 2 detik selama 10 titik (0.2 m/s < 0.5 & 0.4 m < 2 m -> diabaikan)
    let lat = -6.2 + 200 / mPerDeg;
    let t = t0 + 80_000;
    for (let i = 0; i < 10; i++) {
      lat += 0.4 / mPerDeg;
      t += 2000;
      pts.push({ lat, lon: 106.8, ele: 10, t, hr: 115, cad: 0 });
    }
    // Lonjakan GPS 150 m dalam 5 dtk (30 m/s > 9 m/s -> diabaikan & putus segmen)
    lat += 150 / mPerDeg;
    t += 5000;
    pts.push({ lat, lon: 106.8, ele: 10, t, hr: 140, cad: 85 });

    // Lari normal lagi 300 m dalam 120 dtk (2.5 m/s)
    lat += 300 / mPerDeg;
    t += 120_000;
    pts.push({ lat, lon: 106.8, ele: 10, t, hr: 150, cad: 85 });

    const act = gpxPointsToActivity(pts);
    // Jarak valid hanya 200 + 300 = 500 m (bukan 500 + 4 + 150 = 654 m)
    assert.ok(Math.abs(act.distanceM - 500) < 3, `distanceM=${act.distanceM}`);
  });

  it('mendukung parameter eleThresholdM dan opsi cadenceUnit eksplisit', () => {
    const t0 = Date.parse('2026-11-20T06:00:00Z');
    const mPerDeg = 111_195;
    // Naik turun 2 m per siklus: tersaring pada ambang 3 m, terhitung pada ambang 1 m
    const pts: GpxPointInput[] = [0, 2, 0, 2, 0, 2].map((ele, i) => ({
      lat: -6.2 + (i * 25) / mPerDeg,
      lon: 106.8,
      ele,
      t: t0 + i * 10_000,
      hr: 145,
      cad: 84,
    }));

    const thresh3 = gpxPointsToActivity(pts, { eleThresholdM: 3 });
    const thresh1 = gpxPointsToActivity(pts, { eleThresholdM: 1, cadenceUnit: 'spm' });
    assert.equal(thresh3.elevationGainM, 0);
    assert.equal(thresh3.avgCadenceSpm, 168);
    assert.equal(thresh1.elevationGainM, 6);
    assert.equal(thresh1.avgCadenceSpm, 84);
    assert.equal(thresh1.cadenceUnit, 'spm');
  });

  it('menghitung lap per kilometer dengan interpolasi waktu pada batas 1.000 m', () => {
    const t0 = Date.parse('2026-11-20T06:00:00Z');
    const mPerDeg = 111_195;
    // 25 titik @ ~100 m setiap 30 dtk = ~2.500 m @ 300 dtk/km
    const pts: GpxPointInput[] = Array.from({ length: 26 }, (_, i) => ({
      lat: -6.2 + (i * 100.05) / mPerDeg,
      lon: 106.8,
      ele: 10,
      t: t0 + i * 30_000,
      hr: i <= 10 ? 145 : 158,
      cad: 85,
    }));

    const act = gpxPointsToActivity(pts);
    assert.equal(act.laps.length, 3);
    assert.equal(act.laps[0].km, 1);
    assert.equal(act.laps[1].km, 2);
    assert.equal(act.laps[2].km, 3);
    assert.equal(act.laps[2].isPartial, true);
    assert.ok((act.laps[2].distM ?? 0) >= 490 && (act.laps[2].distM ?? 0) <= 515);
    assert.ok(Math.abs(act.laps[0].paceSec - 300) < 2, `lap1=${act.laps[0].paceSec}`);
    assert.ok(Math.abs(act.laps[1].paceSec - 300) < 2, `lap2=${act.laps[1].paceSec}`);
    assert.equal(act.laps[0].avgHr, 145);
    assert.equal(act.laps[1].avgHr, 158);
  });
});

describe('activityAnalysis & toDraft parity (Item 2)', () => {
  it('menghasilkan runSec, walkSec, walkCount, runPaceSecPerKm, splitRatio, dan hrZonePct setara dengan analyzeGpxPointsLegacy', () => {
    const pts: GpxPointInput[] = [];
    let t = Date.parse('2026-11-20T06:00:00Z');
    let lat = -6.2;
    const mPerDeg = 111_195;
    const pushStep = (dtSec: number, speedMs: number, hr: number, cad: number) => {
      lat += (speedMs * dtSec) / mPerDeg;
      t += dtSec * 1000;
      pts.push({ lat, lon: 106.8, ele: 10, t, hr, cad });
    };

    pts.push({ lat, lon: 106.8, ele: 10, t, hr: 130, cad: 80 });
    for (let i = 0; i < 20; i++) pushStep(10, 2.5, 145, 82);
    pushStep(5, 1.0, 130, 55); // jalan singkat < 10s
    pushStep(30, 0, 115, 0); // jeda berhenti
    pushStep(10, 1.2, 125, 58);
    pushStep(10, 1.2, 125, 58); // jalan >= 10s -> walkCount=1
    for (let i = 0; i < 20; i++) pushStep(10, 3.2, 160, 86);

    const legacy = analyzeGpxPointsLegacy(pts, 190);
    const next = toDraft(gpxPointsToActivity(pts), 190);

    assert.equal(next.durationSec, legacy.durationSec);
    assert.equal(next.elapsedSec, legacy.elapsedSec);
    assert.ok(Math.abs(next.distanceKm - legacy.distanceKm) < 0.001);
    assert.equal(next.runSec, legacy.runSec);
    assert.equal(next.walkSec, legacy.walkSec);
    assert.equal(next.walkCount, legacy.walkCount);
    assert.ok(Math.abs((next.runPaceSecPerKm ?? 0) - (legacy.runPaceSecPerKm ?? 0)) < 0.5);
    assert.equal(next.splitRatio, legacy.splitRatio);
    assert.deepEqual(next.hrZonePct, legacy.hrZonePct);
  });

  it('mengisi metrik analisis (runSec, walkSec, splitRatio, hrZonePct) juga pada aktivitas FIT yang punya titik record', () => {
    const b: number[] = [];
    const u8 = (...xs: number[]) => b.push(...xs);
    const u16le = (v: number) => b.push(v & 255, (v >>> 8) & 255);
    const u32le = (v: number) => b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);

    // Record (ts, dist cm, hr, cad)
    u8(0x40, 0, 0);
    u16le(20);
    u8(4, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02, 4, 1, 0x02);
    // Interval 20 dtk agar tidak memicu guard jeda PAUSE_GAP_SEC (30 dtk)
    // 0s: 0m, 100s: 250m (2.5m/s lari), 120s: 274m (1.2m/s jalan 20s), 220s: 574m (3.0m/s lari)
    const rows = [
      [T0, 0, 140, 82],
      [T0 + 20, 5_000, 145, 82],
      [T0 + 40, 10_000, 145, 82],
      [T0 + 60, 15_000, 145, 82],
      [T0 + 80, 20_000, 145, 82],
      [T0 + 100, 25_000, 145, 82],
      [T0 + 120, 27_400, 120, 58],
      [T0 + 140, 33_400, 160, 86],
      [T0 + 160, 39_400, 160, 86],
      [T0 + 180, 45_400, 160, 86],
      [T0 + 200, 51_400, 160, 86],
      [T0 + 220, 57_400, 160, 86],
    ];
    for (const [ts, dist, hr, cad] of rows) {
      u8(0x00);
      u32le(ts);
      u32le(dist);
      u8(hr, cad);
    }

    // Session
    u8(0x41, 0, 0);
    u16le(18);
    u8(4, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
    u8(0x01);
    u32le(T0);
    u32le(220_000);
    u32le(57_400);
    u8(1);

    const draft = toDraft(fitToActivity(wrapFit(b)), 190);
    assert.equal(draft.runSec, 200);
    assert.equal(draft.walkSec, 20);
    assert.equal(draft.walkCount, 1);
    assert.equal(draft.walkAvgCadence, 116);
    assert.equal(draft.walkAvgStepLengthM, 0.62);
    assert.ok(draft.splitRatio != null && draft.splitRatio < 1);
    assert.ok(draft.hrZonePct && draft.hrZonePct.reduce((s, x) => s + x, 0) === 100);
  });

  it('menganggap segmen lambat dengan kadens >= 135 spm sebagai lari aktif dan menghitung step length dari speed/cadence', () => {
    const t0 = Date.parse('2026-11-20T06:00:00Z');
    const mPerDeg = 111_195;
    // Speed 1.75 m/s (< 1.8 m/s) tetapi kadens 150 spm (>= 135 spm) tetap masuk runSec (step 20 dtk)
    const pts: GpxPointInput[] = [
      { lat: -6.2, lon: 106.8, ele: 10, t: t0, hr: 138, cad: 150 },
      { lat: -6.2 + (35 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 20_000, hr: 140, cad: 150 },
      { lat: -6.2 + (70 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 40_000, hr: 140, cad: 150 },
      { lat: -6.2 + (105 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 60_000, hr: 140, cad: 150 },
      { lat: -6.2 + (140 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 80_000, hr: 140, cad: 150 },
      { lat: -6.2 + (175 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 100_000, hr: 140, cad: 150 },
      // Segmen jalan: speed 1.2 m/s, kadens 112 spm (2 × 20 dtk)
      { lat: -6.2 + (199 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 120_000, hr: 120, cad: 112 },
      { lat: -6.2 + (223 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 140_000, hr: 120, cad: 112 },
    ];
    const draft = toDraft(gpxPointsToActivity(pts, { cadenceUnit: 'spm' }), 190);
    assert.equal(draft.runSec, 100);
    assert.equal(draft.walkSec, 40);
    assert.equal(draft.runAvgCadence, 150);
    // 1.75 / (150 / 60) = 0.70 m
    assert.equal(draft.runAvgStepLengthM, 0.7);
    assert.equal(draft.walkAvgHr, 120);
    assert.equal(draft.walkAvgCadence, 112);
    assert.equal(draft.walkAvgStepLengthM, 0.64);
  });

  it('melewati jeda auto-pause FIT (dt > 30 dtk) tanpa menggelembungkan durasi, splitRatio, atau carry-forward kadens', () => {
    const b: number[] = [];
    const u8 = (...xs: number[]) => b.push(...xs);
    const u16le = (v: number) => b.push(v & 255, (v >>> 8) & 255);
    const u32le = (v: number) => b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);

    u8(0x40, 0, 0);
    u16le(20);
    u8(4, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02, 4, 1, 0x02);
    const rows = [
      // Pra-jeda: 40 dtk lari (2.5 m/s, 170 spm) + 20 dtk jalan (1.0 m/s, 116 spm)
      [T0, 0, 142, 85],
      [T0 + 20, 5_000, 144, 85],
      [T0 + 40, 10_000, 146, 85],
      [T0 + 60, 12_000, 122, 58],
      // Jeda auto-pause 300 dtk (> PAUSE_GAP_SEC = 30 dtk) + titik pertama pasca-jeda tanpa kadens (0 -> null)
      [T0 + 360, 12_000, 118, 0],
      // Pasca-jeda: 60 dtk lari (2.5 m/s, 176 spm)
      [T0 + 380, 17_000, 148, 0],   // tidak boleh mewarisi kadens jalan 116 dari sebelum jeda
      [T0 + 400, 22_000, 150, 88],
      [T0 + 420, 27_000, 152, 88],
    ];
    for (const [ts, dist, hr, cad] of rows) {
      u8(0x00);
      u32le(ts);
      u32le(dist);
      u8(hr, cad);
    }

    u8(0x41, 0, 0);
    u16le(18);
    u8(4, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
    u8(0x01);
    u32le(T0);
    u32le(120_000);
    u32le(27_000);
    u8(1);

    const draft = toDraft(fitToActivity(wrapFit(b)), 190);
    assert.equal(draft.runSec, 100);
    assert.equal(draft.walkSec, 20);
    assert.equal(draft.walkCount, 1);
    assert.equal(draft.walkAvgCadence, 116);
    // Hanya segmen lari berkadens valid: (170*40 + 176*40) / 80 = 173 (tanpa polusi 116)
    assert.equal(draft.runAvgCadence, 173);
    assert.ok(draft.splitRatio != null && draft.splitRatio < 1);
  });

  it('menolak hr=0 (dropout) dari Z1 hrZonePct, membuang outlier maxHr, dan mendukung zona HRR opsional', () => {
    const t0 = Date.UTC(2026, 11, 19, 0, 0, 0);
    const mPerDeg = 111_195;
    // Semua titik valid berada di 152 bpm (HRR 195/59 -> Z2: 141-154), diselingi hr=0 dan spike 245
    const pts = [
      { lat: -6.2, lon: 106.8, ele: 10, t: t0, hr: 0, cad: 162 },
      { lat: -6.2 + (50 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 20_000, hr: 152, cad: 162 },
      { lat: -6.2 + (100 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 40_000, hr: 0, cad: 162 },
      { lat: -6.2 + (150 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 60_000, hr: 245, cad: 162 },
      { lat: -6.2 + (200 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 80_000, hr: 152, cad: 162 },
      { lat: -6.2 + (250 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 100_000, hr: 152, cad: 162 },
    ];
    const act = gpxPointsToActivity(pts, { cadenceUnit: 'spm' });
    const draftHrr = toDraft({ ...act, maxHr: 245 }, 195, { restingHr: 59, hrMethod: 'hrr' });
    // maxHr > 220 dibuang defensif di toDraft
    assert.equal(draftHrr.maxHr, null);
    // 100% di Z2 (tidak ada kebocoran hr=0 ke Z1)
    assert.deepEqual(draftHrr.hrZonePct, [0, 100, 0, 0, 0]);

    // Bila hanya ada hr=0 dan nilai >220, hrZonePct tidak boleh terbentuk (undefined)
    const zeroOnly = gpxPointsToActivity(
      [
        { lat: -6.2, lon: 106.8, ele: 10, t: t0, hr: 0, cad: 160 },
        { lat: -6.2 + (50 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 20_000, hr: 0, cad: 160 },
        { lat: -6.2 + (100 / mPerDeg), lon: 106.8, ele: 10, t: t0 + 40_000, hr: 240, cad: 160 },
      ],
      { cadenceUnit: 'spm' },
    );
    const zeroDraft = toDraft(zeroOnly, 195, { restingHr: 59, hrMethod: 'hrr' });
    assert.equal(zeroDraft.hrZonePct, undefined);
  });

  it('Bug 2: sesi jalan 8 menit (5 km/jam) dengan 10 titik cepat singkat (< 60 dtk) → runSec=0 & metrik lari null', () => {
    const t0 = Date.UTC(2026, 11, 21, 6, 0, 0);
    const pts = [];
    let t = t0;
    let dist = 0;
    const walkSpeed = 5 / 3.6; // ~1.389 m/s (5 km/jam)
    pts.push({ lat: null, lon: null, ele: null, tMs: t, distM: dist, hr: 100, cadSpm: 112, speedMs: walkSpeed, seg: 0 });
    // 240 interval × 2 dtk = 480 dtk (8 menit); sisipkan 10 titik cepat singkat (10 × 2 dtk = 20 dtk < 60 dtk)
    for (let i = 1; i <= 240; i++) {
      const isBurst = i >= 100 && i < 110;
      const spd = isBurst ? 2.1 : walkSpeed;
      const cad = isBurst ? 140 : 112;
      const hr = isBurst ? 115 : 101;
      t += 2000;
      dist += spd * 2;
      pts.push({ lat: null, lon: null, ele: null, tMs: t, distM: dist, hr, cadSpm: cad, speedMs: spd, seg: 0 });
    }
    const draft = toDraft({
      source: 'fit',
      sport: 'walking',
      sportKind: 'walking',
      explicitSportMeta: true,
      deviceName: null,
      startedAtMs: t0,
      distanceM: dist,
      movingSec: 480,
      elapsedSec: 480,
      avgHr: 101,
      maxHr: 115,
      avgCadenceSpm: 113,
      cadenceUnit: 'spm',
      elevationGainM: null,
      eleThresholdM: 0,
      laps: [],
      points: pts,
    });
    assert.equal(draft.runSec, 0);
    assert.equal(draft.runPaceSecPerKm, null);
    assert.equal(draft.runAvgCadence, undefined);
    assert.equal(draft.runAvgStepLengthM, undefined);
    assert.equal(draft.runAvgHr, undefined);
    assert.equal(draft.runEfficiencyFactor, undefined);
    assert.equal(draft.walkCount, 0);
    assert.equal(draft.walkSec, 480);
  });

  it('Bug 2 (sebaliknya): sesi run-walk dengan fase lari ≥ 60 dtk tetap menghasilkan metrik lari', () => {
    const t0 = Date.UTC(2026, 11, 21, 6, 0, 0);
    const pts = [];
    let t = t0;
    let dist = 0;
    pts.push({ lat: null, lon: null, ele: null, tMs: t, distM: dist, hr: 130, cadSpm: 112, speedMs: 1.3, seg: 0 });
    // 90 dtk lari (9 × 10 dtk @ 2.5 m/s, 168 spm, HR 155) + 30 dtk jalan (3 × 10 dtk @ 1.2 m/s, 112 spm, HR 118)
    for (let i = 0; i < 9; i++) {
      t += 10_000;
      dist += 25;
      pts.push({ lat: null, lon: null, ele: null, tMs: t, distM: dist, hr: 155, cadSpm: 168, speedMs: 2.5, seg: 0 });
    }
    for (let i = 0; i < 3; i++) {
      t += 10_000;
      dist += 12;
      pts.push({ lat: null, lon: null, ele: null, tMs: t, distM: dist, hr: 118, cadSpm: 112, speedMs: 1.2, seg: 0 });
    }
    const draft = toDraft({
      source: 'fit',
      sport: 'running',
      sportKind: 'running',
      explicitSportMeta: true,
      deviceName: null,
      startedAtMs: t0,
      distanceM: dist,
      movingSec: 120,
      elapsedSec: 120,
      avgHr: 146,
      maxHr: 155,
      avgCadenceSpm: 154,
      cadenceUnit: 'spm',
      elevationGainM: null,
      eleThresholdM: 0,
      laps: [],
      points: pts,
    });
    assert.equal(draft.runSec, 90);
    assert.equal(draft.walkSec, 30);
    assert.equal(draft.walkCount, 1);
    assert.ok(draft.runPaceSecPerKm != null && draft.runPaceSecPerKm > 0);
    assert.equal(draft.runAvgCadence, 168);
    assert.equal(draft.runAvgHr, 155);
    assert.ok(draft.runAvgStepLengthM != null && draft.runAvgStepLengthM > 0);
  });

  it('Bug 3: gap 195 dtk di tengah sesi jalan tidak masuk walkSec/runSec dan tidak mengubah kadens rata-rata', () => {
    const t0 = Date.UTC(2026, 11, 21, 6, 0, 0);
    const buildWalk = (withGap: boolean) => {
      const pts = [];
      let t = t0;
      let dist = 0;
      pts.push({ lat: null, lon: null, ele: null, tMs: t, distM: dist, hr: 100, cadSpm: 112, speedMs: 1.3, seg: 0 });
      for (let i = 0; i < 6; i++) {
        t += 10_000;
        dist += 13;
        pts.push({ lat: null, lon: null, ele: null, tMs: t, distM: dist, hr: 100, cadSpm: 112, speedMs: 1.3, seg: 0 });
      }
      if (withGap) {
        // Gap 195 dtk (> PAUSE_GAP_SEC = 30 dtk) dengan kadens/kecepatan tinggi palsu
        t += 195_000;
        dist += 100;
        pts.push({ lat: null, lon: null, ele: null, tMs: t, distM: dist, hr: 165, cadSpm: 176, speedMs: 2.5, seg: 0 });
      }
      for (let i = 0; i < 6; i++) {
        t += 10_000;
        dist += 13;
        pts.push({ lat: null, lon: null, ele: null, tMs: t, distM: dist, hr: 102, cadSpm: 114, speedMs: 1.3, seg: 0 });
      }
      return toDraft({
        source: 'fit',
        sport: 'walking',
        sportKind: 'walking',
        explicitSportMeta: true,
        deviceName: null,
        startedAtMs: t0,
        distanceM: dist,
        movingSec: 120,
        elapsedSec: withGap ? 315 : 120,
        avgHr: 101,
        maxHr: 165,
        avgCadenceSpm: 113,
        cadenceUnit: 'spm',
        elevationGainM: null,
        eleThresholdM: 0,
        laps: [],
        points: pts,
      });
    };

    const noGap = buildWalk(false);
    const withGap = buildWalk(true);
    assert.equal((noGap.walkSec ?? 0) + (noGap.runSec ?? 0), 120);
    assert.ok((withGap.walkSec ?? 0) + (withGap.runSec ?? 0) <= 120);
    assert.equal(withGap.walkAvgCadence, noGap.walkAvgCadence);
    assert.equal(withGap.runSec, 0);
  });

  it('Batch 2 Kasus A (id 17): toDraft menjaga runSec + walkSec <= durationSec saat movingSec lebih pendek dari akumulasi segmen', () => {
    const t0 = Date.UTC(2026, 11, 22, 6, 0, 0);
    const pts = [{ lat: null, lon: null, ele: null, tMs: t0, distM: 0, hr: 140, cadSpm: 150, speedMs: 2.0, seg: 0 }];
    let t = t0;
    let dist = 0;
    // 646 s lari + 867 s jalan = 1513 s, tetapi movingSec FIT = 1499 s (kelebihan +14 s)
    for (let i = 0; i < 646; i++) {
      t += 1000;
      dist += 2.1;
      pts.push({ lat: null, lon: null, ele: null, tMs: t, distM: dist, hr: 150, cadSpm: 152, speedMs: 2.1, seg: 0 });
    }
    for (let i = 0; i < 867; i++) {
      t += 1000;
      dist += 1.25;
      pts.push({ lat: null, lon: null, ele: null, tMs: t, distM: dist, hr: 122, cadSpm: 112, speedMs: 1.25, seg: 0 });
    }
    const draft = toDraft({
      source: 'fit',
      sport: 'running',
      sportKind: 'running',
      explicitSportMeta: true,
      deviceName: null,
      startedAtMs: t0,
      distanceM: dist,
      movingSec: 1499,
      elapsedSec: 1753,
      avgHr: 134,
      maxHr: 162,
      avgCadenceSpm: 129,
      cadenceUnit: 'spm',
      elevationGainM: null,
      eleThresholdM: 0,
      laps: [],
      points: pts,
    });
    assert.equal(draft.durationSec, 1499);
    assert.ok((draft.runSec ?? 0) + (draft.walkSec ?? 0) <= draft.durationSec);
  });

  it('Batch 2 GPX: membaca multi-<trk>, menjaga kadens jalan 108 spm tanpa digandakan, dan konsisten distM saat pause gap', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <trk><type>Walking</type><trkseg>
    <trkpt lat="-6.2000" lon="106.8"><time>2026-11-20T06:00:00Z</time><extensions><ns3:TrackPointExtension><ns3:hr>100</ns3:hr><ns3:cad>108</ns3:cad></ns3:TrackPointExtension></extensions></trkpt>
    <trkpt lat="-6.1995" lon="106.8"><time>2026-11-20T06:00:45Z</time><extensions><ns3:TrackPointExtension><ns3:hr>104</ns3:hr><ns3:cad>108</ns3:cad></ns3:TrackPointExtension></extensions></trkpt>
  </trkseg></trk>
  <trk><type>Walking</type><trkseg>
    <trkpt lat="-6.1990" lon="106.8"><time>2026-11-20T06:01:30Z</time><extensions><ns3:TrackPointExtension><ns3:hr>108</ns3:hr><ns3:cad>108</ns3:cad></ns3:TrackPointExtension></extensions></trkpt>
    <trkpt lat="-6.1985" lon="106.8"><time>2026-11-20T06:02:15Z</time><extensions><ns3:TrackPointExtension><ns3:hr>110</ns3:hr><ns3:cad>108</ns3:cad></ns3:TrackPointExtension></extensions></trkpt>
  </trkseg></trk>
</gpx>`;
    const parsed = parseGpxXmlPoints(xml);
    assert.equal(parsed.points.length, 4);
    const act = gpxToActivity(xml);
    assert.equal(act.cadenceUnit, 'spm');
    assert.equal(act.avgCadenceSpm, 108);
    assert.equal(act.sportKind, 'walking');
  });
});

