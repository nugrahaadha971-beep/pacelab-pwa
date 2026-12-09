import { useState } from 'react';
import { ChevronDown, ChevronUp, FileText } from 'lucide-react';
import { parseStructuredSessionNotes } from './sessionNotesParser';

interface SessionNotesCardProps {
  notes?: string | null;
  className?: string;
}

export default function SessionNotesCard({ notes, className = '' }: SessionNotesCardProps) {
  const [expanded, setExpanded] = useState(false);
  const { items, isLong } = parseStructuredSessionNotes(notes);

  if (items.length === 0) return null;

  const visibleItems = isLong && !expanded ? items.slice(0, 3) : items;

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`rounded-xl border border-zinc-800 bg-zinc-900/90 p-3.5 text-xs leading-relaxed ${className}`}
    >
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
        <FileText size={12} className="shrink-0 text-[#A3E635]" aria-hidden />
        <span>Panduan Sesi</span>
      </div>

      <div className="space-y-1.5">
        {visibleItems.map((item, idx) => (
          <p
            key={`${idx}-${item.label ?? 'plain'}`}
            className={`text-zinc-200 ${
              isLong && !expanded && items.length <= 2 ? 'line-clamp-3' : ''
            }`}
          >
            {item.label && (
              <span
                className={`mr-1.5 font-bold ${
                  item.tone === 'sky' ? 'text-sky-400' : 'text-[#A3E635]'
                }`}
              >
                {item.label}
              </span>
            )}
            <span>{item.body}</span>
          </p>
        ))}
      </div>

      {isLong && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((prev) => !prev);
          }}
          aria-expanded={expanded}
          className="mt-2.5 inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-zinc-700/80 bg-zinc-800/70 px-2.5 py-1 text-[11px] font-semibold text-[#A3E635] transition hover:border-[#A3E635]/40 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635]"
        >
          <span>{expanded ? 'Sembunyikan' : 'Lihat Panduan & Teknik Napas'}</span>
          {expanded ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
        </button>
      )}
    </div>
  );
}
