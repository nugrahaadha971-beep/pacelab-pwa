// Jalur native Capacitor untuk cadangan. Dimuat dinamis oleh backupFile.ts HANYA di aplikasi APK.
// Alasan: di WebView Android, <a download> dan showSaveFilePicker tidak tersedia/berfungsi.
// Cara kerja: tulis JSON ke folder cache aplikasi (tanpa izin penyimpanan), lalu buka menu Bagikan Android
// sehingga user memilih tujuan: "File"/"Files by Google", Google Drive, WhatsApp, email, dll.
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

async function cleanupOldNativeBackups(keepFilename: string): Promise<void> {
  try {
    const res = await Filesystem.readdir({ path: '', directory: Directory.Cache });
    const files = Array.isArray(res?.files) ? res.files : [];
    for (const entry of files) {
      const name = typeof entry === 'string' ? entry : entry?.name;
      if (
        typeof name === 'string' &&
        name.startsWith('laju-backup-') &&
        name.endsWith('.json') &&
        name !== keepFilename
      ) {
        await Filesystem.deleteFile({ path: name, directory: Directory.Cache }).catch(() => undefined);
      }
    }
  } catch {
    /* abaikan kegagalan pembersihan cache cadangan lama */
  }
}

export async function saveViaNativeShare(json: string, filename: string, title: string): Promise<void> {
  await cleanupOldNativeBackups(filename);
  const { uri } = await Filesystem.writeFile({
    path: filename,
    data: json,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  });
  await Share.share({ title, url: uri, dialogTitle: 'Simpan cadangan LAJU' });
}
