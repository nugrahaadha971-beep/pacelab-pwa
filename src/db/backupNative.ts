// Jalur native Capacitor untuk cadangan. Dimuat dinamis oleh backupFile.ts HANYA di aplikasi APK.
// Alasan: di WebView Android, <a download> dan showSaveFilePicker tidak tersedia/berfungsi.
// Cara kerja: tulis JSON ke folder cache aplikasi (tanpa izin penyimpanan), lalu buka menu Bagikan Android
// sehingga user memilih tujuan: "File"/"Files by Google", Google Drive, WhatsApp, email, dll.
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export async function saveViaNativeShare(json: string, filename: string, title: string): Promise<void> {
  const { uri } = await Filesystem.writeFile({
    path: filename,
    data: json,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  });
  try {
    await Share.share({ title, url: uri, dialogTitle: 'Simpan cadangan LAJU' });
  } finally {
    await Filesystem.deleteFile({ path: filename, directory: Directory.Cache }).catch(() => undefined);
  }
}
