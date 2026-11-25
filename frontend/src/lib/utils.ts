import clsx, { type ClassValue } from 'clsx';
import { format } from 'date-fns';

export const cn = (...inputs: ClassValue[]) => clsx(inputs);

export const formatDateTime = (iso: string | null | undefined) =>
  iso ? format(new Date(iso), 'EEE M/d h:mm:ss a') : '—';

export const formatShortDateTime = (iso: string | null | undefined) =>
  iso ? format(new Date(iso), 'MMM d, h:mm a') : '—';

export const formatClock = (iso: string | null | undefined) =>
  iso ? format(new Date(iso), 'h:mm a') : '';

export const formatQuotaReset = (iso: string | null | undefined) =>
  iso ? format(new Date(iso), 'h:mm a') : '';

export const initials = (name: string) =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

/** Robust little email extractor used for CSV / TXT lead uploads. */
export const CSV_EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

export interface ParsedLeads {
  recipients: { email: string; name?: string | null }[];
  duplicates: number;
  invalidLines: number;
}

export function parseLeadFile(text: string): ParsedLeads {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const seen = new Set<string>();
  const recipients: { email: string; name?: string | null }[] = [];
  let duplicates = 0;
  let invalidLines = 0;

  for (const rawLine of lines) {
    const matches = rawLine.match(CSV_EMAIL_RE);
    if (!matches?.length) {
      // Skip a header row such as "email,name"
      if (recipients.length === 0 && /e-?mail/i.test(rawLine)) continue;
      invalidLines += 1;
      continue;
    }
    for (const match of matches) {
      const email = match.trim().toLowerCase();
      if (seen.has(email)) {
        duplicates += 1;
        continue;
      }
      seen.add(email);

      // Try to pick a name from the same line (first non-email cell).
      const cells = rawLine.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ''));
      const name = cells.find((c) => c && !CSV_EMAIL_RE.test(c) && !/^e-?mail$/i.test(c));
      recipients.push({ email, name: name && name.length <= 80 ? name : null });
    }
  }

  return { recipients, duplicates, invalidLines };
}

export const statusLabel = (status: string) => {
  switch (status) {
    case 'SCHEDULED':
      return 'Scheduled';
    case 'SENDING':
      return 'Sending';
    case 'SENT':
      return 'Sent';
    case 'FAILED':
      return 'Failed';
    case 'CANCELLED':
      return 'Cancelled';
    default:
      return status;
  }
};
