import { useMemo } from 'react';
import { ArrowRight } from 'lucide-react';
import type { UserProfile, Workout } from '../analytics/types';
import { GLOSSARY_TERMS } from '../data/glossary';
import { computeBeginnerInsights, type InsightTone } from '../utils/beginnerInsights';

const TONE_TEXT: Record<InsightTone, string> = {
  good: 'text-[#BEF264]',
  warn: 'text-amber-300',
  bad: 'text-rose-400',
  info: 'text-sky-400',
  neutral: 'text-zinc-400',
};

const TONE_VALUE: Record<InsightTone, string> = {
  good: 'text-[#BEF264]',
  warn: 'text-amber-300',
  bad: 'text-rose-400',
  info: 'text-sky-400',
  neutral: 'text-white',
};

const TONE_BAR: Record<InsightTone, string> = {
  good: 'bg-[#BEF264]',
  warn: 'bg-amber-400',
  bad: 'bg-rose-400',
  info: 'bg-sky-400',
  neutral: 'bg-zinc-500',
};

const HERO_SURFACE: Record<InsightTone, string> = {
  good: 'border-[#BEF264]/25 bg-[#171A18]',
  warn: 'border-amber-400/25 bg-[#171A18]',
  bad: 'border-rose-500/30 bg-[#171A18]',
  info: 'border-sky-400/25 bg-[#171A18]',
  neutral: 'border-white/10 bg-[#171A18]',
};

const BASIC_GUIDE_ITEMS = [
  {
    num: '01.',
    title: 'Lari santai seharusnya masih bisa diajak ngobrol',
    body: 'Jika napas sudah terengah-engah di sesi santai, perlambat pace atau selingi jalan kaki singkat. Mayoritas latihan pemula paling efektif dilakukan di intensitas ringan.',
    termId: 'zone_2',
    termLabel: 'Pelajari Zona 2',
  },
  {
    num: '02.',
    title: 'Tambah jarak mingguan pelan-pelan',
    body: 'Jaga kenaikan jarak sekitar 10–20% dibanding minggu sebelumnya agar otot, sendi, dan tendon sempat beradaptasi tanpa memicu nyeri atau kelelahan berlebih.',
    termId: 'acwr',
    termLabel: 'Pelajari ACWR',
  },
  {
    num: '03.',
    title: 'Konsisten lebih penting daripada cepat',
    body: 'Tiga kali lari ringan berdurasi 20–30 menit dalam seminggu membangun daya tahan jauh lebih stabil dibanding satu kali lari keras lalu berhenti lama karena pegal.',
    termId: 'easy_run',
    termLabel: 'Pelajari Easy Run',
  },
] as const;

interface BeginnerAnalyticsProps {
  profile: UserProfile;
  workouts: ReadonlyArray<Workout>;
  onOpenGlossary: (termId?: string) => void;
  onSwitchToFull?: () => void;
}

