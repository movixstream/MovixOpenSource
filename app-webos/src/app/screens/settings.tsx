import { MAX_QUALITIES, MaxQuality, QUALITY_SORTS, QualitySort } from '../../../../src/utils/qualityRule';
import { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import * as account from '../lib/account';
import { limit } from '../lib/age';
import { enter, focus } from '../lib/focus';
import { langName, t, uiLang } from '../lib/i18n';
import * as nav from '../lib/nav';
import * as parental from '../lib/parental';
import { PAGES, ROWS } from '../lib/rows';
import { antiSpoiler, setAntiSpoiler, toggleAntiSpoiler } from '../lib/spoiler';
import * as store from '../lib/store';
import { checkKey, image, list } from '../lib/tmdb';
import { Age, bgImage, Button, Chip, F, Field, Icon, useLoad } from '../ui/parts';
import { homeChoices, homeRows } from './browse';
import { retryWithCode, withCode } from './code';
import { UpdateRow } from './update';

const Head = ({ title, body }: { title: string; body?: string }) => (
  <div class="ph2">
    <h2 class="pt">{title}</h2>
    {body && <p class="body">{body}</p>}
  </div>
);
const Toggle = ({ title, body, icon, on, onOk }: { title: string; body?: string; icon?: string; on: boolean; onOk: () => void }) => (
  <F class="tog" onOk={onOk}>
    {icon && <Icon name={icon} />}
    <div>
      <div class="nmb cut">{title}</div>
      {body && <div class="mt clamp two">{body}</div>}
    </div>
    <span class={on ? 'sw2 on' : 'sw2'} />
  </F>
);
type Choices<T> = Array<[T, string]>;
/** Libellé à gauche, pastilles à droite : OK choisit. */
export function Choice<T>({ label, options, value, onPick }: { label?: string; options: Choices<T>; value: T; onPick: (v: T) => void }) {
  return (
    <div class="cho">
      {label && <span class="kick">{label}</span>}
      <div class="chips" data-row data-wrap data-sx="0">
        {options.map(([v, name]) => (
          <Chip key={String(v)} label={name} on={v === value} onOk={() => onPick(v)} />
        ))}
      </div>
    </div>
  );
}
const Block = ({ title, body, children }: { title: string; body?: string; children: ComponentChildren }) => (
  <div class="blk">
    <div class="nmb">{title}</div>
    {body && <div class="mt">{body}</div>}
    {children}
  </div>
);
const Scroll = ({ top, children }: { top?: number; children: ComponentChildren }) => (
  <div class="in" data-sy style={{ top: `${top || 0}px` }}>
    {children}
  </div>
);
const manage = () => withCode(parental.locked(), (code) => nav.open('profiles', { from: 'settings', manage: true, code }));
const Profiles = () => (
  <div class="btns">
    <Button label={t('settings_account_switch')} onOk={() => nav.open('profiles', { from: 'settings' })} />
    <Button label={t('profiles_manage')} onOk={manage} />
  </div>
);

const Account = () => {
  const a = account.account();
  const { prompt } = store.prefs();
  return (
    <Scroll>
      <h2 class="pt">{t('settings_account_title')}</h2>
      {!a && <p class="body">{t('settings_account_none')}</p>}
      {!a && (
        <div class="btns">
          <Button label={t('settings_account_link')} onOk={() => withCode(parental.locked(), () => nav.open('link'))} />
        </div>
      )}
      {a && (
        <div>
          <p class="body light">{t('settings_account_profile', a.name)}</p>
          {a.age > 0 && (
            <div class="line" style={{ margin: '8px 0' }}>
              <Age n={a.age} />
              <span class="body">{t('settings_account_age', a.age)}</span>
            </div>
          )}
          <p class="body">{t('settings_account_synced')}</p>
          <div class="btns" style={{ margin: '24px 0 32px' }}>
            <Button label={t('settings_account_switch')} onOk={() => nav.open('profiles', { from: 'settings' })} />
            <Button label={t('profiles_manage')} onOk={manage} />
            <Button
              label={t('settings_account_logout')}
              onOk={() => withCode(parental.locked(), () =>
                nav.open('ask', {
                  title: t('settings_logout_title'),
                  body: t('settings_logout_body'),
                  actions: [
                    { label: t('list_cancel'), onOk: () => nav.close() },
                    {
                      label: t('settings_account_logout'),
                      onOk: () => {
                        nav.close();
                        account.logout();
                      },
                    },
                  ],
                }))
              }
            />
          </div>
          <Toggle title={t('settings_account_prompt')} body={t('settings_account_prompt_body')} on={prompt} onOk={() => store.setPrefs({ prompt: !prompt })} />
        </div>
      )}
    </Scroll>
  );
};

/** Limites proposées, et celle en place si elle est différente. */
export const ageChoices = (now: number, none: string): Choices<number> =>
  [0, 7, 12, 16].concat([0, 7, 12, 16].indexOf(now) < 0 ? now : []).sort((x, y) => x - y).map((n) => [n, n ? t('age_badge', n) : none] as [number, string]);
export const ageState = (n: number) => (n <= 0 ? t('kids_state_off') : n >= 18 ? t('kids_state_adult') : t('kids_state_on', n));

const Parental = () => {
  const has = parental.hasCode();
  const [problem, setProblem] = useState('');
  const create = (current?: string) => {
    setProblem('');
    nav.open('code', { create: true, current });
  };
  // « Retirer le code » disparaît avec le code : le focus passe d'abord sur son voisin.
  const remove = (code?: string) =>
    setTimeout(async () => {
      focus(document.querySelector<HTMLElement>('.pane .pcode'));
      setProblem((await parental.removeCode(code!)) === 'ok' ? '' : 'profiles_network');
    }, 0);
  return (
    <div style={{ margin: '40px 0 60px' }}>
      <Head title={t('parental_title')} body={t(!has ? 'parental_off' : parental.ofAccount() ? 'parental_on_account' : 'parental_on')} />
      <div class="btns" data-row>
        <Button class="pcode" label={t(has ? 'parental_change' : 'parental_create')} onOk={() => withCode(has, create)} />
        {has && <Button label={t('parental_remove')} onOk={() => withCode(true, remove)} />}
      </div>
      {problem && (
        <p class="body err" style={{ marginTop: '20px' }}>
          {t(problem)}
        </p>
      )}
    </div>
  );
};

const Kids = () => {
  const a = account.account();
  const now = limit();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const choose = (n: number) => !busy && n !== now && withCode(parental.guards(n), (code) => apply(n, code));
  const apply = async (n: number, code?: string) => {
    setError('');
    if (!a) return store.setPrefs({ kids: n });
    setBusy(true);
    try {
      await account.updateProfile(a.profileId, { ageRestriction: n }, code);
    } catch (e) {
      if (!retryWithCode(e, (given) => apply(n, given))) setError(t(`kids_error_${account.failure(e)}`));
    }
    setBusy(false);
  };
  return (
    <Scroll>
      <Head title={t('kids_title')} body={t('kids_body')} />
      <Choice options={ageChoices(now, t('kids_off'))} value={now} onPick={choose} />
      <p class={error && !busy ? 'body err' : 'body light'} style={{ margin: '20px 0 16px' }}>
        {busy ? t('kids_saving') : error || ageState(now)}
      </p>
      {!a && <p class="body">{t('kids_scope_tv')}</p>}
      {a && <p class="body">{t('kids_scope_profile', a.name)}</p>}
      {a && (
        <p class="body" style={{ margin: '8px 0 24px' }}>
          {t('kids_tip_profiles')}
        </p>
      )}
      {a && <Profiles />}
      <Parental />
    </Scroll>
  );
};

const Appearance = () => {
  const { accent } = store.prefs();
  const [at, setAt] = useState('');
  return (
    <Scroll>
      <Head title={t('settings_section_appearance')} body={t('settings_accent_body')} />
      <div class="sws" data-row>
        {Object.keys(store.ACCENTS).map((id) => (
          <F class="sw" key={id} current={id === accent} onFocus={() => setAt(id)} onOk={() => store.setPrefs({ accent: id })}>
            <div style={{ background: store.ACCENTS[id], color: id === 'yellow' ? '#0a0a0a' : '#fff' }}>{id === accent && <Icon name="check" />}</div>
          </F>
        ))}
      </div>
      <div class="mts">{t(`accent_${at || accent}`)}</div>
    </Scroll>
  );
};

export const SUB_CHOICES = {
  size: () => [75, 100, 125, 150, 200].map((n) => [n, t('subs_percent', n)]) as Choices<number>,
  color: () => Object.keys(store.SUB_COLORS).map((c) => [c, t(`subs_color_${c}`)]) as Choices<string>,
  font: () => Object.keys(store.SUB_FONTS).map((f) => [f, t(`subs_font_${f}`)]) as Choices<string>,
  background: () => [0, 25, 45, 75].map((n) => [n, n ? t('subs_percent', n) : t('subs_bg_none')]) as Choices<number>,
  position: () => ['bottom', 'raised'].map((p) => [p, t(`subs_pos_${p}`)]) as Choices<string>,
  outline: () => [[true, t('subs_yes')], [false, t('subs_no')]] as Choices<boolean>,
};
/** Valeur choisie sur le site et absente de la liste : ajoutée au bout. */
const withCurrent = <T,>(options: Choices<T>, value: T, name: string): Choices<T> => (options.some(([v]) => v === value) ? options : options.concat([[value, name]]));
const subName = (key: string, v: any) => (key === 'color' ? t('subs_color_other') : t('subs_percent', v));
export const setSub = (change: Partial<store.SubStyle>) => store.setPrefs({ sub: { ...store.prefs().sub, ...change } });
/** Texte et fond d'un sous-titre ; [px] : taille à 100 %. */
export function subStyle(px: number) {
  const s = store.prefs().sub;
  const edge = Math.max(2, (px * s.size) / 1400);
  const around = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]].map(([x, y]) => `${x * edge}px ${y * edge}px 0 #000`).join(',');
  return {
    box: { fontFamily: `${store.SUB_FONTS[s.font] || 'Instrument'}, sans-serif`, fontSize: `${(px * s.size) / 100}px`, color: store.subColor(s.color) },
    text: { background: `rgba(0,0,0,${s.background / 100})`, textShadow: s.outline ? around : s.background ? 'none' : '0 2px 8px rgba(0,0,0,.9)' },
  };
}
const Subtitles = () => {
  const { sub } = store.prefs();
  const l = useLoad(() => list(ROWS[PAGES.home[0]]).then((p) => p.items.filter((i) => i.backdrop)[0]), [limit()]);
  const style = subStyle(26);
  const row = (key: keyof typeof SUB_CHOICES) => (
    <Choice key={key} label={t(`subs_${key}`)} options={withCurrent(SUB_CHOICES[key]() as Choices<any>, sub[key], subName(key, sub[key]))} value={sub[key]} onPick={(v) => setSub({ [key]: v })} />
  );
  return (
    <div>
      <Head title={t('settings_section_subtitles')} />
      <div class="prev" style={l.value ? bgImage(image(l.value.backdrop, 'w1280')) : {}}>
        <div class="subt" style={{ ...style.box, bottom: sub.position === 'raised' ? '80px' : '24px' }}>
          <span style={{ ...style.text, display: 'inline-block', padding: '6px 16px' }}>{t('subs_preview_line')}</span>
        </div>
      </div>
      <Scroll top={390}>
        {(['size', 'color', 'font', 'background', 'position', 'outline'] as const).map(row)}
        <div class="btns" style={{ marginTop: '24px' }}>
          <Button label={t('subs_reset')} onOk={() => store.setPrefs({ sub: store.SUB_STYLE })} />
        </div>
      </Scroll>
    </div>
  );
};

