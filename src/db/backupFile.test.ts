import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertBackupFileSize,
  DATA_URI_MAX_CHARS,
  MAX_BACKUP_FILE_BYTES,
  saveBackupFile,
  type SaveEnv,
} from './backupFile.ts';

const JSON_TEXT = JSON.stringify({ version: 3, note: 'cadangan "uji" & spasi' });
const NAME = 'laju-backup-2026-12-12.json';
const named = (name: string) => Object.assign(new Error(name), { name });

interface Rig { env: SaveEnv; log: string[]; anchors: { href: string; download: string; clicked: boolean; attached: boolean }[]; scheduled: number[] }

function rig(opts: {
  picker?: 'ok' | 'abort' | 'fail' | 'closeFail' | 'absent';
  share?: 'ok' | 'abort' | 'fail' | 'absent' | 'cannot';
  native?: 'ok' | 'cancelMsg' | 'abort' | 'fail';
} = {}): Rig {
  const log: string[] = [];
  const anchors: Rig['anchors'] = [];
  const scheduled: number[] = [];
  const picker = opts.picker ?? 'absent';
  const share = opts.share ?? 'absent';
  const win: SaveEnv['win'] = {};
  if (picker !== 'absent') {
    win.showSaveFilePicker = async (o) => {
      log.push(`picker:${o.suggestedName}:${o.types[0]?.description}:${Object.keys(o.types[0]?.accept ?? {})[0]}`);
      if (picker === 'abort') throw named('AbortError');
      if (picker === 'fail') throw named('SecurityError');
      return {
        createWritable: async () => ({
          write: async (d: string) => void log.push(`write:${d === JSON_TEXT}`),
          close: async () => {
            log.push('close');
            if (picker === 'closeFail') throw named('NotAllowedError');
          },
          abort: async () => void log.push('abort'),
        }),
      };
    };
  }
  const nav: SaveEnv['nav'] = {};
  if (share !== 'absent') {
    nav.canShare = (d) => share !== 'cannot' && d.files.length === 1;
    nav.share = async (d) => {
      const f = d.files[0];
      log.push(`share:${f?.name}:${f?.type}:${d.title}`);
      if (share === 'abort') throw named('AbortError');
      if (share === 'fail') throw named('NotAllowedError');
    };
  }
  const env: SaveEnv = {
    win, nav,
    doc: {
      createElement: () => {
        const a = { href: '', download: '', rel: '', style: { display: '' }, clicked: false, attached: false, click() { this.clicked = true; } };
        anchors.push(a);
        return a;
      },
      body: {
        appendChild: (a) => void ((a as unknown as { attached: boolean }).attached = true),
        removeChild: (a) => void ((a as unknown as { attached: boolean }).attached = false),
      },
    },
    url: { createObjectURL: () => 'blob:fake', revokeObjectURL: (u) => void log.push(`revoke:${u}`) },
    schedule: (fn, ms) => { scheduled.push(ms); fn(); },
  };
  if (opts.native) {
    const mode = opts.native;
    env.native = {
      isNative: () => true,
      save: async (j, f, title) => {
        log.push(`native:${j === JSON_TEXT}:${f}:${title}`);
        if (mode === 'cancelMsg') throw new Error('Share canceled');
        if (mode === 'abort') throw named('AbortError');
        if (mode === 'fail') throw new Error('Filesystem: disk penuh');
      },
    };
  }
  return { env, log, anchors, scheduled };
}

test('P1: showSaveFilePicker berhasil → saved; tulis lalu close, tanpa share/unduh', async () => {
  const r = rig({ picker: 'ok', share: 'ok' });
  assert.equal(await saveBackupFile(JSON_TEXT, NAME, r.env), 'saved');
  assert.deepEqual(r.log, [`picker:${NAME}:File Cadangan LAJU (JSON):application/json`, 'write:true', 'close']);
  assert.equal(r.anchors.length, 0);
});

test('P1: AbortError → cancelled, tidak lanjut ke strategi lain', async () => {
  const r = rig({ picker: 'abort', share: 'ok' });
  assert.equal(await saveBackupFile(JSON_TEXT, NAME, r.env), 'cancelled');
  assert.equal(r.log.some((l) => l.startsWith('share:')), false);
  assert.equal(r.anchors.length, 0);
});

test('P1 gagal (bukan AbortError) → jatuh ke Web Share dengan File bernama & bertipe benar', async () => {
  const r = rig({ picker: 'fail', share: 'ok' });
  assert.equal(await saveBackupFile(JSON_TEXT, NAME, r.env), 'shared');
  assert.ok(r.log.includes(`share:${NAME}:application/json:Cadangan Data LAJU`));
});

