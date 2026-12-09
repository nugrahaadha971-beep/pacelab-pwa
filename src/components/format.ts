export const fmtHms = (sec: number) => {
  const x = Number.isFinite(sec) ? Math.max(0, Math.round(sec)) : 0;
  const h = Math.floor(x / 3600);
  const m = Math.floor((x % 3600) / 60);
  const s = x % 60;
  return `${h ? h + ':' : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s).padStart(2, '0')}`;
};

export const fmtDate = (ts: number) =>
  new Date(ts).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });

/** Konvensi "hari ini": WAJIB memakai getter lokal (`getFullYear`/`getMonth`/`getDate`), bukan UTC (`isoFromRaceTs` dipakai khusus untuk tanggal lomba). */
export const todayStr = (now: number = Date.now()) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
