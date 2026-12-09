import { Link } from 'react-router-dom';
import type { EpochView, TimerAnomaly, TimerView } from '../../../src/shared/api';
import { useTimers } from '../api';
import { Chip, Loadable, Ring, TableScroll, type Tone } from '../components';
import { formatDateTime, formatDuration } from '../format';
import { type Lang, type Translate, useI18n } from '../i18n';

const STATUS_TONE: Record<TimerView['status'], Tone> = { ok: 'ok', warning: 'warning', alert: 'alert' };

export function TimersPage() {
  const { t } = useI18n();
  const timers = useTimers();
  return (
    <section>
      <h1>{t('timers.title')}</h1>
      <p className="lead">{t('timers.lead')}</p>
      <Loadable query={timers} empty={(list) => list.length === 0 && t('timers.empty')}>
        {(list) =>
          // timers that need attention first
          [...list]
            .sort((a, b) => severity(b) - severity(a) || a.timerId.localeCompare(b.timerId))
            .map((timer) => <TimerPanel key={timer.timerId} timer={timer} />)
        }
      </Loadable>
    </section>
  );
}

const severity = (timer: TimerView) => (timer.status === 'alert' ? 2 : timer.status === 'warning' ? 1 : 0);

function TimerPanel({ timer }: { timer: TimerView }) {
  const { t, lang } = useI18n();
  return (
    <article className={`panel panel-${timer.status}`}>
      <h2>
        {timer.timerId} <Chip tone={STATUS_TONE[timer.status]}>{t(`timers.status.${timer.status}`)}</Chip>
      </h2>
      <p className="quiet">
        {t('timers.events')}: {timer.eventCount}, {t('timers.arrivals')}: {timer.arrivalCount}, {t('timers.lastSeq')}{' '}
        {timer.lastSeq ?? '–'}
      </p>

      {timer.anomalies.length > 0 && (
        <>
          <h3>{t('timers.anomalies')}</h3>
          <ul className="anomalies">
            {timer.anomalies.map((anomaly, index) => (
              <li key={index} className={`anomaly-${anomaly.severity}`}>
                {describeAnomaly(anomaly, t, lang)}
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>{t('timers.periods')}</h3>
      <TableScroll>
        <table>
          <thead>
            <tr>
              <th className="num">{t('timers.period')}</th>
              <th>{t('timers.started')}</th>
              <th>{t('timers.seqRange')}</th>
              <th className="num">{t('timers.arrivalsColumn')}</th>
              <th className="num">{t('timers.checks')}</th>
              <th>{t('timers.offset')}</th>
            </tr>
          </thead>
          <tbody>
            {timer.epochs
              .filter((epoch) => epoch.eventCount > 0)
              .map((epoch) => (
                <tr key={epoch.index}>
                  <td className="num">{epoch.index}</td>
                  <td>
                    {epoch.powerOnSeq === null
                      ? t('timers.start.initial')
                      : t('timers.start.powerOn', { seq: epoch.powerOnSeq })}
                  </td>
                  <td className="nowrap">
                    {epoch.firstSeq}–{epoch.lastSeq}
                  </td>
                  <td className="num">{epoch.arrivalCount}</td>
                  <td className="num">{epoch.checks.length}</td>
                  <td>
                    <EpochReading epoch={epoch} />
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </TableScroll>

      <h3>{t('timers.results')}</h3>
      {timer.results.length === 0 ? (
        <p className="quiet">{t('timers.noResults')}</p>
      ) : (
        <ul className="result-refs">
          {timer.results.map((ref) => (
            <li key={`${ref.raceId}#${ref.seq}#${ref.reason}`}>
              <Link to={`/races/${encodeURIComponent(ref.raceId)}`}>{ref.raceId}</Link> <Ring ring={ref.ring} />{' '}
              <Chip tone={ref.reason === 'disputed' ? 'alert' : ref.reason === 'unverified' ? 'warning' : 'info'}>
                {t(`timers.reason.${ref.reason}`)}
              </Chip>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function EpochReading({ epoch }: { epoch: EpochView }) {
  const { t } = useI18n();
  if (epoch.basis === 'initial') return <>{t('timers.offset.initial')}</>;
  if (epoch.basis === 'clock_check') {
    const check = epoch.checks[0]!;
    return (
      <>
        {t('timers.offset.checked')}: {formatDateTime(check.clock)} = {formatDateTime(check.trueTime)}
      </>
    );
  }
  return <Chip tone="warning">{t('timers.offset.none')}</Chip>;
}

function describeAnomaly(anomaly: TimerAnomaly, t: Translate, lang: Lang): string {
  switch (anomaly.type) {
    case 'initial_clock_mismatch':
      return t('anomaly.initial_clock_mismatch', {
        seq: anomaly.seq,
        // true time later than the clock shows → the clock is behind → arrivals look earlier than they were
        direction: t(anomaly.deviationMs > 0 ? 'anomaly.behind' : 'anomaly.ahead'),
        amount: formatDuration(anomaly.deviationMs, lang),
      });
    case 'inconsistent_checks':
      return t('anomaly.inconsistent_checks', {
        ref: anomaly.referenceSeq,
        seq: anomaly.seq,
        epoch: anomaly.epoch,
        amount: formatDuration(anomaly.deviationMs, lang),
      });
    case 'clock_went_backwards':
      return t('anomaly.clock_went_backwards', {
        seq: anomaly.seq,
        prev: anomaly.previousSeq,
        amount: formatDuration(anomaly.byMs, lang),
      });
    case 'unverified_epoch':
      return t('anomaly.unverified_epoch', { epoch: anomaly.epoch, count: anomaly.arrivals });
    case 'seq_conflict':
      return t('anomaly.seq_conflict', { seq: anomaly.seq });
  }
}
