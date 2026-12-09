import type { ReactNode } from 'react';
import { ApiError } from './api';
import { useI18n } from './i18n';

const BAND_COLOURS = ['#1f7a6c', '#6b4fa0', '#2f6fb0', '#b0672f', '#8a2f5c', '#5c7a1f'];

/** The same loft always gets the same band colour, so a loft can be followed down a table by eye. */
function bandColour(loftId: string): string {
  let hash = 0;
  for (const char of loftId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return BAND_COLOURS[hash % BAND_COLOURS.length]!;
}

/** A ring number drawn like the leg band it is, coloured by loft. */
export function Ring({ ring, loftId }: { ring: string; loftId?: string }) {
  return (
    <span
      className="ring"
      style={
        loftId ? { borderColor: bandColour(loftId), boxShadow: `inset 0.5em 0 0 ${bandColour(loftId)}` } : undefined
      }
    >
      {ring}
    </span>
  );
}

export type Tone = 'ok' | 'info' | 'warning' | 'alert' | 'muted';

export function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`chip chip-${tone}`}>{children}</span>;
}

/** Loading, error and empty states in one place, so pages only describe their content. */
export function Loadable<T>({
  query,
  empty,
  notFound,
  children,
}: {
  query: { data: T | undefined; isPending: boolean; error: unknown };
  empty?: (data: T) => string | false;
  notFound?: string;
  children: (data: T) => ReactNode;
}) {
  const { t } = useI18n();
  if (query.data !== undefined) {
    const emptyText = empty?.(query.data);
    return emptyText ? <p className="state">{emptyText}</p> : <>{children(query.data)}</>;
  }
  if (query.isPending) return <p className="state">{t('state.loading')}</p>;
  if (notFound && query.error instanceof ApiError && query.error.status === 404) {
    return <p className="state">{notFound}</p>;
  }
  return (
    <p className="state state-error" role="alert">
      {t('state.error')}
    </p>
  );
}

/** Wide tables scroll sideways on a phone instead of breaking the page. */
export function TableScroll({ children }: { children: ReactNode }) {
  return <div className="table-scroll">{children}</div>;
}