const Home = () => {
  const p = store.prefs();
  const shown = homeRows();
  const all = homeChoices();
  const titles = all.reduce((o: { [id: string]: string }, c) => ((o[c.id] = c.title), o), {});
  const known = p.rowOrder.filter((id) => titles[id]);
  const order = known.concat(all.map((c) => c.id).filter((id) => known.indexOf(id) < 0));
  const save = (next: string[], visible: string[]) => store.setPrefs({ rowOrder: next, rowHidden: next.filter((id) => visible.indexOf(id) < 0) });
  const swap = (i: number, j: number) => {
    if (j < 0 || j >= order.length) return;
    const next = order.slice();
    [next[i], next[j]] = [next[j], next[i]];
    save(next, shown);
  };
  return (
    <Scroll>
      <Head title={t('settings_section_home')} />
      <Toggle title={t('home_banner_video')} body={t('home_banner_video_body')} on={p.banner} onOk={() => store.setPrefs({ banner: !p.banner })} />
      <Block title={t('home_screensaver')} body={t('home_screensaver_body')}>
        <Choice
          options={withCurrent([0, 2, 5, 10, 30].map((n) => [n, n ? t('home_screensaver_min', n) : t('home_screensaver_off')] as [number, string]), p.saver, p.saver % 1 ? t('home_screensaver_sec', Math.round(p.saver * 60)) : t('home_screensaver_min', p.saver))}
          value={p.saver}
          onPick={(saver) => store.setPrefs({ saver })}
        />
      </Block>
      <div style={{ height: '36px' }} />
      <Head title={t('home_rows_title')} body={t('home_rows_body')} />
      {order.map((id, i) => {
        const on = shown.indexOf(id) >= 0;
        // Un accueil vide n'aurait pas de sens : la dernière rangée reste.
        const next = on ? shown.filter((x) => x !== id) : shown.concat(id);
        return (
          <div class="arow" key={id}>
            <Toggle title={titles[id]} on={on} onOk={() => next.length && save(order, next)} />
            <F class={i ? 'arr' : 'arr dis'} onOk={() => swap(i, i - 1)}>
              <Icon name="up" />
            </F>
            <F class={i < order.length - 1 ? 'arr' : 'arr dis'} onOk={() => swap(i, i + 1)}>
              <Icon name="down" />
            </F>
          </div>
        );
      })}
      <div class="btns" style={{ marginTop: '12px' }}>
        <Button label={t('home_rows_reset')} onOk={() => store.setPrefs({ rowOrder: [], rowHidden: [] })} />
      </div>
    </Scroll>
  );
};

