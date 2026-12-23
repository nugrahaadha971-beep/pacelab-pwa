import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, X } from 'lucide-react';
import {
  GLOSSARY_BY_GROUP,
  GLOSSARY_BY_ID,
  GLOSSARY_GROUPS,
  GLOSSARY_TERMS,
  searchGlossary,
  type GlossaryGroup,
} from '../data/glossary';
import { useDialog } from './useDialog';

type GroupFilter = GlossaryGroup | 'all';

const GROUP_LABEL: Record<GlossaryGroup, string> = {
  dasar: 'Dasar Lari',
  jantung: 'Detak Jantung',
  beban: 'Beban & Pemulihan',
  jenis_latihan: 'Jenis Latihan',
};

interface GlossarySheetProps {
  open: boolean;
  initialTermId?: string | null;
  onClose: () => void;
  z?: string;
}

/** Bottom sheet Kamus Istilah Lari dengan pencarian real-time, filter kategori, accordion, Escape, dan backdrop close. */
export default function GlossarySheet({ open, initialTermId = null, onClose, z = 'z-[100]' }: GlossarySheetProps) {
  const titleId = useId();
  const searchInputId = useId();
  const dialogRef = useDialog<HTMLDivElement>(onClose, open);
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<GroupFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialTermId && GLOSSARY_BY_ID[initialTermId]) {
      setQuery('');
      setGroup('all');
      setExpandedId(initialTermId);
      setHighlightedId(initialTermId);

      const frame = requestAnimationFrame(() => {
        itemRefs.current[initialTermId]?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      });
      const timer = window.setTimeout(() => {
        setHighlightedId((curr) => (curr === initialTermId ? null : curr));
      }, 2200);
      return () => {
        cancelAnimationFrame(frame);
        window.clearTimeout(timer);
      };
    }
    setHighlightedId(null);
    return undefined;
  }, [open, initialTermId]);

  const results = useMemo(() => searchGlossary(query, group), [query, group]);

  const jumpToTerm = (termId: string) => {
    if (!GLOSSARY_BY_ID[termId]) return;
    setQuery('');
    setGroup('all');
    setExpandedId(termId);
    setHighlightedId(termId);
    requestAnimationFrame(() => {
      itemRefs.current[termId]?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    });
  };

  if (!open) return null;

  const modalContent = (
    <div
      className={`fixed inset-0 ${z} flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4`}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-white/10 bg-[#121215] shadow-2xl sm:rounded-3xl"
      >
        {/* Header & Kontrol Pencarian */}
        <div className="shrink-0 border-b border-white/[0.08] px-5 pb-3.5 pt-3 sm:pt-5">
          <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-full bg-[#27272E] sm:hidden" />

          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id={titleId} className="font-display text-lg font-bold tracking-tight text-white">
                Kamus Istilah Lari
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                {GLOSSARY_TERMS.length} istilah penting dalam bahasa sehari-hari
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup kamus istilah"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <X size={20} aria-hidden />
            </button>
          </div>

          <div className="relative mt-3.5">
            <label htmlFor={searchInputId} className="sr-only">
              Cari istilah lari
            </label>
            <Search
              size={16}
              aria-hidden
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400"
            />
            <input
              id={searchInputId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari istilah, mis. pace, zona 2, ACWR, kadens..."
              className="block min-h-[44px] w-full rounded-2xl border border-white/10 bg-[#171A18] py-2 pl-10 pr-11 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#BEF264] focus:outline-none focus:ring-2 focus:ring-[#BEF264]/30"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Hapus kata pencarian"
                className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-xl text-zinc-400 transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
              >
                <X size={16} aria-hidden />
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Filter kategori kamus"
            className="-mx-1 mt-3 flex gap-1.5 overflow-x-auto pb-0.5 pl-1 pr-4"
          >
            <button
              type="button"
              aria-pressed={group === 'all'}
              onClick={() => setGroup('all')}
              className={`min-h-[44px] shrink-0 whitespace-nowrap rounded-xl border px-3.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                group === 'all'
                  ? 'border-[#BEF264] bg-[#BEF264] text-[#09090B]'
                  : 'border-white/10 bg-[#171A18] text-zinc-300 hover:border-white/20 hover:text-white'
              }`}
            >
              Semua ({GLOSSARY_TERMS.length})
            </button>
            {GLOSSARY_GROUPS.map((g) => {
              const active = group === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setGroup(g.id)}
                  className={`min-h-[44px] shrink-0 whitespace-nowrap rounded-xl border px-3.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264] ${
                    active
                      ? 'border-[#BEF264] bg-[#BEF264] text-[#09090B]'
                      : 'border-white/10 bg-[#171A18] text-zinc-300 hover:border-white/20 hover:text-white'
                  }`}
                >
                  {g.label} ({GLOSSARY_BY_GROUP[g.id].length})
                </button>
              );
            })}
          </div>
        </div>

        {/* Daftar Accordion Istilah */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-3">
          {results.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-[#171A18] px-4 py-12 text-center">
              <p className="text-sm font-semibold text-zinc-200">Istilah tidak ditemukan</p>
              <p className="mt-1 max-w-xs text-xs text-zinc-400">
                Coba kata kunci lain atau tampilkan semua kategori untuk menjelajahi seluruh istilah lari.
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setGroup('all');
                }}
                className="mt-4 min-h-[44px] whitespace-nowrap rounded-xl border border-white/15 bg-[#1E2220] px-4 text-xs font-bold text-zinc-100 transition hover:border-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
              >
                Tampilkan semua istilah
              </button>
            </div>
          ) : (
            <>
              <div className="mb-2 text-xs tabular-nums text-zinc-400" aria-live="polite">
                Menampilkan {results.length} dari {GLOSSARY_TERMS.length} istilah
              </div>
              <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#171A18]">
                {results.map((item) => {
                  const isOpen = expandedId === item.id;
                  const isHighlighted = highlightedId === item.id;
                  const panelId = `glossary-panel-${item.id}`;
                  return (
                    <div
                      key={item.id}
                      ref={(el) => {
                        itemRefs.current[item.id] = el;
                      }}
                      className={`transition-colors first:rounded-t-2xl last:rounded-b-2xl ${
                        isHighlighted ? 'bg-[#BEF264]/[0.07] ring-1 ring-inset ring-[#BEF264]/45' : ''
                      }`}
                    >
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-controls={panelId}
                        onClick={() => setExpandedId(isOpen ? null : item.id)}
                        className="flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-white/[0.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#BEF264]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="font-display text-sm font-bold text-white">{item.term}</span>
                            {item.fullName && (
                              <span className="text-xs text-zinc-400">{item.fullName}</span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-zinc-400">
                            <span>{item.plainLabel}</span>
                            <span aria-hidden className="text-zinc-600">·</span>
                            <span className="text-zinc-500">{GROUP_LABEL[item.group]}</span>
                          </div>
                        </div>
                        <ChevronDown
                          size={18}
                          aria-hidden
                          className={`shrink-0 text-zinc-400 transition-transform duration-150 ${
                            isOpen ? 'rotate-180 text-[#BEF264]' : ''
                          }`}
                        />
                      </button>

                      {isOpen && (
                        <div id={panelId} className="space-y-3 border-t border-white/[0.06] px-4 pb-4 pt-3 text-xs leading-relaxed">
                          <p className="font-medium text-zinc-100">{item.summary}</p>
                          <p className="text-zinc-300">{item.detail}</p>

                          <div className="rounded-xl border border-white/[0.08] bg-[#1E2220] px-3.5 py-2.5">
                            <div className="font-semibold text-[#BEF264]">Tips praktis</div>
                            <p className="mt-0.5 text-zinc-200">{item.tip}</p>
                          </div>

                          {item.example && (
                            <p className="font-mono text-[11px] leading-relaxed tabular-nums text-zinc-400">
                              Contoh: {item.example}
                            </p>
                          )}

                          {item.relatedIds && item.relatedIds.length > 0 && (
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1">
                              <span className="text-[11px] font-medium text-zinc-500">Lihat juga:</span>
                              {item.relatedIds.map((relId) => {
                                const rel = GLOSSARY_BY_ID[relId];
                                if (!rel) return null;
                                return (
                                  <button
                                    key={relId}
                                    type="button"
                                    onClick={() => jumpToTerm(relId)}
                                    className="min-h-[36px] whitespace-nowrap rounded-lg px-2 text-xs font-semibold text-sky-400 underline-offset-4 transition hover:text-sky-300 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
                                  >
                                    {rel.term}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
