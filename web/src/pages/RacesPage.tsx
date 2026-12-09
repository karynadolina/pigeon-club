import { Link } from 'react-router-dom';
import { useRaces } from '../api';
import { Chip, Loadable, Ring, TableScroll } from '../components';
import { formatDateTime, formatSpeed } from '../format';
import { useI18n } from '../i18n';

export function RacesPage() {
  const { t, lang } = useI18n();
  const races = useRaces();
  return (
    <section>
      <h1>{t('races.title')}</h1>
      <Loadable query={races} empty={(list) => list.length === 0 && t('races.empty')}>
        {(list) => (
          <TableScroll>
            <table>
              <thead>
                <tr>
                  <th>{t('races.race')}</th>
                  <th>{t('races.release')}</th>
                  <th className="num">{t('races.entered')}</th>
                  <th className="num">{t('races.ranked')}</th>
                  <th className="num">{t('races.unverified')}</th>
                  <th className="num">{t('races.notArrived')}</th>
                  <th>{t('races.winner')}</th>
                  <th className="num">{t('races.flags')}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((race) => (
                  <tr key={race.raceId}>
                    <td>
                      <Link to={`/races/${encodeURIComponent(race.raceId)}`}>{race.raceId}</Link>
                      {!race.settled && <Chip tone="info">{t('races.inProgress')}</Chip>}
                    </td>
                    <td className="nowrap">{formatDateTime(race.releaseAt)}</td>
                    <td className="num">{race.counts.entered}</td>
                    <td className="num">{race.counts.ranked}</td>
                    <td className="num">{race.counts.unverified || '–'}</td>
                    <td className="num">{race.counts.notArrived || '–'}</td>
                    <td>
                      {race.winner ? (
                        <>
                          <Ring ring={race.winner.ring} />{' '}
                          <span className="quiet">{formatSpeed(race.winner.speedMPerMin, lang)}</span>
                        </>
                      ) : (
                        <span className="quiet">{t('races.noWinner')}</span>
                      )}
                    </td>
                    <td className="num">
                      {race.counts.flagged > 0 ? <Chip tone="alert">{race.counts.flagged}</Chip> : '–'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </Loadable>
    </section>
  );
}