const RailPane = () => {
  const [refused, setRefused] = useState(false);
  const hidden = nav.railHidden();
  const entries = nav.MENU.filter((m) => m[0] !== 'settings');
  return (
    <Scroll>
      <Head title={t('settings_section_rail')} body={t('rail_body')} />
      {entries.map(([name, icon]) => {
        const on = hidden.indexOf(name) < 0;
        return (
          <Toggle
            key={name}
            icon={icon}
            title={t(`nav_${name}`)}
            on={on}
            onOk={() => {
              const next = on ? hidden.concat(name) : hidden.filter((h) => h !== name);
              setRefused(next.length >= entries.length);
              if (next.length < entries.length) store.setPrefs({ railHidden: next });
            }}
          />
        );
      })}
      {refused && <p class="body err">{t('rail_last')}</p>}
    </Scroll>
  );
};

const Playback = () => {
  const p = store.playback();
  const { autoplay, maxQuality } = store.prefs();
  const spoiler = antiSpoiler();
  const a = account.account();
  const langs = (now?: string): Choices<string> => ['fr', 'en'].concat(now && ['fr', 'en', 'off'].indexOf(now) < 0 ? now : []).map((c) => [c, langName(c)] as [string, string]);
  return (
    <Scroll>
      <Head title={t('settings_section_playback')} />
      <Toggle title={t('playback_autoplay')} body={t('playback_autoplay_body')} on={autoplay} onOk={() => store.setPrefs({ autoplay: !autoplay })} />
      <Toggle title={t('spoiler_title')} body={t('spoiler_body')} on={spoiler.enabled} onOk={toggleAntiSpoiler} />
      {spoiler.enabled && (
        <Block title={t('spoiler_what')}>
          <div class="chips multi" data-row data-sx="0">
            {(['episodeNames', 'episodeImages', 'episodeOverviews', 'nextEpisodeInfo'] as const).map((k) => (
              <F key={k} class={spoiler[k] ? 'chip on' : 'chip'} onOk={() => setAntiSpoiler({ [k]: !spoiler[k] })}>
                {spoiler[k] && <Icon name="check" />}
                {t(`spoiler_${k}`)}
              </F>
            ))}
          </div>
        </Block>
      )}
      <div style={{ height: '36px' }} />
      <Head title={t('playback_prefs_title')} body={a ? t('playback_prefs_profile', a.name) : t('playback_prefs_device')} />
      <Block title={t('playback_audio')} body={t('playback_audio_body')}>
        <Choice options={langs(p.audio)} value={p.audio} onPick={(audio) => store.setPlayback({ audio })} />
      </Block>
      <Block title={t('playback_version')} body={t('playback_version_body')}>
        <Choice options={(['VF', 'VOSTFR', 'VO'] as const).map((v) => [v, v] as [store.Playback['version'], string])} value={p.version} onPick={(version) => store.setPlayback({ version })} />
      </Block>
      <Block title={t('playback_quality')} body={t('playback_quality_body')}>
        <Choice options={QUALITY_SORTS.map((q) => [q, t(`playback_quality_${q}`)] as [QualitySort, string])} value={p.quality} onPick={(quality) => store.setPlayback({ quality })} />
      </Block>
      <Block title={t('playback_max')} body={t('playback_max_body')}>
        <Choice options={MAX_QUALITIES.map((q) => [q, q ? `${q}p` : t('playback_max_none')] as [MaxQuality, string])} value={maxQuality} onPick={(max) => store.setPrefs({ maxQuality: max })} />
      </Block>
      <Block title={t('playback_subs')} body={t('playback_subs_body')}>
        {['VO', 'VOSTFR', 'VF'].map((v) => (
          <Choice
            key={v}
            label={t(`playback_subs_${v.toLowerCase()}`)}
            options={([['', t('playback_subs_auto')], ['off', t('playback_subs_off')]] as Choices<string>).concat(langs(p.subtitles[v]))}
            value={p.subtitles[v] || ''}
            onPick={(lang) => {
              const next = { ...p.subtitles };
              if (lang) next[v] = lang;
              else delete next[v];
              store.setPlayback({ subtitles: next });
            }}
          />
        ))}
      </Block>
      <Toggle title={t('playback_remember')} body={t('playback_remember_body')} on={p.remember} onOk={() => store.setPlayback({ remember: !p.remember })} />
      <div class="btns" style={{ marginTop: '8px' }}>
        <Button label={t('playback_prefs_reset')} onOk={() =>
          nav.open('ask', {
            title: t('playback_prefs_reset_title'),
            body: t('playback_prefs_reset_body'),
            actions: [
              { label: t('list_cancel'), onOk: () => nav.close() },
              {
                label: t('playback_prefs_reset_do'),
                onOk: () => {
                  nav.close();
                  store.setPlayback(store.PLAYBACK);
                },
              },
            ],
          })
        } />
      </div>
    </Scroll>
  );
};

