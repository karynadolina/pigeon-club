import { NavLink, Route, Routes } from 'react-router-dom';
import { useOverview } from './api';
import { useI18n } from './i18n';
import { RacePage } from './pages/RacePage';
import { RacesPage } from './pages/RacesPage';
import { SeasonPage } from './pages/SeasonPage';
import { TimersPage } from './pages/TimersPage';

export function App() {
  const { t, lang, setLang } = useI18n();
  return (
    <>
      <header className="top">
        <div className="top-inner">
          <NavLink to="/" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            {t('app.title')}
          </NavLink>
          <nav className="nav" aria-label={t('app.title')}>
            <NavLink to="/" end>
              {t('nav.races')}
            </NavLink>
            <NavLink to="/timers">{t('nav.timers')}</NavLink>
            <NavLink to="/season">{t('nav.season')}</NavLink>
          </nav>
          <div className="lang" role="group" aria-label={t('nav.language')}>
            <button type="button" aria-pressed={lang === 'uk'} onClick={() => setLang('uk')}>
              Українська
            </button>
            <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>
              English
            </button>
          </div>
        </div>
      </header>
      <main className="page">
        <Overview />
        <Routes>
          <Route path="/" element={<RacesPage />} />
          <Route path="/races/:raceId" element={<RacePage />} />
          <Route path="/timers" element={<TimersPage />} />
          <Route path="/season" element={<SeasonPage />} />
          <Route path="*" element={<RacesPage />} />
        </Routes>
        <p className="footnote">{t('state.utc')}</p>
      </main>
    </>
  );
}

/** One line that tells whether data is flowing and whether anything needs attention. */
function Overview() {
  const { t } = useI18n();
  const { data } = useOverview();
  if (!data) return null;
  return (
    <p className="overview">
      <span>
        {t('overview.races')}: <b>{data.races}</b>
      </span>
      <span>
        {t('overview.birds')}: <b>{data.birds}</b>
      </span>
      <span>
        {t('overview.timers')}: <b>{data.timers}</b>, {t('overview.alerts')}:{' '}
        <NavLink to="/timers" className={data.timersWithAlerts > 0 ? 'text-alert' : undefined}>
          <b>{data.timersWithAlerts}</b>
        </NavLink>
      </span>
      <span>
        {t('overview.accepted')}: <b>{data.ingest.accepted}</b>, {t('overview.duplicates')}:{' '}
        <b>{data.ingest.duplicate}</b>, {t('overview.conflicts')}: <b>{data.ingest.conflict}</b>
      </span>
    </p>
  );
}
