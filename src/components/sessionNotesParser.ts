export interface NoteSection {
  label: string | null;
  body: string;
  tone: 'lime' | 'sky' | 'plain';
}

export interface ParsedSessionNotes {
  items: NoteSection[];
  isLong: boolean;
}

const LIME_LABELS = new Set([
  'eksekusi',
  'teknik napas',
  'latihan berdiri',
  'fokus',
  'target',
]);

const SKY_LABELS = new Set([
  'kadens',
  'kadens & postur',
  'postur',
  'hidrasi',
  'pemanasan',
  'pendinginan',
  'pemulihan',
  'catatan',
]);

const SECTION_LABEL_REGEX =
  /(?:^|(?<=[.;|\n]\s*|\s+))((?:Eksekusi|Teknik Napas|Kadens & Postur|Kadens|Postur|Latihan Berdiri|Strategi Pacing(?:\s+[A-Za-z0-9]+)?|Hidrasi|Pemanasan|Pendinginan|Pemulihan|Fokus|Target|Catatan)\s*:)/gi;

function resolveTone(rawLabel: string): 'lime' | 'sky' {
  const key = rawLabel.replace(/:$/, '').trim().toLowerCase();
  if (key.startsWith('strategi pacing')) return 'lime';
  if (LIME_LABELS.has(key)) return 'lime';
  if (SKY_LABELS.has(key)) return 'sky';
  return 'lime';
}

/**
 * Pecah string `notes` sesi latihan menjadi baris terstruktur dengan highlight label.
 * Aman terhadap rasio/waktu seperti `3:3`, `2:2`, `80:20`, atau `5:30/km`.
 */
export function parseStructuredSessionNotes(raw: string | null | undefined): ParsedSessionNotes {
  if (!raw || !raw.trim()) {
    return { items: [], isLong: false };
  }

  const normalized = raw
    .replace(/\r\n/g, '\n')
    .replace(SECTION_LABEL_REGEX, '\n$1')
    .trim();

  const rawLines = normalized
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const labelLineRegex =
    /^((?:Eksekusi|Teknik Napas|Kadens & Postur|Kadens|Postur|Latihan Berdiri|Strategi Pacing(?:\s+[A-Za-z0-9]+)?|Hidrasi|Pemanasan|Pendinginan|Pemulihan|Fokus|Target|Catatan)\s*:)\s*(.*)$/i;

  const items: NoteSection[] = [];
  for (const line of rawLines) {
    const m = labelLineRegex.exec(line);
    if (m) {
      const label = m[1].trim();
      const body = m[2].trim();
      if (body || label) {
        items.push({
          label,
          body,
          tone: resolveTone(label),
        });
      }
    } else {
      items.push({
        label: null,
        body: line,
        tone: 'plain',
      });
    }
  }

  const totalChars = items.reduce(
    (sum, item) => sum + (item.label ? item.label.length + 1 : 0) + item.body.length,
    0,
  );
  const estimatedWrappedLines = items.reduce(
    (sum, item) =>
      sum + Math.max(1, Math.ceil(((item.label ? item.label.length + 1 : 0) + item.body.length) / 56)),
    0,
  );
  const isLong = items.length > 3 || estimatedWrappedLines > 3 || totalChars > 170;

  return { items, isLong };
}