const VipPane = () => {
  const v = account.vip();
  const [key, setKey] = useState(v ? v.key : '');
  const [bad, setBad] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!key || busy) return;
    setBusy(true);
    const problem = await account.submitVip(key);
    // Le serveur a pu corriger la clé tapée.
    const saved = account.vip();
    if (!problem && saved) setKey(saved.key);
    setBad(problem && t(problem));
    setBusy(false);
  };
  const end = v ? account.expiry(v) : 0;
  const state = !v ? t('settings_vip_none') : !account.vipKey() ? '' : end ? t('settings_vip_until', new Date(end).toLocaleDateString(uiLang(), { day: 'numeric', month: 'short', year: 'numeric' })) : t('settings_vip_lifetime');
  const error = bad || (v && !account.vipKey() ? t('settings_vip_bad') : '');
  return (
    <Scroll>
      <h2 class="pt">{t('settings_vip_title')}</h2>
      <p class="body">{t('settings_vip_body')}</p>
      <Field hidden value={key} onInput={(s) => setKey(s.replace(/[^\w-]/g, ''))} />
      <div class="btns">
        <Button label={t('settings_vip_save')} class={key ? '' : 'no'} onOk={save} />
        {v && (
          <Button
            label={t('settings_vip_remove')}
            onOk={() =>
              nav.open('ask', {
                title: t('settings_vip_remove_title'),
                body: t('settings_vip_remove_body'),
                actions: [
                  { label: t('list_cancel'), onOk: () => nav.close() },
                  {
                    label: t('settings_vip_remove'),
                    onOk: () => {
                      nav.close();
                      setKey('');
                      setBad('');
                      account.removeVip();
                    },
                  },
                ],
              })
            }
          />
        )}
      </div>
      <p class={error ? 'body err' : 'body light'} style={{ marginTop: '20px' }}>
        {error || state}
      </p>
    </Scroll>
  );
};