/** Tampilan Analitik ramah pemula: 1 Hero Insight utama, 6 kartu metrik berbahasa awam, dan panduan dasar. */
export default function BeginnerAnalytics({
  profile,
  workouts,
  onOpenGlossary,
  onSwitchToFull,
}: BeginnerAnalyticsProps) {
  const insights = useMemo(
    () => computeBeginnerInsights(workouts, profile),
    [workouts, profile],
  );
  const { hero, cards } = insights;

  return (
    <div className="space-y-5">
      {/* Hero Insight Card (satu fokus utama per layar) */}
      <section
        aria-label="Kesimpulan latihan utama"
        className={`rounded-3xl border p-5 sm:p-6 ${HERO_SURFACE[hero.tone]}`}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <span className={`font-bold ${TONE_TEXT[hero.tone]}`}>{hero.eyebrow}</span>
          {insights.hasData && (
            <>
              <span aria-hidden className="text-zinc-600">·</span>
              <span className="tabular-nums text-zinc-400">
                Dari {insights.totalRuns} sesi lari tercatat
              </span>
            </>
          )}
        </div>

        <h2 className="mt-2 max-w-2xl text-balance font-display text-xl font-bold leading-snug tracking-tight text-white sm:text-2xl">
          {hero.title}
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-300">{hero.body}</p>

        <div className="mt-4 flex flex-col gap-3 border-t border-white/[0.08] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs leading-relaxed text-zinc-200">
            <span className="font-semibold text-white">Langkah berikut: </span>
            {hero.actionTip}
          </p>
          <button
            type="button"
            onClick={() => onOpenGlossary(hero.glossaryId)}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 self-start whitespace-nowrap rounded-xl border border-white/15 bg-[#1E2220] px-3.5 text-xs font-bold text-[#BEF264] transition hover:border-[#BEF264]/40 hover:bg-[#252A27] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] sm:self-auto"
          >
            <span>Pelajari istilah</span>
            <ArrowRight size={14} aria-hidden />
          </button>
        </div>
      </section>

      {/* 6 Kartu Metrik Berbahasa Awam (2 kolom mobile, 3 kolom layar lebar) */}
      <section aria-label="Ringkasan metrik pemula">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 lg:gap-4">
          {cards.map((card) => (
            <article
              key={card.id}
              className="sport-card flex flex-col justify-between p-4 sm:p-5"
            >
              <div>
                <h3 className="font-sans text-xs font-medium text-zinc-400">{card.title}</h3>
                <div
                  className={`mt-2 font-mono text-2xl font-extrabold tracking-tight tabular-nums sm:text-[28px] ${TONE_VALUE[card.tone]}`}
                >
                  {card.value}
                  {card.unit && (
                    <span className="ml-1 font-sans text-xs font-semibold text-zinc-400">
                      {card.unit}
                    </span>
                  )}
                </div>
                <div className={`mt-1 text-xs font-semibold ${TONE_TEXT[card.tone]}`}>
                  {card.statusLabel}
                </div>

                {card.progressPct != null && (
                  <div
                    className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]"
                    role="progressbar"
                    aria-valuenow={card.progressPct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={card.title}
                  >
                    <div
                      className={`h-full rounded-full ${TONE_BAR[card.tone]}`}
                      style={{ width: `${Math.min(100, Math.max(0, card.progressPct))}%` }}
                    />
                  </div>
                )}

                <p className="mt-2 text-xs leading-relaxed text-zinc-400">{card.explanation}</p>
              </div>

              <div className="mt-3 border-t border-white/[0.06] pt-1">
                <button
                  type="button"
                  onClick={() => onOpenGlossary(card.glossaryId)}
                  className="-ml-1 inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-lg px-1 text-xs font-semibold text-[#BEF264] transition hover:text-[#d8f999] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                >
                  <span>Pelajari</span>
                  <ArrowRight size={13} aria-hidden />
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Card Panduan Dasar */}
      <section aria-label="Panduan dasar lari untuk pemula" className="sport-card p-5 sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-display text-base font-bold text-white">
            Panduan Dasar Membaca Data
          </h3>
          <span className="text-xs text-zinc-400">3 prinsip awal</span>
        </div>

        <ol className="mt-3 divide-y divide-white/[0.07]">
          {BASIC_GUIDE_ITEMS.map((item) => (
            <li key={item.num} className="flex flex-col gap-1.5 py-3.5 first:pt-2 last:pb-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="min-w-0 max-w-2xl">
                <div className="text-sm font-semibold text-zinc-100">
                  <span className="mr-1.5 font-mono text-xs font-bold text-[#BEF264]">{item.num}</span>
                  {item.title}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">{item.body}</p>
              </div>
              <button
                type="button"
                onClick={() => onOpenGlossary(item.termId)}
                className="-ml-1 inline-flex min-h-[44px] shrink-0 items-center gap-1 self-start whitespace-nowrap rounded-lg px-1 text-xs font-semibold text-sky-400 transition hover:text-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] sm:ml-0 sm:self-center"
              >
                <span>{item.termLabel}</span>
                <ArrowRight size={13} aria-hidden />
              </button>
            </li>
          ))}
        </ol>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-3">
          <button
            type="button"
            onClick={() => onOpenGlossary()}
            className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-[#1E2220] px-4 text-xs font-bold text-zinc-100 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <span>Buka semua {GLOSSARY_TERMS.length} istilah</span>
            <ArrowRight size={14} aria-hidden />
          </button>

          {onSwitchToFull && (
            <button
              type="button"
              onClick={onSwitchToFull}
              className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-lg px-2 text-xs font-semibold text-zinc-400 transition hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              Lihat grafik lengkap →
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
