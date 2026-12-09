import { useMemo, useState } from 'react';
import type { BirdSeason, LoftSeason } from '../../../src/shared/api';
import { useBirds, useLofts } from '../api';
import { Loadable, Ring, TableScroll } from '../components';
import { formatPercent, formatSpeed } from '../format';
import { useI18n } from '../i18n';

type SortKey = 'speed' | 'reliability' | 'lost';

/** A bird needs a few decided races before "fastest" or "most reliable" means anything. */
const MIN_DECIDED_RACES = 3;

const comparators: Record<SortKey, (a: BirdSeason, b: BirdSeason) => number> = {
  speed: (a, b) => (b.avgRelativeSpeed ?? -1) - (a.avgRelativeSpeed ?? -1),
  reliability: (a, b) => (b.reliability ?? -1) - (a.reliability ?? -1) || b.returned - a.returned,
  lost: (a, b) => b.lost - a.lost || (a.reliability ?? 2) - (b.reliability ?? 2),
};

export function SeasonPage() {
  const { t } = useI18n();
  const birds = useBirds();
  const lofts = useLofts();
  return (
    <section>
      <h1>{t('season.title')}</h1>
      <Loadable query={birds} empty={(list) => list.length === 0 && t('season.empty')}>
        {(list) => <Season birds={list} lofts={lofts.data ?? []} />}
      </Loadable>
    </section>
  );
}

function Season({ birds: allBirds, lofts }: { birds: BirdSeason[]; lofts: LoftSeason[] }) {
  const { t, lang } = useI18n();
  const [sortKey, setSortKey] = useState<SortKey>('speed');
  const birds = useMemo(() => [...allBirds].sort(comparators[sortKey]), [allBirds, sortKey]);

  const decided = allBirds.filter((b) => b.returned + b.lost >= MIN_DECIDED_RACES);
  const fastest = [...decided].filter((b) => b.avgRelativeSpeed !== null).sort(comparators.speed)[0];
  const mostReliable = [...decided].sort(comparators.reliability)[0];
  const mostLost = [...decided].filter((b) => b.lost > 0).sort(comparators.lost)[0];

  return (
    <>
      {decided.length > 0 && (
        <dl className="answers">
          {fastest && (
            <div>
              <dt>{t('season.fastest')}</dt>
              <dd>
                {t('season.fastestText', {
                  ring: fastest.ring,
                  share: formatPercent(fastest.avgRelativeSpeed!, lang),
                  races: fastest.returned,
                })}
              </dd>
            </div>
          )}
          {mostReliable && (
            <div>
              <dt>{t('season.reliable')}</dt>
              <dd>
                {t('season.reliableText', {
                  ring: mostReliable.ring,
                  returned: mostReliable.returned,
                  total: mostReliable.returned + mostReliable.lost,
                })}
              </dd>
            </div>
          )}
          {mostLost && (
            <div>
              <dt>{t('season.lost')}</dt>
              <dd>
                {t('season.lostText', {
                  ring: mostLost.ring,
                  lost: mostLost.lost,
                  total: mostLost.returned + mostLost.lost,
                })}
              </dd>
            </div>
          )}
        </dl>
      )}
      <p className="hint">
        {t('season.minRaces')} {t('season.relativeHint')} {t('season.speedUnits')}
      </p>

      <div className="heading-row">
        <h2>{t('season.birds')}</h2>
        <div className="sort" role="group" aria-label={t('season.sortBy')}>
          <span>{t('season.sortBy')}</span>
          {(['speed', 'reliability', 'lost'] as const).map((key) => (
            <button key={key} type="button" aria-pressed={sortKey === key} onClick={() => setSortKey(key)}>
              {t(`season.sort.${key}`)}
            </button>
          ))}
        </div>
      </div>
      <TableScroll>
        <table>
          <thead>
            <tr>
              <th>{t('col.ring')}</th>
              <th>{t('col.loft')}</th>
              <th className="num">{t('season.relative')}</th>
              <th className="num">{t('season.entered')}</th>
              <th className="num">{t('season.returned')}</th>
              <th className="num">{t('season.lostCol')}</th>
              <th className="num">{t('season.reliability')}</th>
              <th className="num">{t('season.wins')}</th>
              <th className="num">{t('season.bestShort')}</th>
              <th className="num">{t('season.avgShort')}</th>
            </tr>
          </thead>
          <tbody>
            {birds.map((bird) => (
              <tr key={bird.birdId}>
                <td>
                  <Ring ring={bird.ring} loftId={bird.loftId} />
                  {bird.rings.length > 1 && (
                    <div className="quiet small">
                      {t('season.otherRings')} {bird.rings.filter((r) => r !== bird.ring).join(', ')}
                    </div>
                  )}
                  {bird.unverified > 0 && (
                    <div className="quiet small">
                      {t('season.unverifiedCol')}: {bird.unverified}
                    </div>
                  )}
                  {bird.flaggedResults > 0 && (
                    <div className="text-alert small">{t('season.flagged', { count: bird.flaggedResults })}</div>
                  )}
                  {bird.possibleNewRings.map((hint) => (
                    <div key={hint.ring} className="ring-hint small">
                      {t('season.possibleRing', hint)}
                    </div>
                  ))}
                </td>
                <td className="nowrap">{bird.loftId}</td>
                <td className="num strong">
                  {bird.avgRelativeSpeed === null ? '–' : formatPercent(bird.avgRelativeSpeed, lang)}
                </td>
                <td className="num">{bird.entered}</td>
                <td className="num">{bird.returned}</td>
                <td className="num">{bird.lost || '–'}</td>
                <td className="num">{bird.reliability === null ? '–' : formatPercent(bird.reliability, lang)}</td>
                <td className="num">{bird.wins || '–'}</td>
                <td className="num">
                  {bird.bestSpeedMPerMin === null ? '–' : formatSpeed(bird.bestSpeedMPerMin, lang)}
                </td>
                <td className="num">{bird.avgSpeedMPerMin === null ? '–' : formatSpeed(bird.avgSpeedMPerMin, lang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>

      <h2>{t('season.lofts')}</h2>
      <TableScroll>
        <table>
          <thead>
            <tr>
              <th>{t('col.loft')}</th>
              <th className="num">{t('season.birdsCount')}</th>
              <th className="num">{t('season.returned')}</th>
              <th className="num">{t('season.lostCol')}</th>
              <th className="num">{t('season.reliability')}</th>
              <th className="num">{t('season.wins')}</th>
              <th className="num">{t('season.bestShort')}</th>
              <th className="num">{t('season.relative')}</th>
              <th>{t('season.timers')}</th>
            </tr>
          </thead>
          <tbody>
            {lofts.map((loft) => (
              <tr key={loft.loftId}>
                <td className="nowrap">{loft.loftId}</td>
                <td className="num">{loft.birds}</td>
                <td className="num">{loft.returned}</td>
                <td className="num">{loft.lost || '–'}</td>
                <td className="num">{loft.reliability === null ? '–' : formatPercent(loft.reliability, lang)}</td>
                <td className="num">{loft.wins || '–'}</td>
                <td className="num">
                  {loft.bestSpeedMPerMin === null ? '–' : formatSpeed(loft.bestSpeedMPerMin, lang)}
                </td>
                <td className="num">
                  {loft.avgRelativeSpeed === null ? '–' : formatPercent(loft.avgRelativeSpeed, lang)}
                </td>
                <td>{loft.timers.join(', ') || '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </>
  );
}