const TmdbPane = () => {
  const [key, setKey] = useState(store.prefs().tmdbKey);
  const [note, setNote] = useState('');
  const save = async () => {
    // Champ vide : retour à la clé de l'appli.
    if (!key) {
      store.setPrefs({ tmdbKey: '' });
      return setNote('ok');
    }
    try {
      const ok = await checkKey(key);
      if (ok) store.setPrefs({ tmdbKey: key });
      setNote(ok ? 'ok' : 'bad');
    } catch (e) {
      setNote('network');
    }
  };
  return (
    <Scroll>
      <h2 class="pt">{t('settings_tmdb_title')}</h2>
      <p class="body">{t('settings_tmdb_body')}</p>
      <Field hidden value={key} onInput={(s) => setKey(s.replace(/[^\w-]/g, ''))} />
      <div class="btns">
        <Button label={t('settings_tmdb_save')} onOk={save} />
        {!!store.prefs().tmdbKey && <Button label={t('settings_tmdb_reset')} onOk={() => {
          store.setPrefs({ tmdbKey: '' });
          setKey('');
          setNote('default');
        }} />}
      </div>
      {note && (
        <p class={note === 'ok' || note === 'default' ? 'body light' : 'body err'} style={{ marginTop: '20px' }}>
          {t(`settings_tmdb_${note}`)}
        </p>
      )}
    </Scroll>
  );
};