test('"saved" tidak pernah dikembalikan bila writable.close() gagal', async () => {
  const r = rig({ picker: 'closeFail' });
  const out = await saveBackupFile(JSON_TEXT, NAME, r.env);
  assert.notEqual(out, 'saved');
  assert.equal(out, 'downloaded');
  assert.ok(r.log.includes('abort'));
});

test('P2: canShare false → dilewati; share AbortError → cancelled; share error lain → unduhan', async () => {
  const a = rig({ share: 'cannot' });
  assert.equal(await saveBackupFile(JSON_TEXT, NAME, a.env), 'downloaded');
  assert.equal(a.log.some((l) => l.startsWith('share:')), false);

  const b = rig({ share: 'abort' });
  assert.equal(await saveBackupFile(JSON_TEXT, NAME, b.env), 'cancelled');
  assert.equal(b.anchors.length, 0);

  const c = rig({ share: 'fail' });
  assert.equal(await saveBackupFile(JSON_TEXT, NAME, c.env), 'downloaded');
});

test('P3 berkas kecil: data URI yang bisa di-decode kembali, anchor diklik lalu dilepas dari DOM', async () => {
  const r = rig();
  assert.equal(await saveBackupFile(JSON_TEXT, NAME, r.env), 'downloaded');
  const a = r.anchors[0];
  assert.ok(a?.href.startsWith('data:application/json;charset=utf-8,'));
  assert.equal(decodeURIComponent(a!.href.split(',').slice(1).join(',')), JSON_TEXT);
  assert.equal(a?.download, NAME);
  assert.equal(a?.clicked, true);
  assert.equal(a?.attached, false);
  assert.equal(r.scheduled.length, 0);
});

test('P3 berkas besar: Blob URL dan revoke terjadwal (batas diukur pada URI yang sudah di-encode)', async () => {
  const big = JSON.stringify({ pad: '{"x":1}'.repeat(Math.ceil(DATA_URI_MAX_CHARS / 7)) });
  const r = rig();
  assert.equal(await saveBackupFile(big, NAME, r.env), 'downloaded');
  assert.equal(r.anchors[0]?.href, 'blob:fake');
  assert.deepEqual(r.scheduled, [10_000]);
  assert.ok(r.log.includes('revoke:blob:fake'));
});

test('Native (APK): menulis lalu membagikan → shared; picker/share web/unduhan tidak disentuh', async () => {
  const r = rig({ native: 'ok', picker: 'ok', share: 'ok' });
  assert.equal(await saveBackupFile(JSON_TEXT, NAME, r.env), 'shared');
  assert.deepEqual(r.log, [`native:true:${NAME}:Cadangan Data LAJU`]);
  assert.equal(r.anchors.length, 0);
});

test('Native: user menutup menu ("Share canceled" atau AbortError) → cancelled tanpa pesan', async () => {
  assert.equal(await saveBackupFile(JSON_TEXT, NAME, rig({ native: 'cancelMsg' }).env), 'cancelled');
  assert.equal(await saveBackupFile(JSON_TEXT, NAME, rig({ native: 'abort' }).env), 'cancelled');
});

test('Native: kegagalan DILEMPAR dan tidak jatuh ke <a download> (yang tak berfungsi di WebView)', async () => {
  const r = rig({ native: 'fail' });
  await assert.rejects(saveBackupFile(JSON_TEXT, NAME, r.env), /Gagal membuka menu simpan Android: Filesystem: disk penuh/);
  assert.equal(r.anchors.length, 0);
});

test('Bukan native (native.isNative = false) → jalur web seperti biasa', async () => {
  const r = rig({ picker: 'ok' });
  r.env.native = { isNative: () => false, save: async () => { throw new Error('tidak boleh dipanggil'); } };
  assert.equal(await saveBackupFile(JSON_TEXT, NAME, r.env), 'saved');
});

test('assertBackupFileSize menerima berkas <= 20 MB dan menolak berkas > 20 MB', () => {
  assert.doesNotThrow(() => assertBackupFileSize({ size: 0 }));
  assert.doesNotThrow(() => assertBackupFileSize({ size: MAX_BACKUP_FILE_BYTES }));
  assert.throws(
    () => assertBackupFileSize({ size: MAX_BACKUP_FILE_BYTES + 1 }),
    /Ukuran berkas cadangan terlalu besar/,
  );
  assert.throws(
    () => assertBackupFileSize({ size: 25 * 1024 * 1024 }),
    /25,0 MB.*20 MB/,
  );
});
