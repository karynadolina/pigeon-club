import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type Lang = 'uk' | 'en';

/**
 * Interface texts. Ukrainian is the source; English must have the same keys (checked by the type).
 * Counts are written as "label: number" on purpose, so no plural forms are needed.
 */
const uk = {
  'app.title': 'Клуб поштових голубів',
  'nav.races': 'Перегони',
  'nav.timers': 'Годинники',
  'nav.season': 'Сезон',
  'nav.language': 'Мова',
  'state.loading': 'Завантаження…',
  'state.error': 'Не вдалося отримати дані від застосунку. Сторінка спробує ще раз сама.',
  'state.utc': 'Увесь час показано в UTC, як у подіях таймерів.',
  'common.eventNo': '№{seq}',

  'overview.races': 'Перегонів',
  'overview.birds': 'Птахів',
  'overview.timers': 'Таймерів',
  'overview.alerts': 'з них під підозрою',
  'overview.accepted': 'Подій прийнято',
  'overview.duplicates': 'повторів відкинуто',
  'overview.conflicts': 'суперечливих',

  'races.title': 'Перегони',
  'races.empty': 'Ще немає жодних перегонів. Симулятор надішле перші події за кілька секунд після запуску.',
  'races.race': 'Перегони',
  'races.release': 'Випуск',
  'races.entered': 'Записано',
  'races.ranked': 'З результатом',
  'races.unverified': 'Час не підтверджено',
  'races.notArrived': 'Не долетіли',
  'races.winner': 'Переможець',
  'races.flags': 'Зауваження',
  'races.inProgress': 'ще тривають',
  'races.noWinner': 'ще ніхто не долетів',

  'race.back': 'Усі перегони',
  'race.notFound': 'Перегонів із таким номером немає.',
  'race.released': 'Випуск',
  'race.results': 'Результати',
  'race.noResults': 'Ще жоден записаний птах не має результату.',
  'race.without': 'Без результату',
  'race.unknown': 'Заходи птахів, яких немає у списку перегонів',
  'race.unknownHint':
    'Таймер фіксує кожен захід. Тут можуть бути птахи, які не брали участі, або птах із новим кільцем, про заміну якого власник ще не повідомив.',
  'race.duplicates': 'Кільця, записані двічі (враховано перший запис)',
  'race.showWhy': 'Показати пояснення',

  'col.place': 'Місце',
  'col.ring': 'Кільце',
  'col.loft': 'Голубʼятня',
  'col.speed': 'Швидкість, м/хв',
  'col.flight': 'Час польоту',
  'col.arrival': 'Захід',
  'col.distance': 'Відстань, м',
  'col.notes': 'Примітки',
  'col.status': 'Стан',
  'col.timer': 'Таймер',
  'col.time': 'Час',
  'col.reason': 'Чому не в списку',

  'status.unverified': 'час не підтверджено',
  'status.not_arrived': 'не долетів',
  'status.pending': 'ще в дорозі',
  'status.no_distance': 'немає відстані',
  'status.ranked': 'є результат',

  'note.clock_corrected': 'годинник скориговано',
  'note.ring_replaced': 'кільце замінено',
  'flag.timer_disputed': 'спірний годинник',
  'flag.suspicious_speed': 'неймовірна швидкість',

  'why.counted': 'Зараховано захід №{seq} на таймері {timer}: {time}.',
  'why.clockExact': 'Годинник таймера не втрачав живлення до цього заходу, його показ узято як є.',
  'why.clockCorrected':
    'Після вимкнення світла годинник показував {clock}. Суддя звірив годинник у цьому ж періоді (№{epoch}), тому відомо, що насправді це було {time}.',
  'why.ringReplaced': 'Птах зайшов із кільцем {actual}; на перегони його записано з кільцем {entered}.',
  'why.ignored': 'Не враховано заходів до випуску: {before}; повторних заходів: {repeats}.',
  'why.otherLoft':
    'Не враховано заходів у чужу голубʼятню: {count}. Птах летить додому, тож рахується лише захід у свою.',
  'why.disputed':
    'До годинника цього таймера є зауваження в тому самому періоді. Результат пораховано за правилами протоколу, але клубу варто його перевірити на сторінці «Годинники».',
  'why.suspicious': 'Така швидкість для голуба малоймовірна. Результат залишено, але його варто перевірити.',
  'why.unverified':
    'Захід №{seq} на таймері {timer} записано після вимкнення світла, а годинник у цьому періоді (№{epoch}) ніхто не звірив. Це може бути перший захід після випуску, тому результату немає, доки суддя не звірить годинник.',
  'why.bounds': 'Відомо лише, що це сталося між {from} і {to}.',
  'why.boundFrom': 'Відомо лише, що це сталося не раніше ніж {from}.',
  'why.boundTo': 'Відомо лише, що це сталося не пізніше ніж {to}.',
  'why.notArrived': 'Після випуску таймери не зафіксували жодного заходу цього птаха.',
  'why.noDistance': 'У перегонах не вказано відстань для голубʼятні {loft}, тому швидкість порахувати неможливо.',
  'why.unknown.not_entered': 'кільця немає у списку',
  'why.unknown.ambiguous_ring': 'кільце повʼязане з кількома записаними птахами',
  'why.timeUnknown': 'час не підтверджено',

  'timers.title': 'Годинники таймерів',
  'timers.lead':
    'Час на фініші бере таймер голубʼятні. Тут видно, яким показам можна вірити: де світло вимикалось, де суддя звіряв годинник і де покази між собою не сходяться.',
  'timers.empty': 'Таймери ще нічого не надсилали.',
  'timers.status.ok': 'зауважень немає',
  'timers.status.warning': 'є неперевірені періоди',
  'timers.status.alert': 'є підозрілі покази',
  'timers.events': 'Подій',
  'timers.arrivals': 'заходів',
  'timers.arrivalsColumn': 'Заходів',
  'timers.lastSeq': 'останній №',
  'timers.anomalies': 'Зауваження',
  'timers.periods': 'Періоди роботи годинника',
  'timers.results': 'Результати, що залежать від цього годинника',
  'timers.noResults': 'Жоден результат не залежить від поправок цього годинника.',
  'timers.period': 'Період',
  'timers.started': 'Початок',
  'timers.checks': 'Звірок',
  'timers.offset': 'Як читаємо покази',
  'timers.seqRange': 'Події №',
  'timers.start.initial': 'від початку, світло не вимикалось',
  'timers.start.powerOn': 'увімкнення після втрати живлення, подія №{seq}',
  'timers.offset.initial': 'годинник точний, беремо як є',
  'timers.offset.checked': 'за звіркою судді',
  'timers.offset.none': 'не звірено, час невідомий',
  'timers.reason.disputed': 'спірний результат',
  'timers.reason.unverified': 'чекає звірки',
  'timers.reason.corrected': 'час скориговано за звіркою',

  'anomaly.initial_clock_mismatch':
    'Звірка №{seq} показала, що годинник {direction} на {amount}, хоча таймер не повідомляв про вимкнення світла. Хтось переводив годинник.',
  'anomaly.inconsistent_checks':
    'Звірки №{ref} і №{seq} в одному періоді (№{epoch}) розходяться на {amount}. Годинник іде рівно, тож між звірками його переводили.',
  'anomaly.clock_went_backwards':
    'Подія №{seq} має показ годинника на {amount} раніший, ніж попередня №{prev}, а вимкнення світла між ними не було (або повідомлення про нього ще не дійшло).',
  'anomaly.unverified_epoch':
    'Період №{epoch} після вимкнення світла ніхто не звірив. Заходів без підтвердженого часу: {count}.',
  'anomaly.seq_conflict':
    'Таймер надіслав подію №{seq} двічі з різним вмістом. Діє перша версія, друга збережена як доказ.',
  'anomaly.behind': 'відставав',
  'anomaly.ahead': 'поспішав',

  'season.title': 'Сезон',
  'season.empty': 'Статистика зʼявиться після перших перегонів.',
  'season.fastest': 'Найшвидший',
  'season.fastestText': '{ring}: у середньому {share} швидкості переможця (перегонів із результатом: {races}).',
  'season.reliable': 'Найнадійніший',
  'season.reliableText': '{ring}: повернувся з {returned} перегонів із {total}.',
  'season.lost': 'Найчастіше губиться',
  'season.lostText': '{ring}: не повернувся з {lost} перегонів із {total}.',
  'season.minRaces': 'Порівнюються птахи щонайменше з трьома завершеними перегонами.',
  'season.birds': 'Птахи',
  'season.lofts': 'Голубʼятні',
  'season.sortBy': 'Сортувати за',
  'season.sort.speed': 'швидкістю',
  'season.sort.reliability': 'надійністю',
  'season.sort.lost': 'втратами',
  'season.entered': 'Перегонів',
  'season.returned': 'Повернувся',
  'season.lostCol': 'Не повернувся',
  'season.reliability': 'Надійність',
  'season.wins': 'Перемог',
  'season.relative': 'Від швидкості переможця',
  'season.relativeHint':
    'Перегони мають різну відстань і погоду, тому чесніше порівнювати не метри за хвилину, а частку від швидкості переможця тих самих перегонів.',
  'season.unverifiedCol': 'Не підтверджено',
  'season.birdsCount': 'Птахів',
  'season.timers': 'Таймери',
  'season.otherRings': 'також',
  'season.flagged': 'результатів із зауваженнями: {count}',
  'season.possibleRing':
    'Можливо, це він із новим кільцем {ring}: таке кільце заходило в цю голубʼятню в {races} перегонах, з яких птах «не повернувся». Про заміну кільця ніхто не повідомив.',
  'season.bestShort': 'Найкраща',
  'season.avgShort': 'Середня',
  'season.speedUnits': 'Швидкість у метрах за хвилину.',
} as const;

