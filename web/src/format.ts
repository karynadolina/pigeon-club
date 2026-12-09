import type { Lang } from './i18n';

const locale = (lang: Lang) => (lang === 'uk' ? 'uk-UA' : 'en-GB');
const pad = (n: number) => String(n).padStart(2, '0');

/** 1234.5 → "1 234,50" (uk) / "1,234.50" (en) */
export function formatSpeed(value: number, lang: Lang): string {
  return new Intl.NumberFormat(locale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

export function formatPercent(share: number, lang: Lang): string {
  return new Intl.NumberFormat(locale(lang), { style: 'percent', maximumFractionDigits: 1 }).format(share);
}

/** All times are shown in UTC, exactly as the protocol carries them. */
export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${formatTime(ms)}`;
}

export function formatDate(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
}

export function formatTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** 7 530 000 → "2 год 05 хв 30 с" */
export function formatDuration(ms: number, lang: Lang): string {
  const units = lang === 'uk' ? { d: 'д', h: 'год', m: 'хв', s: 'с' } : { d: 'd', h: 'h', m: 'min', s: 's' };
  const total = Math.round(Math.abs(ms) / 1000);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days > 0) return `${days} ${units.d} ${hours} ${units.h}`;
  if (hours > 0) return `${hours} ${units.h} ${pad(minutes)} ${units.m} ${pad(seconds)} ${units.s}`;
  if (minutes > 0) return `${minutes} ${units.m} ${pad(seconds)} ${units.s}`;
  return `${seconds} ${units.s}`;
}
