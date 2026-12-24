/** Numbers, the way people say them. */
export const ms = (/** @type {number} */ n) => (n < 10 ? `${n.toFixed(1)} ms` : n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(2)} s`);
export const bytes = (/** @type {number} */ n) => (n < 1000 ? `${n} B` : n < 1e6 ? `${(n / 1000).toFixed(n < 1e4 ? 1 : 0)} KB` : `${(n / 1e6).toFixed(1)} MB`);

const UNITS = { en: [['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]], tr: [['gün', 86400], ['saat', 3600], ['dakika', 60], ['saniye', 1]] };
export function span(/** @type {number} */ seconds, lang = 'en') {
  const [unit, size] = UNITS[lang].find(([, s]) => seconds >= Number(s)) ?? UNITS[lang].at(-1);
  const n = Math.round(seconds / Number(size));
  return `${n} ${unit}${lang === 'en' && n !== 1 ? 's' : ''}`;
}

/** Parsers name things in English. A language can have its own name for them, and does not have to. */
export function called(words, name) {
  const [, kind, whose] = /^(Certificate for )(.+)$/.exec(name) ?? [];
  return words.names?.[name] ?? (kind && words.names?.[`${kind}*`]?.replace('*', whose)) ?? name;
}

/** What a field is for. Sites make up headers of their own, and those share one answer. */
export const explain = (words, key) => words.fields[key] ?? (key.startsWith('http.header.') ? words.fields['http.header'] : undefined);