type Key = keyof typeof uk;

const en: Record<Key, string> = {
  'app.title': 'Homing pigeon club',
  'nav.races': 'Races',
  'nav.timers': 'Clocks',
  'nav.season': 'Season',
  'nav.language': 'Language',
  'state.loading': 'Loading…',
  'state.error': 'Could not get data from the app. The page will try again on its own.',
  'state.utc': 'All times are shown in UTC, as in the timer events.',
  'common.eventNo': 'no. {seq}',

  'overview.races': 'Races',
  'overview.birds': 'Birds',
  'overview.timers': 'Timers',
  'overview.alerts': 'under suspicion',
  'overview.accepted': 'Events accepted',
  'overview.duplicates': 'repeats dropped',
  'overview.conflicts': 'contradictory',

  'races.title': 'Races',
  'races.empty': 'No races yet. The simulator sends the first events a few seconds after start.',
  'races.race': 'Race',
  'races.release': 'Release',
  'races.entered': 'Entered',
  'races.ranked': 'With a result',
  'races.unverified': 'Time not confirmed',
  'races.notArrived': 'Not home',
  'races.winner': 'Winner',
  'races.flags': 'Remarks',
  'races.inProgress': 'still going on',
  'races.noWinner': 'nobody is home yet',

  'race.back': 'All races',
  'race.notFound': 'There is no race with this id.',
  'race.released': 'Release',
  'race.results': 'Results',
  'race.noResults': 'No entered bird has a result yet.',
  'race.without': 'Without a result',
  'race.unknown': 'Entries of birds that are not on the race list',
  'race.unknownHint':
    'The timer records every entry. These can be birds that did not race, or a bird with a new ring whose replacement the owner has not reported yet.',
  'race.duplicates': 'Rings entered twice (the first listing is used)',
  'race.showWhy': 'Show the explanation',

  'col.place': 'Place',
  'col.ring': 'Ring',
  'col.loft': 'Loft',
  'col.speed': 'Speed, m/min',
  'col.flight': 'Flight time',
  'col.arrival': 'Entry',
  'col.distance': 'Distance, m',
  'col.notes': 'Notes',
  'col.status': 'Status',
  'col.timer': 'Timer',
  'col.time': 'Time',
  'col.reason': 'Why not on the list',

  'status.unverified': 'time not confirmed',
  'status.not_arrived': 'not home',
  'status.pending': 'still on the way',
  'status.no_distance': 'no distance',
  'status.ranked': 'has a result',

  'note.clock_corrected': 'clock corrected',
  'note.ring_replaced': 'ring replaced',
  'flag.timer_disputed': 'disputed clock',
  'flag.suspicious_speed': 'implausible speed',

  'why.counted': 'Entry no. {seq} on timer {timer} counts: {time}.',
  'why.clockExact': 'The timer had not lost power before this entry, so its clock reading is taken as it is.',
  'why.clockCorrected':
    'After a power loss the clock showed {clock}. A judge checked the clock within the same period (no. {epoch}), so the real time is known: {time}.',
  'why.ringReplaced': 'The bird came in with ring {actual}; it was entered in the race with ring {entered}.',
  'why.ignored': 'Entries before the release that were ignored: {before}; repeated entries: {repeats}.',
  'why.otherLoft':
    'Entries into another loft that were ignored: {count}. A bird flies home, so only an entry into its own loft counts.',
  'why.disputed':
    'There are remarks on this timer’s clock in the same period. The result follows the protocol rules, but the club should look at it on the Clocks page.',
  'why.suspicious': 'This speed is unlikely for a pigeon. The result stays, but it is worth checking.',
  'why.unverified':
    'Entry no. {seq} on timer {timer} was recorded after a power loss, and nobody checked the clock in that period (no. {epoch}). It may be the first entry after the release, so there is no result until a judge checks the clock.',
  'why.bounds': 'All that is known: it happened between {from} and {to}.',
  'why.boundFrom': 'All that is known: it happened no earlier than {from}.',
  'why.boundTo': 'All that is known: it happened no later than {to}.',
  'why.notArrived': 'No timer has recorded an entry of this bird after the release.',
  'why.noDistance': 'The race has no distance for loft {loft}, so the speed cannot be computed.',
  'why.unknown.not_entered': 'the ring is not on the list',
  'why.unknown.ambiguous_ring': 'the ring is linked to several entered birds',
  'why.timeUnknown': 'time not confirmed',

  'timers.title': 'Timer clocks',
  'timers.lead':
    'Finish times come from the loft timers. This page shows which readings can be trusted: where the power went off, where a judge checked the clock, and where readings contradict each other.',
  'timers.empty': 'No timer has sent anything yet.',
  'timers.status.ok': 'no remarks',
  'timers.status.warning': 'has unchecked periods',
  'timers.status.alert': 'has suspicious readings',
  'timers.events': 'Events',
  'timers.arrivals': 'entries',
  'timers.arrivalsColumn': 'Entries',
  'timers.lastSeq': 'last no.',
  'timers.anomalies': 'Remarks',
  'timers.periods': 'Clock periods',
  'timers.results': 'Results that depend on this clock',
  'timers.noResults': 'No result depends on corrections of this clock.',
  'timers.period': 'Period',
  'timers.started': 'Start',
  'timers.checks': 'Checks',
  'timers.offset': 'How readings are read',
  'timers.seqRange': 'Events no.',
  'timers.start.initial': 'from the beginning, power never lost',
  'timers.start.powerOn': 'power back after a loss, event no. {seq}',
  'timers.offset.initial': 'clock is right, taken as it is',
  'timers.offset.checked': 'by a judge’s check',
  'timers.offset.none': 'not checked, time unknown',
  'timers.reason.disputed': 'disputed result',
  'timers.reason.unverified': 'waits for a check',
  'timers.reason.corrected': 'time corrected by a check',

  'anomaly.initial_clock_mismatch':
    'Check no. {seq} showed the clock was {direction} by {amount}, although the timer reported no power loss. Somebody moved the clock.',
  'anomaly.inconsistent_checks':
    'Checks no. {ref} and no. {seq} in one period (no. {epoch}) differ by {amount}. The clock runs evenly, so it was moved between the checks.',
  'anomaly.clock_went_backwards':
    'Event no. {seq} shows a clock time {amount} earlier than the previous one, no. {prev}, with no power loss between them (or the power-on message has not arrived yet).',
  'anomaly.unverified_epoch':
    'Nobody checked period no. {epoch} after the power loss. Entries without a confirmed time: {count}.',
  'anomaly.seq_conflict':
    'The timer sent event no. {seq} twice with different content. The first version stands, the second is kept as evidence.',
  'anomaly.behind': 'behind',
  'anomaly.ahead': 'ahead',

  'season.title': 'Season',
  'season.empty': 'Statistics appear after the first races.',
  'season.fastest': 'Fastest',
  'season.fastestText': '{ring}: on average {share} of the winner’s speed (races with a result: {races}).',
  'season.reliable': 'Most reliable',
  'season.reliableText': '{ring}: came home from {returned} of {total} races.',
  'season.lost': 'Gets lost most often',
  'season.lostText': '{ring}: did not come home from {lost} of {total} races.',
  'season.minRaces': 'Only birds with at least three decided races are compared.',
  'season.birds': 'Birds',
  'season.lofts': 'Lofts',
  'season.sortBy': 'Sort by',
  'season.sort.speed': 'speed',
  'season.sort.reliability': 'reliability',
  'season.sort.lost': 'losses',
  'season.entered': 'Races',
  'season.returned': 'Came home',
  'season.lostCol': 'Did not',
  'season.reliability': 'Reliability',
  'season.wins': 'Wins',
  'season.relative': 'Of the winner’s speed',
  'season.relativeHint':
    'Races differ in distance and weather, so the fair comparison is not metres per minute but the share of the winner’s speed in the same race.',
  'season.unverifiedCol': 'Not confirmed',
  'season.birdsCount': 'Birds',
  'season.timers': 'Timers',
  'season.otherRings': 'also',
  'season.flagged': 'results with remarks: {count}',
  'season.possibleRing':
    'Possibly the same bird with a new ring, {ring}: that ring entered this loft in {races} races the bird “did not come home” from. Nobody has reported a ring replacement.',
  'season.bestShort': 'Best',
  'season.avgShort': 'Average',
  'season.speedUnits': 'Speeds are in metres per minute.',
};

const dictionaries: Record<Lang, Record<Key, string>> = { uk, en };

export type Translate = (key: Key, params?: Record<string, string | number>) => string;

const LanguageContext = createContext<{ lang: Lang; setLang: (lang: Lang) => void; t: Translate } | null>(null);

function storedLanguage(): Lang {
  try {
    return localStorage.getItem('lang') === 'en' ? 'en' : 'uk';
  } catch {
    return 'uk'; // storage can be unavailable; the default language is fine
  }
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(storedLanguage);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem('lang', next);
    } catch {
      // not remembered for the next visit, nothing else is lost
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = dictionaries[lang]['app.title'];
  }, [lang]);

  const value = useMemo(() => {
    const t: Translate = (key, params = {}) =>
      dictionaries[lang][key].replace(/\{(\w+)\}/g, (_match, name: string) => String(params[name] ?? ''));
    return { lang, setLang, t };
  }, [lang, setLang]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useI18n() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error('useI18n must be used inside LanguageProvider');
  return context;
}
