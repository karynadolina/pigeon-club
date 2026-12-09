import { type ReactNode, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { EntryView, RaceView, RecordedArrival, ResolvedTime } from '../../../src/shared/api';
import { useRace } from '../api';
import { Chip, Loadable, Ring, TableScroll } from '../components';
import { formatDateTime, formatDuration, formatSpeed, formatTime } from '../format';
import { type Translate, useI18n } from '../i18n';

export function RacePage() {
  const { raceId = '' } = useParams();
  const { t } = useI18n();
  const race = useRace(raceId);
  return (
    <section>
      <p className="crumb">
        <Link to="/">{t('race.back')}</Link>
      </p>
      <Loadable query={race} notFound={t('race.notFound')}>
        {(data) => <RaceReport race={data} />}
      </Loadable>
    </section>
  );
}

function RaceReport({ race }: { race: RaceView }) {
  const { t, lang } = useI18n();
  const ranked = race.entries.filter((e) => e.status === 'ranked');
  const others = race.entries.filter((e) => e.status !== 'ranked');
  return (
    <>
      <h1>{race.raceId}</h1>
      <p className="lead">
        {t('race.released')}: {formatDateTime(race.releaseAt)}
        {!race.settled && <Chip tone="info">{t('races.inProgress')}</Chip>}
      </p>

      <h2>{t('race.results')}</h2>
      {ranked.length === 0 ? (
        <p className="state">{t('race.noResults')}</p>
      ) : (
        <TableScroll>
          <table>
            <thead>
              <tr>
                <th className="num">{t('col.place')}</th>
                <th>{t('col.ring')}</th>
                <th>{t('col.loft')}</th>
                <th className="num">{t('col.speed')}</th>
                <th className="num">{t('col.flight')}</th>
                <th className="num">{t('col.arrival')}</th>
                <th>{t('col.notes')}</th>
                <th aria-label={t('race.showWhy')} />
              </tr>
            </thead>
            <tbody>
              {ranked.map((entry) => (
                <ExplainableRow key={entry.ring} columns={7} explanation={explain(entry, t)}>
                  <td className="num place">{entry.rank}</td>
                  <td>
                    <Ring ring={entry.ring} loftId={entry.loftId} />
                  </td>
                  <td className="nowrap">{entry.loftId}</td>
                  <td className="num strong">{formatSpeed(entry.speedMPerMin!, lang)}</td>
                  <td className="num">{formatDuration(entry.flightMs!, lang)}</td>
                  <td className="num">{entry.arrival ? formatTime(exactAt(entry.arrival.time)) : ''}</td>
                  <td>
                    <EntryChips entry={entry} />
                  </td>
                </ExplainableRow>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}

      {others.length > 0 && (
        <>
          <h2>{t('race.without')}</h2>
          <TableScroll>
            <table>
              <thead>
                <tr>
                  <th>{t('col.ring')}</th>
                  <th>{t('col.loft')}</th>
                  <th>{t('col.status')}</th>
                  <th>{t('col.reason')}</th>
                </tr>
              </thead>
              <tbody>
                {others.map((entry) => (
                  <tr key={entry.ring}>
                    <td>
                      <Ring ring={entry.ring} loftId={entry.loftId} />
                    </td>
                    <td className="nowrap">{entry.loftId}</td>
                    <td>
                      <StatusChip entry={entry} settled={race.settled} />
                    </td>
                    <td className="prose">
                      {explain(entry, t).map((line, index) => (
                        // by position: the list is rebuilt as a whole, and two lines can read the same
                        <span key={index}>{line} </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        </>
      )}

      {race.unknownArrivals.length > 0 && (
        <>
          <h2>{t('race.unknown')}</h2>
          <p className="hint">{t('race.unknownHint')}</p>
          <TableScroll>
            <table>
              <thead>
                <tr>
                  <th>{t('col.ring')}</th>
                  <th>{t('col.timer')}</th>
                  <th className="num">{t('col.time')}</th>
                  <th>{t('col.reason')}</th>
                </tr>
              </thead>
              <tbody>
                {race.unknownArrivals.map((arrival) => (
                  <tr key={`${arrival.timerId}#${arrival.seq}`}>
                    <td>
                      <Ring ring={arrival.ring} />
                    </td>
                    <td>
                      {arrival.timerId} <span className="quiet">{t('common.eventNo', { seq: arrival.seq })}</span>
                    </td>
                    <td className="num">
                      {arrival.time.kind === 'exact' ? formatDateTime(arrival.time.at) : t('why.timeUnknown')}
                    </td>
                    <td>{t(`why.unknown.${arrival.reason}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        </>
      )}

      {race.duplicateEntryRings.length > 0 && (
        <p className="hint">
          {t('race.duplicates')}: {race.duplicateEntryRings.join(', ')}
        </p>
      )}
    </>
  );
}

/** A table row that opens a second row with the explanation of how the result came about. */
function ExplainableRow({
  columns,
  explanation,
  children,
}: {
  columns: number;
  explanation: string[];
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr className="clickable" onClick={() => setOpen(!open)}>
        {children}
        <td className="toggle">
          <button
            type="button"
            aria-expanded={open}
            aria-label={t('race.showWhy')}
            onClick={(event) => {
              event.stopPropagation();
              setOpen(!open);
            }}
          >
            {open ? '−' : '+'}
          </button>
        </td>
      </tr>
      {open && (
        <tr className="explanation">
          <td colSpan={columns + 1}>
            {explanation.map((line, index) => (
              <p key={index}>{line}</p>
            ))}
          </td>
        </tr>
      )}
    </>
  );
}

function EntryChips({ entry }: { entry: EntryView }) {
  const { t } = useI18n();
  return (
    <>
      {entry.flags.map((flag) => (
        <Chip key={flag} tone="alert">
          {t(`flag.${flag}`)}
        </Chip>
      ))}
      {entry.notes.map((note) => (
        <Chip key={note} tone="info">
          {t(`note.${note}`)}
        </Chip>
      ))}
    </>
  );
}

function StatusChip({ entry, settled }: { entry: EntryView; settled: boolean }) {
  const { t } = useI18n();
  if (entry.status === 'unverified') return <Chip tone="warning">{t('status.unverified')}</Chip>;
  if (entry.status === 'no_distance') return <Chip tone="warning">{t('status.no_distance')}</Chip>;
  return <Chip tone="muted">{t(settled ? 'status.not_arrived' : 'status.pending')}</Chip>;
}

/** The reasoning behind one entry's result, in sentences a club member can check against the timer log. */
function explain(entry: EntryView, t: Translate): string[] {
  const lines: string[] = [];
  const arrival = entry.arrival;

  if (entry.status === 'unverified') {
    for (const unverified of entry.unverifiedArrivals) {
      lines.push(
        t('why.unverified', { seq: unverified.seq, timer: unverified.timerId, epoch: unverified.time.epoch }),
        ...bounds(unverified, t),
      );
    }
  } else if (arrival) {
    const at = exactAt(arrival.time);
    lines.push(t('why.counted', { seq: arrival.seq, timer: arrival.timerId, time: formatDateTime(at) }));
    lines.push(
      entry.notes.includes('clock_corrected')
        ? t('why.clockCorrected', {
            clock: formatDateTime(arrival.clock),
            epoch: arrival.time.epoch,
            time: formatDateTime(at),
          })
        : t('why.clockExact'),
    );
    if (entry.notes.includes('ring_replaced'))
      lines.push(t('why.ringReplaced', { actual: arrival.ring, entered: entry.ring }));
  } else if (entry.status === 'not_arrived') {
    lines.push(t('why.notArrived'));
  }

  if (entry.status === 'no_distance') lines.push(t('why.noDistance', { loft: entry.loftId }));
  if (entry.ignored.beforeRelease + entry.ignored.repeats > 0) {
    lines.push(t('why.ignored', { before: entry.ignored.beforeRelease, repeats: entry.ignored.repeats }));
  }
  if (entry.ignored.otherLoft > 0) lines.push(t('why.otherLoft', { count: entry.ignored.otherLoft }));
  if (entry.flags.includes('timer_disputed')) lines.push(t('why.disputed'));
  if (entry.flags.includes('suspicious_speed')) lines.push(t('why.suspicious'));
  return lines;
}

function bounds(arrival: RecordedArrival, t: Translate): string[] {
  if (arrival.time.kind !== 'unverified') return [];
  const { notBefore, notAfter } = arrival.time;
  if (notBefore !== null && notAfter !== null) {
    return [t('why.bounds', { from: formatDateTime(notBefore), to: formatDateTime(notAfter) })];
  }
  if (notBefore !== null) return [t('why.boundFrom', { from: formatDateTime(notBefore) })];
  if (notAfter !== null) return [t('why.boundTo', { to: formatDateTime(notAfter) })];
  return [];
}

function exactAt(time: ResolvedTime): number {
  return time.kind === 'exact' ? time.at : Number.NaN;
}