const Language = () => (
  <Scroll>
    <Head title={t('settings_language')} />
    <Choice
      options={[['', t('lang_auto')], ['fr', 'Français'], ['en', 'English']] as Choices<store.Prefs['lang']>}
      value={store.prefs().lang}
      onPick={(lang) => store.setPrefs({ lang })}
    />
  </Scroll>
);
const About = () => (
  <Scroll>
    <Head title={t('settings_about')} body={t('settings_version', __VERSION__)} />
    <p class="body">{t('settings_about_tmdb')}</p>
    <p class="body" style={{ marginTop: '16px' }}>{t('settings_about_license')}</p>
  </Scroll>
);

const Update = () => (
  <Scroll>
    <Head title={t('update_title')} body={t('update_current', __VERSION__)} />
    <UpdateRow />
  </Scroll>
);

const TABS: Array<[string, () => any]> = [
  ['settings_account_title', Account], ['kids_title', Kids], ['settings_section_appearance', Appearance], ['settings_section_subtitles', Subtitles], ['settings_section_home', Home],
  ['settings_section_rail', RailPane], ['settings_section_playback', Playback], ['settings_vip_title', VipPane], ['settings_tmdb_title', TmdbPane], ['settings_language', Language], ['update_title', Update], ['settings_about', About],
];

export function SettingsScreen() {
  store.useStore();
  const [tab, setTab] = useState(0);
  const Pane = TABS[tab][1];
  return (
    <div class="page">
      <h1 class="tt">{t('nav_settings')}</h1>
      <div class="tabs" data-col data-memo data-sy data-right=".pane">
        {TABS.map(([name], i) => (
          <F
            key={name}
            class={i === tab ? 'tab cut on' : 'tab cut'}
            current={i === tab}
            auto={i === tab}
            onFocus={() => setTab(i)}
            onOk={() => enter(document.querySelector<HTMLElement>('.pane'))}
          >
            {t(name)}
          </F>
        ))}
      </div>
      <div class="pane" data-col data-left=".tabs" key={tab}>
        <Pane />
      </div>
    </div>
  );
}
