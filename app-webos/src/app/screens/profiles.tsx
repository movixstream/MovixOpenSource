import { useEffect, useState } from 'preact/hooks';
import * as account from '../lib/account';
import { KEY, onKeys } from '../lib/focus';
import { t } from '../lib/i18n';
import * as nav from '../lib/nav';
import * as parental from '../lib/parental';
import * as store from '../lib/store';
import { AgeMark, Face, groups, locate, Tile } from '../ui/avatar';
import { Brackets, Button, Chip, F, Field, Icon } from '../ui/parts';
import { retryWithCode, withCode } from './code';
import { ageChoices, ageState, Choice } from './settings';

interface Draft {
  original: account.Profile | null;
  name: string;
  avatar: string | null;
  limit: number;
}
/** Proposés d'office à un nouveau profil : le premier que les autres n'ont pas. */
const STARTERS = ['pixar/pixar_avatar_1', 'mickey/mickey_avatar_1', 'pixar/pixar_avatar_2', 'mickey/mickey_avatar_2', 'pixar/pixar_avatar_3'].map((p) => `/avatars/${p}.png`);
type View = 'list' | 'edit' | 'avatars' | 'delete';

/** « Qui regarde ? », et la gestion des profils (port de `ProfilePickerScreen.kt`). */
export function ProfilesScreen({ from, manage, code: given }: { from?: string; manage?: boolean; code?: string }) {
  store.useStore();
  const me = account.account();
  const [list, setList] = useState(account.cachedProfiles());
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [managing, setManaging] = useState(!!manage);
  const [view, setView] = useState<View>('list');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState('');
  /** Code parental donné dans cet écran : le serveur le demande à chaque changement protégé. */
  const [code, setCode] = useState(given);
  const [error, setError] = useState('');
  /** Ce qui prend le focus à l'ouverture d'une vue. */
  const [aim, setAim] = useState(!me ? '' : account.profileGone() ? list[0].id : me.profileId);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    account.profiles().then((l) => alive && l.length && setList(l), () => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [attempt]);
  const close = () => nav.close();
  const show = (v: View, target: string) => {
    setError('');
    setAim(target);
    setView(v);
  };
  const toList = (target: string) => {
    setDraft(null);
    show('list', target);
  };
  const cancel = () => toList(draft && draft.original ? draft.original.id : 'add');
  const stopManaging = () => {
    // Ouvert depuis les réglages pour gérer : « Terminé » referme l'écran.
    if (manage) return close();
    setAim('manage');
    setManaging(false);
  };
  useEffect(
    () =>
      onKeys((code) => {
        if (code !== KEY.back || !account.account()) return false;
        if (busy) return true;
        if (view === 'avatars') show('edit', 'avatar');
        else if (view === 'delete') show('edit', 'delete');
        else if (view === 'edit') cancel();
        else if (managing && !manage) stopManaging();
        else return false;
        return true;
      }),
    [view, busy, managing, draft],
  );

  if (!me)
    return (
      <div class="pick">
        <h1 class="hh">{t('profiles_signed_out_title')}</h1>
        <p class="body">{t('profiles_signed_out')}</p>
        <div class="zone">
          <Button auto label={t('profiles_close')} onOk={close} />
        </div>
      </div>
    );

  const run = async (what: string, refused: string, work: (code?: string) => Promise<void>, withThis = code) => {
    setError('');
    setBusy(t(what));
    try {
      await work(withThis);
    } catch (e) {
      setBusy('');
      const again = (typed?: string) => {
        setCode(typed);
        run(what, refused, work, typed);
      };
      if (retryWithCode(e, again)) return;
      const why = account.failure(e);
      if (why !== 'signed_out') setError(t(why === 'refused' || what === 'profiles_switching' ? refused : 'profiles_network'));
    }
    setBusy('');
  };
  const choose = (p: account.Profile) => {
    if (busy) return;
    if (managing) {
      setDraft({ original: p, name: p.name, avatar: p.avatar, limit: account.ageOf(p) });
      return show('edit', 'avatar');
    }
    if (p.id === me.profileId) return close();
    withCode(parental.guards(account.ageOf(p)), () =>
      run('profiles_switching', 'profiles_switch_error', async () => {
        await account.switchProfile(p);
        if (from) close();
        else nav.root(nav.routes()[0].name);
        nav.refresh();
      }),
    );
  };
  /** Déjà en gestion, le code a été donné à l'ouverture. */
  const unlocked = (then: () => void) =>
    withCode(!managing && parental.locked(), (typed) => {
      if (typed) setCode(typed);
      then();
    });
  const add = () => {
    const used = list.map((p) => p.avatar);
    setDraft({ original: null, name: t('profiles_new_default_name'), avatar: STARTERS.filter((a) => used.indexOf(a) < 0)[0] || STARTERS[0], limit: 0 });
    show('edit', 'save');
  };
  const save = () => {
    const d = draft!;
    const name = d.name.trim().slice(0, 32);
    if (busy) return;
    if (!name) return setError(t('profiles_new_name_empty'));
    const old = d.original;
    run(old ? 'profiles_saving' : 'profiles_new_creating', old ? 'profiles_edit_refused' : 'profiles_new_refused', async (typed) => {
      if (old) {
        const changes: account.Draft = {};
        if (name !== old.name) changes.name = name;
        if (d.avatar !== old.avatar) changes.avatar = d.avatar;
        if (d.limit !== account.ageOf(old)) changes.ageRestriction = d.limit;
        if (Object.keys(changes).length) await account.updateProfile(old.id, changes, typed);
        setList(list.map((p) => (p.id === old.id ? { ...p, ...changes } : p)));
        return toList(old.id);
      }
      const r = await account.createProfile({ name, avatar: d.avatar, ageRestriction: d.limit }, typed);
      if (r && r.profile) setList(list.concat(r.profile));
      toList(r && r.profile ? r.profile.id : '');
      setAttempt((n) => n + 1);
    });
  };
  const remove = () => {
    const old = draft!.original!;
    if (busy) return;
    run('profiles_deleting', 'profiles_delete_refused', async (typed) => {
      await account.deleteProfile(old.id, typed);
      const at = list.findIndex((p) => p.id === old.id);
      const rest = list.filter((p) => p.id !== old.id);
      setList(rest);
      toList(rest.length ? rest[Math.max(0, at - 1)].id : 'add');
    });
  };
  const say = <div class={error ? 'say body red' : 'say mt'}>{error || busy}</div>;

  if (view === 'avatars' && draft)
    return (
      <Avatars
        now={draft.avatar}
        onPick={(avatar) => {
          setDraft({ ...draft, avatar });
          show('edit', 'avatar');
        }}
      />
    );
  if (view === 'delete' && draft && draft.original)
    return (
      <div class="pick" key="delete">
        <h1 class="hh">{t('profiles_delete_title', draft.original.name)}</h1>
        <div class="zone gone">
          <Face id={draft.original.id} name={draft.original.name} avatar={draft.original.avatar} />
          <p class="body">{t('profiles_delete_body')}</p>
          <div class="btns" data-row>
            <Button auto label={t('profiles_delete_keep')} onOk={() => !busy && show('edit', 'delete')} />
            <Button icon="trash" label={t('profiles_delete_confirm')} onOk={remove} />
          </div>
          {say}
        </div>
      </div>
    );
  if (view === 'edit' && draft) {
    const old = draft.original;
    const blocked = !old ? '' : old.id === me.profileId ? t('profiles_delete_current') : list.length < 2 ? t('profiles_delete_last') : '';
    return (
      <div class="pick" key="edit">
        <h1 class="hh">{t(old ? 'profiles_edit_title' : 'profiles_new_title')}</h1>
        <p class="body">{t(old ? 'profiles_edit_body' : 'profiles_new_body')}</p>
        <div class="zone edit">
          <F class="av" auto={aim === 'avatar'} onOk={() => !busy && show('avatars', '')}>
            <div class="ring">
              <Face id={old ? old.id : draft.name} name={draft.name} avatar={draft.avatar} />
              <div class="pen">
                <Icon name="pencil" />
              </div>
              <AgeMark n={draft.limit} />
            </div>
            <div class="nmb">{t('profiles_avatar_change')}</div>
          </F>
          <div class="fm">
            <div class="kick">{t('profiles_new_name')}</div>
            <Field value={draft.name} max={32} hint={t('profiles_name_placeholder')} onInput={(name) => setDraft({ ...draft, name })} />
            <div class="kick">{t('profiles_new_age')}</div>
            <Choice options={ageChoices(draft.limit, t('profiles_new_none'))} value={draft.limit} onPick={(limit) => setDraft({ ...draft, limit })} />
            <p class="body">{ageState(draft.limit)}</p>
            <div class="btns" data-row>
              <Button auto={aim === 'save'} label={t(old ? 'profiles_save' : 'profiles_new_create')} onOk={save} />
              <Button label={t('profiles_new_cancel')} onOk={() => !busy && cancel()} />
              {old && !blocked && <Button auto={aim === 'delete'} icon="trash" label={t('profiles_delete')} onOk={() => !busy && show('delete', '')} />}
            </div>
            {blocked && (
              <div class="mt" style={{ marginTop: '20px' }}>
                {blocked}
              </div>
            )}
            {say}
          </div>
        </div>
      </div>
    );
  }
  const { prompt } = store.prefs();
  const gone = !managing && account.profileGone();
  const waiting = !list.length && !failed;
  const broken = !list.length && failed;
  return (
    <div class="pick" key="list">
      <h1 class="hh">{t(managing ? 'profiles_manage' : 'profiles_title')}</h1>
      <p class={gone ? 'body red' : 'body'}>{t(managing ? 'profiles_manage_body' : gone ? 'profiles_gone' : 'profiles_body')}</p>
      <div class="zone">
        {waiting && <div class="mt">{t('profiles_loading')}</div>}
        {broken && <p class="body red">{t('profiles_error')}</p>}
        {broken && (
          <div class="btns" style={{ justifyContent: 'center', marginTop: '28px' }}>
            <Button auto label={t('profiles_retry')} onOk={() => setAttempt(attempt + 1)} />
          </div>
        )}
        {list.length > 0 && (
          <div class="tiles" data-row>
            {list.map((p) => (
              <F class={managing ? 'tile man' : 'tile'} key={p.id} auto={p.id === aim} current={p.id === me.profileId} onOk={() => choose(p)}>
                <div class="ring fw">
                  <Brackets />
                  <Face id={p.id} name={p.name} avatar={p.avatar}>
                    {managing && (
                      <div class="over">
                        <Icon name="pencil" />
                      </div>
                    )}
                  </Face>
                  <AgeMark n={account.ageOf(p)} />
                </div>
                <div class="nmb cut">{p.name}</div>
                <div class="st">
                  {managing && <span class="ed">{t('profiles_manage_edit')}</span>}
                  {p.id === me.profileId && <span class="red cu">{t('profiles_current')}</span>}
                </div>
              </F>
            ))}
            {list.length < account.MAX_PROFILES && (
              <F class="tile" auto={aim === 'add'} onOk={() => !busy && unlocked(add)}>
                <div class="ring fw">
                  <Brackets />
                  <div class="face">
                    <Icon name="plus" />
                  </div>
                </div>
                <div class="nmb">{t('profiles_add')}</div>
                <div class="st" />
              </F>
            )}
          </div>
        )}
      </div>
      {say}
      <div class="btns" data-row>
        {list.length > 0 && (
          <Button
            auto={aim === 'manage'}
            icon={managing ? 'check' : 'pencil'}
            label={t(managing ? 'profiles_manage_done' : 'profiles_manage')}
            onOk={() => (managing ? stopManaging() : !busy && unlocked(() => setManaging(true)))}
          />
        )}
        {!managing && <Button icon={prompt ? undefined : 'check'} label={t('profiles_dont_ask')} onOk={() => store.setPrefs({ prompt: !prompt })} />}
      </div>
    </div>
  );
}

