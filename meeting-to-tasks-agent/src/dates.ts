const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
}

function toISO(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

/** Days from `from` until the next `weekday`, counting `from` itself as 0. */
function daysUntilWeekday(from: Date, weekday: number): number {
  const diff = (weekday - from.getUTCDay() + 7) % 7;
  return diff;
}

export interface DueMatch {
  due: string;
  /** The phrase that produced the date, for stripping from task text. */
  phrase: string;
}

/**
 * Find a due date in free text, resolved against the meeting date.
 * Supported: ISO dates, "tomorrow", "in N days", "next week",
 * weekday names ("by Friday"), and "next <weekday>" (the plain
 * occurrence plus 7 days). Returns null when nothing matches.
 */
export function findDue(text: string, meetingDateISO: string): DueMatch | null {
  const meeting = parseISODate(meetingDateISO);
  const lower = text.toLowerCase();

  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(lower);
  if (iso?.[1]) return { due: iso[1], phrase: iso[1] };

  if (/\btomorrow\b/.test(lower)) {
    return { due: toISO(addDays(meeting, 1)), phrase: 'tomorrow' };
  }

  const inDays = /\bin\s+(\d{1,3})\s+days?\b/.exec(lower);
  if (inDays?.[1]) {
    return { due: toISO(addDays(meeting, Number(inDays[1]))), phrase: inDays[0] };
  }

  if (/\bnext week\b/.test(lower)) {
    return { due: toISO(addDays(meeting, 7)), phrase: 'next week' };
  }

  const weekdayPattern = Object.keys(WEEKDAYS).join('|');
  const nextWeekday = new RegExp(`\\bnext\\s+(${weekdayPattern})\\b`).exec(lower);
  if (nextWeekday?.[1]) {
    const target = WEEKDAYS[nextWeekday[1]] ?? 0;
    return {
      due: toISO(addDays(meeting, daysUntilWeekday(meeting, target) + 7)),
      phrase: nextWeekday[0],
    };
  }

  const plainWeekday = new RegExp(`\\b(${weekdayPattern})\\b`).exec(lower);
  if (plainWeekday?.[1]) {
    const target = WEEKDAYS[plainWeekday[1]] ?? 0;
    return {
      due: toISO(addDays(meeting, daysUntilWeekday(meeting, target))),
      phrase: plainWeekday[0],
    };
  }

  return null;
}

/** Remove a trailing "by/on <date phrase>" (and the bare phrase) from task text. */
export function stripDuePhrase(text: string, phrase: string): string {
  let cleaned = text;
  const byPhrase = new RegExp(`\\s+(?:by|on)\\s+${escapeRegExp(phrase)}\\s*$`, 'i');
  cleaned = cleaned.replace(byPhrase, '');
  const bare = new RegExp(`\\s+${escapeRegExp(phrase)}\\s*$`, 'i');
  cleaned = cleaned.replace(bare, '');
  return cleaned.trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
