// Kamus istilah lari berbahasa Indonesia yang ramah pemula (22 istilah dalam 4 kategori).

export type GlossaryGroup = 'dasar' | 'jantung' | 'beban' | 'jenis_latihan';

export interface GlossaryGroupMeta {
  id: GlossaryGroup;
  label: string;
  description: string;
}

export interface GlossaryTerm {
  id: string;
  term: string;
  fullName?: string;
  plainLabel: string;
  group: GlossaryGroup;
  summary: string;
  detail: string;
  tip: string;
  example?: string;
  relatedIds?: readonly string[];
  keywords?: readonly string[];
}

export const GLOSSARY_GROUPS: readonly GlossaryGroupMeta[] = [
  {
    id: 'dasar',
    label: 'Dasar Lari',
    description: 'Istilah kecepatan, langkah, dan medan yang paling sering muncul.',
  },
  {
    id: 'jantung',
    label: 'Detak Jantung',
    description: 'Panduan mengukur seberapa keras jantung bekerja saat berlari.',
  },
  {
    id: 'beban',
    label: 'Beban & Pemulihan',
    description: 'Indikator kebugaran, kelelahan, dan keamanan peningkatan latihan.',
  },
  {
    id: 'jenis_latihan',
    label: 'Jenis Latihan',
    description: 'Variasi sesi lari beserta tujuan utamanya dalam program.',
  },
] as const;

