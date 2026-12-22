// Penyimpanan berkas cadangan langsung dari dalam aplikasi (PWA standalone / WebAPK / WebView).
// Urutan: (0) Capacitor native (APK) → (1) File System Access API → (2) Web Share Files API → (3) unduhan <a download>.
// Di WebView Capacitor, <a download> TIDAK berfungsi, jadi di aplikasi native hanya jalur (0) yang dipakai dan
// kegagalannya dilempar (bukan jatuh ke (3)) agar tidak pernah muncul centang hijau palsu.
// Modul ini tidak menyentuh React/Dexie; lingkungan peramban disuntikkan agar bisa diuji.

export type SaveOutcome = 'saved' | 'shared' | 'downloaded' | 'cancelled';

/** Batas panjang data-URI (karakter, setelah di-encode). Di atasnya dipakai Blob URL; Chrome membatasi URL ±2 MB. */
export const DATA_URI_MAX_CHARS = 1_500_000;
/** Batas aman ukuran berkas cadangan JSON sebelum dibaca penuh ke memori (20 MB). */
export const MAX_BACKUP_FILE_BYTES = 20 * 1024 * 1024;
const MIME = 'application/json';
const SHARE_TITLE = 'Cadangan Data LAJU';

export function assertBackupFileSize(file: Pick<File, 'size'>): void {
  if (typeof file.size === 'number' && Number.isFinite(file.size) && file.size > MAX_BACKUP_FILE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1).replace('.', ',');
    throw new Error(`Ukuran berkas cadangan terlalu besar (${mb} MB). Batas maksimal adalah 20 MB.`);
  }
}

interface FileWritable {
  write(data: string): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}
interface FileHandle {
  createWritable(): Promise<FileWritable>;
}
interface AnchorLike {
  href: string;
  download: string;
  rel: string;
  style: { display: string };
  click(): void;
}

export interface SaveEnv {
  win: {
    showSaveFilePicker?: (opts: {
      suggestedName: string;
      types: { description: string; accept: Record<string, string[]> }[];
    }) => Promise<FileHandle>;
  };
  nav: {
    canShare?: (data: { files: File[] }) => boolean;
    share?: (data: { files: File[]; title?: string }) => Promise<void>;
  };
  doc: {
    createElement(tag: 'a'): AnchorLike;
    body: { appendChild(a: AnchorLike): unknown; removeChild(a: AnchorLike): unknown };
  };
  url: { createObjectURL(b: Blob): string; revokeObjectURL(u: string): void };
  schedule: (fn: () => void, ms: number) => void;
  /** Hanya ada/aktif di aplikasi Capacitor (APK). */
  native?: { isNative(): boolean; save(json: string, filename: string, title: string): Promise<void> };
}

export const browserEnv = (): SaveEnv => ({
  win: window as unknown as SaveEnv['win'],
  nav: navigator as unknown as SaveEnv['nav'],
  doc: document as unknown as SaveEnv['doc'],
  url: URL,
  schedule: (fn, ms) => void setTimeout(fn, ms),
  native: {
    // Capacitor menyuntikkan window.Capacitor di aplikasi native; deteksi ini tidak memuat plugin apa pun di web.
    isNative: () =>
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.() === true,
    save: async (json, filename, title) => {
      const m = await import('./backupNative'); // chunk terpisah, hanya dimuat di APK
      await m.saveViaNativeShare(json, filename, title);
    },
  },
});

const isAbortError = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';

/** Plugin Share Capacitor menolak dengan pesan "Share canceled" (bukan AbortError) saat user menutup menu. */
const isCancelled = (err: unknown): boolean => {
  if (isAbortError(err)) return true;
  const msg = typeof err === 'string' ? err : (err as { message?: unknown } | null)?.message;
  return typeof msg === 'string' && /cancel/i.test(msg);
};

/**
 * Menyimpan `json` sebagai `filename`. Hasil:
 *  - 'saved'      : tertulis lewat dialog simpan sistem (writable.close() selesai tanpa error)
 *  - 'shared'     : lembar bagikan/simpan sistem selesai tanpa error
 *  - 'downloaded' : unduhan dipicu (peramban tidak memberi tahu apakah selesai)
 *  - 'cancelled'  : user menutup dialog (AbortError) — pemanggil tidak boleh menampilkan pesan apa pun
 * Error selain AbortError pada strategi 1 atau 2 jatuh ke strategi berikutnya; strategi 3 melempar bila gagal.
 */
export interface SaveFileOptions {
  title?: string;
  description?: string;
}

export async function saveBackupFile(
  json: string,
  filename: string,
  env: SaveEnv = browserEnv(),
  opts?: SaveFileOptions,
): Promise<SaveOutcome> {
  const shareTitle = opts?.title?.trim() || SHARE_TITLE;
  const fileDescription = opts?.description?.trim() || 'File Cadangan LAJU (JSON)';

  // ── 0. Capacitor native: tulis ke cache aplikasi lalu buka menu Bagikan/Simpan Android
  if (env.native?.isNative()) {
    try {
      await env.native.save(json, filename, shareTitle);
      return 'shared';
    } catch (err) {
      if (isCancelled(err)) return 'cancelled';
      const detail = (err as { message?: unknown } | null)?.message;
      throw new Error(`Gagal membuka menu simpan Android${typeof detail === 'string' ? `: ${detail}` : '.'}`);
    }
  }

  // ── 1. File System Access API
  if ('showSaveFilePicker' in env.win && typeof env.win.showSaveFilePicker === 'function') {
    let writable: FileWritable | null = null;
    try {
      const handle = await env.win.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: fileDescription, accept: { [MIME]: ['.json'] } }],
      });
      writable = await handle.createWritable();
      await writable.write(json);
      await writable.close();
      return 'saved';
    } catch (err) {
      if (isAbortError(err)) return 'cancelled';
      await writable?.abort?.().catch(() => undefined); // buang berkas setengah jadi; lanjut ke strategi berikutnya
    }
  }

  // ── 2. Web Share Files API
  const blob = new Blob([json], { type: MIME });
  const file = new File([blob], filename, { type: MIME });
  if (typeof env.nav.share === 'function' && env.nav.canShare?.({ files: [file] }) === true) {
    try {
      await env.nav.share({ files: [file], title: shareTitle });
      return 'shared';
    } catch (err) {
      if (isAbortError(err)) return 'cancelled';
    }
  }

  // ── 3. Unduhan <a download> (data URI untuk berkas kecil, Blob URL untuk yang besar)
  const a = env.doc.createElement('a');
  const dataUri = `data:${MIME};charset=utf-8,${encodeURIComponent(json)}`;
  let objectUrl: string | null = null;
  if (dataUri.length < DATA_URI_MAX_CHARS) {
    a.href = dataUri;
  } else {
    objectUrl = env.url.createObjectURL(blob);
    a.href = objectUrl;
  }
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  env.doc.body.appendChild(a); // beberapa WebView hanya memproses klik pada elemen yang terpasang di DOM
  try {
    a.click();
  } finally {
    env.doc.body.removeChild(a);
  }
  if (objectUrl) {
    const u = objectUrl;
    env.schedule(() => env.url.revokeObjectURL(u), 10_000);
  }
  return 'downloaded';
}
