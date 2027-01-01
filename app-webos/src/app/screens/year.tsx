import { useState } from 'preact/hooks';
import { wrappedTopPercent } from '../../../../src/utils/wrappedRank';
import { account } from '../lib/account';
import { duration, failure, known, t, tmdbLang, uiLang } from '../lib/i18n';
import { amount, axis, collectionOn, defaultYear, review, Review, years } from '../lib/members';
import { Chip, F, Message, Poster, Spinner, useLoad } from '../ui/parts';
import { openItem } from './browse';

/** Dans l'ordre de `needs`. */
const NEEDS = ['year_need_minutes', 'year_need_titles', 'year_need_sessions', 'year_need_days'];
const count = (n: number) => n.toLocaleString(tmdbLang());
const time = (minutes: number) => amount(minutes).map(([n, unit]) => `${count(n)} ${unit}`).join(' ');
const Line = ({ percent }: { percent: number }) => (
  <div class="sbar">
    <i style={{ width: `${Math.min(100, percent)}%` }} />
  </div>
);

const Months = ({ months }: { months: number[] }) => {
  const ticks = axis(months);
  const top = ticks[ticks.length - 1] * 60;
  return (
    <div class="ygr">
      {ticks.map((h) => (
        <div class="yt" key={h} style={{ bottom: `${40 + ((h * 60) / top) * 280}px` }}>
          <span>{count(h)} h</span>
        </div>
      ))}
      <div class="yb">
        {months.map((m, n) => (
          <div key={n}>
            <i style={{ height: `${(m / top) * 280}px` }} />
            <span>{new Date(2026, n, 1).toLocaleDateString(tmdbLang(), { month: 'short' })}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

const Content = ({ r, year }: { r: Review; year: number }) => {
  const facts: Array<[number | null, string]> = [[r.titles, 'year_titles'], [r.days, 'year_days'], [r.streak, 'year_streak'], [wrappedTopPercent(r.rank), 'year_rank']];
  const months = r.months.some((m) => m > 0);
  return (
    <div>
      <div class="yst">
        <div class="yh">
          <div class="big">{time(r.minutes)}</div>
          <div class="mt">{t('year_watched', year)}</div>
          {year === new Date().getFullYear() && <div class="mt">{t('year_current', new Date().toLocaleDateString(tmdbLang(), { day: 'numeric', month: 'long', year: 'numeric' }))}</div>}
        </div>
        {facts.filter(([n]) => n !== null).map(([n, label]) => (
          <div class="yf" key={label}>
            <b>{label === 'year_rank' ? t('year_top_percent', n!) : count(n!)}</b>
            <span>{t(label)}</span>
          </div>
        ))}
      </div>
      {r.persona && (
        <div class="yp">
          <span>{r.persona.emoji}</span>
          <div>
            <h2>{known(`year_persona_${r.persona.id.replace(/-/g, '_')}`, t('year_persona_default'))}</h2>
            {/* Le serveur n'écrit cette phrase qu'en français. */}
            {uiLang() === 'fr' && <div class="mt">{r.persona.subtitle}</div>}
          </div>
        </div>
      )}
      {r.top.length > 0 && (
        <div class="row" data-block>
          <div class="rh">
            <h2>{t('year_top')}</h2>
          </div>
          <div class="strip" data-row data-pin data-sx="168">
            {r.top.map((i) => (
              <div class="nc" key={`${i.type}${i.id}`}>
                <Poster item={{ poster: i.poster }} onOk={() => openItem({ ...i, backdrop: null, overview: '', year: '', rating: 0 })} />
                <div class="ct cut">{i.title}</div>
                <div class="cs">{time(i.minutes)}</div>
              </div>
            ))}
          </div>
        </div>
      )}
      {/* Se choisit à la télécommande, pour que la page défile jusqu'ici. */}
      {(months || r.genres.length > 0) && (
        <F class="yend">
          {months && (
            <div>
              <h2>{t('year_months')}</h2>
              <Months months={r.months} />
            </div>
          )}
          {r.genres.length > 0 && (
            <div class="yg">
              <h2>{t('year_genres')}</h2>
              {r.genres.map((g) => (
                <div key={g.name}>
                  <div class="ygn">
                    <span class="cut">{known(`genre_${g.id}`, g.name)}</span>
                    <span class="mt">{t('subs_percent', g.percent)}</span>
                  </div>
                  <Line percent={g.percent} />
                </div>
              ))}
            </div>
          )}
        </F>
      )}
    </div>
  );
};

/** « Mon année » : le bilan du site, sans son récit animé. */
export function YearScreen() {
  const [year, setYear] = useState(defaultYear());
  const a = account();
  const l = useLoad(async () => (a ? review(year) : null), [year, a && a.profileId]);
  const r = l.value;
  return (
    <div class="scroll sub" data-sy="row" data-off="260">
      <h1 class="tt">{t('year_title')}</h1>
      <div class="chips" data-row data-sx="24" data-block>
        {years().map((y) => (
          <Chip key={y} label={String(y)} on={y === year} onOk={() => setYear(y)} />
        ))}
      </div>
      {!a && <p class="body none">{t('year_none')}</p>}
      {a && !r && !l.error && <Spinner />}
      {l.error && <Message title={t('year_error')} body={failure(true)} action={t('action_retry')} onOk={l.retry} />}
      {r && r.review && <Content r={r.review} year={year} />}
      {r && !r.review && !collectionOn() && (
        <div class="yno">
          <h2>{t('year_off')}</h2>
          <p class="body">{t('year_off_body')}</p>
        </div>
      )}
      {r && !r.review && collectionOn() && (
        <div class="yno">
          <h2>{t('year_empty')}</h2>
          <p class="body">{t('year_empty_body')}</p>
          <Line percent={r.percent} />
          {r.needs.map((n, i) => {
            const say = i ? count : duration;
            return (
              <div class="ygn" key={i}>
                <span>{t(NEEDS[i])}</span>
                <span class="mt">{`${say(n.have)} / ${say(n.want)}`}</span>
              </div>
            );
          })}
        </div>
      )}
      <div style={{ height: '96px' }} />
    </div>
  );
}