export const GLOSSARY_TERMS: readonly GlossaryTerm[] = [
  // ── 1. Dasar Lari (6 istilah) ───────────────────────────────────────────
  {
    id: 'pace',
    term: 'Pace',
    plainLabel: 'Waktu tempuh per kilometer',
    group: 'dasar',
    summary: 'Berapa menit dan detik yang dibutuhkan untuk menyelesaikan jarak 1 km.',
    detail:
      'Berbeda dengan kecepatan kendaraan (km/jam), di dunia lari angka pace yang lebih kecil berarti lari lebih cepat. Misalnya pace 6:30/km lebih cepat daripada 8:00/km.',
    tip: 'Saat baru mulai, jangan terpaku mengejar pace cepat. Fokus pada ritme yang terasa nyaman dan stabil.',
    example: 'Pace 7:30 /km berarti menempuh 5 km dalam sekitar 37 menit 30 detik.',
    relatedIds: ['split', 'negative_split', 'easy_run'],
    keywords: ['kecepatan', 'menit per km', 'waktu', 'min/km'],
  },
  {
    id: 'cadence',
    term: 'Cadence',
    fullName: 'Langkah per Menit (SPM)',
    plainLabel: 'Seberapa cepat kaki melangkah',
    group: 'dasar',
    summary: 'Jumlah total pijakan kedua kaki dalam satu menit saat berlari (steps per minute).',
    detail:
      'Kadens yang sedikit lebih rapat membantu kaki mendarat lebih dekat di bawah pinggul, sehingga tumbukan ke lutut dan tulang kering biasanya terasa lebih ringan.',
    tip: 'Tidak perlu langsung mengejar 180 spm. Cukup tingkatkan bertahap 3–5% bila langkah terasa terlalu berat dan panjang.',
    example: 'Rata-rata pemula berlari santai di kisaran 155–172 spm.',
    relatedIds: ['stride_length', 'pace'],
    keywords: ['kadens', 'spm', 'langkah', 'ritme kaki'],
  },
  {
    id: 'stride_length',
    term: 'Panjang Langkah',
    fullName: 'Step Length',
    plainLabel: 'Jarak tiap satu pijakan kaki',
    group: 'dasar',
    summary: 'Jarak horizontal dari satu pijakan kaki ke pijakan kaki berikutnya dalam meter.',
    detail:
      'Kecepatan lari adalah hasil perkalian antara panjang langkah dan kadens. Memanjangkan langkah secara paksa ke depan tubuh (overstriding) justru membuat lari lebih boros energi.',
    tip: 'Biarkan panjang langkah bertambah alami seiring kekuatan otot dan kelenturan meningkat.',
    example: 'Kadens 170 spm dengan panjang langkah 0,85 m menghasilkan pace sekitar 6:55 /km.',
    relatedIds: ['cadence', 'pace'],
    keywords: ['step length', 'stride', 'overstriding', 'jarak langkah'],
  },
  {
    id: 'split',
    term: 'Split',
    plainLabel: 'Catatan waktu per bagian jarak',
    group: 'dasar',
    summary: 'Pemecahan catatan waktu atau pace pada tiap kilometer atau tiap lap latihan.',
    detail:
      'Melihat split per km membantu mengetahui apakah awal lari Anda terlalu cepat sehingga kehabisan tenaga di akhir, atau sudah cukup merata dari start sampai finis.',
    tip: 'Bandingkan kilometer pertama dengan kilometer terakhir untuk melatih perasaan ritme (pacing).',
    example: 'KM 1: 7:20, KM 2: 7:18, KM 3: 7:15 adalah contoh split yang rapi.',
    relatedIds: ['negative_split', 'pace'],
    keywords: ['lap', 'per km', 'pacing', 'paruh waktu'],
  },
  {
    id: 'negative_split',
    term: 'Negative Split',
    plainLabel: 'Paruh akhir lebih cepat dari awal',
    group: 'dasar',
    summary: 'Strategi berlari dengan memulai lebih santai, lalu perlahan sedikit lebih cepat di paruh kedua.',
    detail:
      'Lawan dari positive split (cepat di awal lalu melambat). Negative split menandakan manajemen energi yang matang karena tubuh sempat panas sebelum meningkatkan usaha.',
    tip: 'Biasakan menahan diri di 1–2 km pertama agar napas tetap tenang sampai selesai.',
    example: 'Paruh pertama rata-rata 7:35 /km dan paruh kedua 7:20 /km (−15 dtk/km).',
    relatedIds: ['split', 'pace', 'long_run'],
    keywords: ['positive split', 'even split', 'strategi pace'],
  },
  {
    id: 'elevation_gain',
    term: 'Elevation Gain',
    plainLabel: 'Total ketinggian tanjakan',
    group: 'dasar',
    summary: 'Jumlah seluruh kenaikan vertikal yang Anda daki sepanjang sesi lari, dalam meter.',
    detail:
      'Angka ini hanya menghitung bagian naik dan tidak dikurangi turunan. Rute dengan banyak tanjakan membuat pace tampak lebih lambat dan detak jantung lebih tinggi meski usaha sama.',
    tip: 'Saat menanjak, perpendek langkah dan jaga detak jantung/napas tetap terkendali—jangan memaksa pace rute datar.',
    example: 'Elevation gain +45 m berarti total menanjak setara sekitar 15 lantai gedung.',
    relatedIds: ['pace', 'rpe'],
    keywords: ['elevasi', 'tanjakan', 'ascent', 'ketinggian', 'bukit'],
  },

  // ── 2. Detak Jantung (6 istilah) ────────────────────────────────────────
  {
    id: 'heart_rate',
    term: 'Heart Rate (HR)',
    plainLabel: 'Jumlah detak jantung per menit',
    group: 'jantung',
    summary: 'Ukuran seberapa cepat jantung memompa darah selama berlari, dinyatakan dalam bpm.',
    detail:
      'Detak jantung bereaksi tidak hanya terhadap kecepatan lari, tetapi juga cuaca panas, kelembapan, tanjakan, kurang tidur, kafein, dan stres harian.',
    tip: 'Gunakan detak jantung sebagai panduan usaha yang jujur, terutama ketika udara sedang terik.',
    example: 'Rata-rata HR 145 bpm saat lari santai pagi hari.',
    relatedIds: ['max_hr', 'resting_hr', 'hr_zones'],
    keywords: ['bpm', 'detak jantung', 'nadi', 'denyut'],
  },
  {
    id: 'max_hr',
    term: 'HR Maksimal',
    fullName: 'Maximum Heart Rate',
    plainLabel: 'Batas tertinggi detak jantung',
    group: 'jantung',
    summary: 'Detak jantung tertinggi yang bisa dicapai jantung Anda saat berusaha sekuat tenaga.',
    detail:
      'Angka ini dipakai sebagai patokan untuk membagi zona latihan 1 sampai 5. Jika belum pernah diuji langsung, estimasi umum seperti rumus Tanaka (208 − 0,7 × usia) bisa dijadikan titik awal.',
    tip: 'Perbarui HR maksimal di tab Profil bila jam olahraga Anda berulang kali mencatat puncak HR lebih tinggi saat lari keras.',
    example: 'Usia 30 tahun memiliki estimasi HR maksimal sekitar 187 bpm.',
    relatedIds: ['resting_hr', 'hrr', 'hr_zones'],
    keywords: ['hrmax', 'hr maks', 'tanaka', 'maksimal'],
  },
  {
    id: 'resting_hr',
    term: 'Resting HR',
    fullName: 'Detak Jantung Istirahat (RHR)',
    plainLabel: 'Detak jantung saat benar-benar santai',
    group: 'jantung',
    summary: 'Jumlah detak jantung per menit ketika tubuh diam sepenuhnya, paling akurat diukur saat baru bangun tidur.',
    detail:
      'Seiring kebugaran jantung meningkat, Resting HR cenderung turun perlahan karena jantung mampu memompa lebih banyak darah di setiap detaknya.',
    tip: 'Jika Resting HR tiba-tiba naik 5–7 bpm dari biasanya selama beberapa hari, itu bisa jadi tanda kurang tidur atau butuh istirahat.',
    example: 'Resting HR orang dewasa sehat umumnya berada di kisaran 50–75 bpm.',
    relatedIds: ['max_hr', 'hrr'],
    keywords: ['rhr', 'istirahat', 'bangun tidur', 'pemulihan'],
  },
  {
    id: 'hrr',
    term: 'HRR (Karvonen)',
    fullName: 'Heart Rate Reserve',
    plainLabel: 'Rentang kerja efektif jantung',
    group: 'jantung',
    summary: 'Selisih antara HR maksimal dan Resting HR untuk menghitung zona detak jantung secara lebih personal.',
    detail:
      'Dibanding persen HR maksimal sederhana, metode Karvonen (% HRR) ikut memperhitungkan kebugaran dasar lewat Resting HR sehingga rentang Zona 2 sering terasa lebih realistis bagi pemula.',
    tip: 'Pastikan usia, Resting HR, dan HR maksimal terisi di tab Profil agar perhitungan % HRR akurat.',
    example: 'HR maks 196 dan Resting HR 56 → HRR = 140. Zona 2 (60–70% HRR) = 140–154 bpm.',
    relatedIds: ['max_hr', 'resting_hr', 'zone_2'],
    keywords: ['karvonen', 'reserve', 'cadangan detak jantung', 'metode hr'],
  },
  {
    id: 'hr_zones',
    term: 'Zona HR (Z1–Z5)',
    fullName: 'Heart Rate Zones',
    plainLabel: '5 tingkatan intensitas lari',
    group: 'jantung',
    summary: 'Pembagian intensitas latihan dari sangat ringan (Z1) hingga maksimal (Z5) berdasarkan detak jantung.',
    detail:
      'Z1 untuk pemulihan aktif, Z2 untuk fondasi daya tahan santai, Z3 untuk ritme sedang/tempo, Z4 untuk kecepatan ambang, dan Z5 untuk sprint singkat maksimal.',
    tip: 'Bagi pelari pemula, habiskan sekitar 80% total waktu lari di Z1–Z2 agar kuat tanpa cepat cedera.',
    example: 'Z1 50–60% · Z2 60–70% · Z3 70–80% · Z4 80–90% · Z5 90–100%.',
    relatedIds: ['zone_2', 'hrr', 'easy_run'],
    keywords: ['zona 1', 'zona 2', 'zona 3', 'zona 4', 'zona 5', 'intensitas'],
  },
  {
    id: 'zone_2',
    term: 'Zona 2',
    fullName: 'Zona Aerobik Santai',
    plainLabel: 'Lari nyaman, masih bisa ngobrol',
    group: 'jantung',
    summary: 'Tingkat usaha ringan–sedang yang paling efektif membangun daya tahan jantung dan efisiensi pembakaran energi.',
    detail:
      'Di zona ini napas terasa dalam tetapi teratur—Anda masih mampu mengucapkan kalimat penuh tanpa terengah-engah. Pemula sering perlu memperlambat pace atau menyelingi jalan kaki agar tetap di Zona 2.',
    tip: 'Tidak masalah jika harus lari-jalan untuk menahan HR di Zona 2. Dalam 4–8 minggu, pace akan membaik sendiri.',
    example: 'Bila HR melewati batas atas Zona 2, jalan kaki 30–60 detik sampai turun kembali.',
    relatedIds: ['easy_run', 'maf', 'hr_zones'],
    keywords: ['z2', 'aerobik', 'talk test', 'ngobrol', 'santai'],
  },

  // ── 3. Beban & Pemulihan (5 istilah) ────────────────────────────────────
  {
    id: 'acwr',
    term: 'ACWR',
    fullName: 'Acute:Chronic Workload Ratio',
    plainLabel: 'Rasio aman lonjakan latihan',
    group: 'beban',
    summary: 'Perbandingan beban lari 7 hari terakhir terhadap rata-rata mingguan 28 hari terakhir.',
    detail:
      'Angka ini membantu mencegah latihan yang tiba-tiba terlalu berat. Zona aman umumnya berada di 0,8–1,3. Jika di atas 1,3, tubuh sedang menerima lonjakan beban yang memperbesar risiko kelelahan atau cedera.',
    tip: 'Bila ACWR masuk kategori tinggi, cukup kurangi jarak atau ganti satu sesi dengan jalan santai dan istirahat.',
    example: 'ACWR 1,05 berarti beban minggu ini hampir seimbang dengan kebiasaan sebulan terakhir.',
    relatedIds: ['trimp', 'rpe'],
    keywords: ['beban latihan', 'cedera', 'lonjakan', 'rasio beban', 'overload'],
  },
  {
    id: 'trimp',
    term: 'TRIMP',
    fullName: 'Training Impulse',
    plainLabel: 'Skor total berat satu sesi',
    group: 'beban',
    summary: 'Satu angka yang menggabungkan durasi lari dan seberapa tinggi detak jantung (atau RPE) Anda.',
    detail:
      'Lari 30 menit dengan HR tinggi menghasilkan skor TRIMP jauh lebih besar dibanding lari santai 30 menit. LAJU memakai TRIMP untuk menghitung beban mingguan dan ACWR secara lebih adil daripada jarak semata.',
    tip: 'Selang-selingi sesi TRIMP tinggi dengan hari istirahat atau sesi santai ber-TRIMP rendah.',
    example: 'Easy run 30 menit bisa bernilai ~40 TRIMP, sedangkan tempo keras bisa > 75 TRIMP.',
    relatedIds: ['acwr', 'rpe'],
    keywords: ['impulse', 'skor beban', 'volume', 'kelelahan'],
  },
  {
    id: 'efficiency_factor',
    term: 'Efisiensi (EF)',
    fullName: 'Efficiency Factor',
    plainLabel: 'Seberapa hemat kerja jantung',
    group: 'beban',
    summary: 'Perbandingan kecepatan lari (meter/menit) terhadap detak jantung rata-rata pada sesi santai.',
    detail:
      'Semakin tinggi angka EF dari bulan ke bulan, artinya Anda bisa berlari lebih cepat pada detak jantung yang sama—atau tetap pada pace yang sama dengan jantung yang lebih santai.',
    tip: 'Bandingkan EF antar sesi santai (Easy/Long Run) pada kondisi cuaca dan rute yang mirip.',
    example: 'EF naik dari 0,92 menjadi 0,98 dalam beberapa minggu menandakan kebugaran aerobik membaik.',
    relatedIds: ['cardiac_drift', 'zone_2'],
    keywords: ['ef', 'efisiensi aerobik', 'hemat', 'progres'],
  },
  {
    id: 'cardiac_drift',
    term: 'Cardiac Drift',
    plainLabel: 'Kenaikan HR di paruh akhir lari',
    group: 'beban',
    summary: 'Persentase kenaikan detak jantung pada paruh kedua lari meski kecepatan relatif tetap.',
    detail:
      'Saat lari kontinu cukup lama (≥ 30 menit), dehidrasi ringan, panas cuaca, atau daya tahan dasar yang belum matang membuat jantung harus berdetak lebih cepat untuk mempertahankan pace yang sama.',
    tip: 'Drift ≤ 5% tergolong stabil. Minum cukup air sebelum lari dan mulai lebih santai bila drift sering tinggi.',
    example: 'Paruh awal 144 bpm dan paruh akhir 149 bpm pada pace sama → drift sekitar 3,5%.',
    relatedIds: ['efficiency_factor', 'long_run'],
    keywords: ['drift', 'decoupling', 'dehidrasi', 'stabilitas aerobik'],
  },
  {
    id: 'rpe',
    term: 'RPE',
    fullName: 'Rating of Perceived Exertion',
    plainLabel: 'Skala rasa capek 1–10',
    group: 'beban',
    summary: 'Penilaian subjektif seberapa berat sebuah sesi lari terasa, dari 1 (sangat ringan) hingga 10 (maksimal).',
    detail:
      'Sensor detak jantung kadang meleset atau tidak selalu dipakai. Skala RPE melengkapi data objektif karena menangkap sinyal tubuh seperti kaki pegal, napas berat, atau kurang tidur.',
    tip: 'Sesi lari santai idealnya terasa di angka 3–4 (nyaman, masih bisa berbincang santai).',
    example: 'RPE 3 = santai · RPE 6 = sedang-menantang · RPE 8 = keras · RPE 10 = habis-habisan.',
    relatedIds: ['easy_run', 'tempo', 'trimp'],
    keywords: ['skala usaha', 'capek', 'lelah', 'subjektif'],
  },

  // ── 4. Jenis Latihan (5 istilah) ────────────────────────────────────────
  {
    id: 'easy_run',
    term: 'Easy Run',
    plainLabel: 'Lari santai pembangun fondasi',
    group: 'jenis_latihan',
    summary: 'Sesi lari dengan usaha ringan (Zona 2, RPE 3–4) yang menjadi porsi terbesar dalam latihan lari.',
    detail:
      'Meski terasa lambat, Easy Run memperkuat pembuluh darah kecil, tendon, dan otot tanpa menumpuk kelelahan berat sehingga Anda siap berlatih lagi secara rutin.',
    tip: 'Setelah selesai Easy Run, tubuh seharusnya terasa segar dan merasa sanggup menambah 10 menit lagi.',
    example: '25–40 menit santai di Zona 2; boleh diselingi jalan kaki singkat.',
    relatedIds: ['zone_2', 'long_run', 'rpe'],
    keywords: ['lari santai', 'recovery', 'dasar', '80/20'],
  },
  {
    id: 'long_run',
    term: 'Long Run',
    plainLabel: 'Lari santai berdurasi paling panjang',
    group: 'jenis_latihan',
    summary: 'Satu sesi lari santai per minggu dengan jarak atau durasi sedikit lebih panjang dari hari lainnya.',
    detail:
      'Tujuan Long Run adalah melatih daya tahan tubuh dan mental untuk bergerak lebih lama, bukan mengejar rekor kecepatan. Jaga intensitasnya tetap di kisaran santai.',
    tip: 'Tambahkan durasi Long Run bertahap sekitar 5 menit saja per minggu dan siapkan air minum bila > 45 menit.',
    example: 'Jika hari biasa 25–30 menit, Long Run akhir pekan bisa 40–45 menit santai.',
    relatedIds: ['easy_run', 'cardiac_drift', 'negative_split'],
    keywords: ['lari jauh', 'akhir pekan', 'endurance', 'daya tahan'],
  },
  {
    id: 'tempo',
    term: 'Tempo Run',
    plainLabel: 'Lari cepat stabil yang menantang',
    group: 'jenis_latihan',
    summary: 'Lari pada kecepatan menengah-tinggi yang dipertahankan stabil selama durasi tertentu (Zona 3–4 awal).',
    detail:
      'Sering disebut intensitas "nyaman-tapi-menantang": Anda hanya bisa mengucapkan beberapa kata pendek, tetapi tidak sampai kehabisan napas seperti sprint.',
    tip: 'Selalu awali dengan 10 menit pemanasan santai dan akhiri dengan 5–10 menit pendinginan.',
    example: '10 mnt pemanasan + 15 mnt pace tempo + 5 mnt pendinginan.',
    relatedIds: ['interval', 'hr_zones', 'rpe'],
    keywords: ['threshold', 'ambang', 'lari cepat stabil'],
  },
  {
    id: 'interval',
    term: 'Interval',
    plainLabel: 'Selang-seling cepat dan istirahat',
    group: 'jenis_latihan',
    summary: 'Latihan berulang antara segmen lari cepat singkat dan jeda jalan atau joging pelan untuk pemulihan.',
    detail:
      'Struktur ini melatih kapasitas jantung dan kecepatan kaki tanpa harus menahan usaha keras terus-menerus. Cocok dilakukan maksimal 1 kali seminggu setelah terbiasa rutin lari santai.',
    tip: 'Jaga kecepatan ulangan pertama tidak terlalu ngebut agar ulangan terakhir tetap kuat dan rapi.',
    example: '6 × (1 menit cepat + 2 menit jalan kaki santai).',
    relatedIds: ['tempo', 'split', 'hr_zones'],
    keywords: ['speed', 'ulangan', 'rep', 'fartlek', 'cepat'],
  },
  {
    id: 'maf',
    term: 'Metode MAF',
    fullName: 'Maximum Aerobic Function',
    plainLabel: 'Batas HR aerobik 180 − usia',
    group: 'jenis_latihan',
    summary: 'Pendekatan latihan aerobik yang menjaga detak jantung tetap di bawah batas 180 dikurangi usia (maks 165 untuk usia ≤ 16).',
    detail:
      'Dikembangkan oleh Dr. Phil Maffetone untuk membangun daya tahan dasar dengan risiko cedera dan kelelahan rendah. Kuncinya adalah kesabaran menahan pace di bawah batas HR MAF.',
    tip: 'Cocok bila Anda ingin fokus menstabilkan detak jantung dulu sebelum banyak memasukkan latihan kecepatan.',
    example: 'Usia 30 tahun → batas atas MAF dasar sekitar 150 bpm (rentang 140–150 bpm).',
    relatedIds: ['zone_2', 'easy_run', 'efficiency_factor'],
    keywords: ['maffetone', '180 kurangi usia', 'aerobik'],
  },
] as const;