/** Choix d'un avatar : plateformes en haut, une rangée par série. */
const Avatars = ({ now, onPick }: { now: string | null; onPick: (path: string) => void }) => {
  const [[group, at], set] = useState(locate(now));
  const [start] = useState(group);
  const select = (g: number) => g !== group && set([g, 0]);
  return (
    <div class="avs">
      <h1 class="tt">{t('profiles_avatar_title')}</h1>
      <p class="body">{t('profiles_avatar_body')}</p>
      <div class="chips" data-row data-sx="0">
        {groups.map((g, i) => (
          <Chip key={i} label={g.name || t('profiles_avatar_classics')} on={i === group} onFocus={() => select(i)} onOk={() => select(i)} />
        ))}
      </div>
      <div class="avl" data-sy="row" key={group}>
        {groups[group].series.map((s, n) => (
          <div class="avr" data-block key={s.name}>
            <h2>{s.name}</h2>
            {/* Séries loin du focus : pas d'images, pour ménager la mémoire. */}
            {Math.abs(n - at) <= 4 && (
              <div class="strip" data-row data-pin data-sx="20">
                {s.avatars.map(([path, hash]) => (
                  <F class={path === now ? 'avt on' : 'avt'} key={path} auto={path === now && group === start} onFocus={() => set([group, n])} onOk={() => onPick(path)}>
                    <Tile hash={hash} />
                    {path === now && <Icon name="check" />}
                  </F>
                ))}
              </div>
            )}
          </div>
        ))}
        <div style={{ height: '600px' }} />
      </div>
    </div>
  );
};