export const GLOSSARY_BY_ID: Record<string, GlossaryTerm> = Object.fromEntries(
  GLOSSARY_TERMS.map((item) => [item.id, item]),
);

export const GLOSSARY_BY_GROUP: Record<GlossaryGroup, GlossaryTerm[]> = {
  dasar: GLOSSARY_TERMS.filter((item) => item.group === 'dasar'),
  jantung: GLOSSARY_TERMS.filter((item) => item.group === 'jantung'),
  beban: GLOSSARY_TERMS.filter((item) => item.group === 'beban'),
  jenis_latihan: GLOSSARY_TERMS.filter((item) => item.group === 'jenis_latihan'),
};

/** Cari istilah lari berdasarkan kata kunci (judul, kepanjangan, label awam, ringkasan, dan sinonim) serta filter kategori opsional. */
export function searchGlossary(
  query: string,
  group: GlossaryGroup | 'all' = 'all',
): GlossaryTerm[] {
  const pool = group === 'all' ? GLOSSARY_TERMS : GLOSSARY_BY_GROUP[group];
  const q = query.trim().toLowerCase();
  if (!q) return [...pool];

  const tokens = q.split(/\s+/).filter(Boolean);
  return pool.filter((item) => {
    const haystack = [
      item.id,
      item.term,
      item.fullName ?? '',
      item.plainLabel,
      item.summary,
      item.detail,
      ...(item.keywords ?? []),
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}
