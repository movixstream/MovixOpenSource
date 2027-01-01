import '../service/compat.js';
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import * as account from './lib/account';
import { limit } from './lib/age';
import { shows } from './lib/explore';
import { focusRail, inRail, install, keepFocus } from './lib/focus';
import { t } from './lib/i18n';
import * as nav from './lib/nav';
import { locked } from './lib/parental';
import { acceptAddress, connect, onNewAddress, site } from './lib/service';
import { checkIfDue, pending } from './lib/update';
import { ACCENTS, get, prefs, set, useStore } from './lib/store';
import { LivePlayerScreen } from './player/liveScreen';
import { PlayerScreen } from './player/screen';
import { CodeScreen, withCode } from './screens/code';
import { LinkScreen } from './screens/account';
import { Browse, Collection, TitleMenu } from './screens/browse';
import { CineGraphScreen, CineMapScreen, CineWhyScreen } from './screens/cinegraph';
import { DetailsScreen, PersonScreen, Trailer } from './screens/details';
import { AlertBanner, CalendarScreen, DiscoverScreen, ExploreScreen, SagaScreen, SagasScreen, SurpriseScreen, TopTenScreen } from './screens/explore';
import { LibraryScreen, ListName, ListPicker } from './screens/library';
import { LiveScreen } from './screens/live';
import { PartiesScreen } from './screens/party';
import { ProfilesScreen } from './screens/profiles';
import { RequestScreen, RequestsScreen } from './screens/requests';
import { PLAYING, Saver } from './screens/saver';
import { SearchScreen } from './screens/search';
import { SettingsScreen } from './screens/settings';
import { SharedListScreen, SharedListsScreen } from './screens/shared';
import { UpdateScreen } from './screens/update';
import { YearScreen } from './screens/year';
import mark from './ui/mark.svg';
import { Dialog, Icon, Message } from './ui/parts';
import './ui/style.css';

const SCREENS: { [name: string]: (props: any) => any } = {
  search: SearchScreen, watchlist: LibraryScreen, lists: ListPicker, listname: ListName, ask: Dialog, live: LiveScreen, party: PartiesScreen, channel: LivePlayerScreen, settings: SettingsScreen, collection: Collection, details: DetailsScreen, person: PersonScreen, trailer: Trailer, player: PlayerScreen,
  code: CodeScreen, link: LinkScreen, profiles: ProfilesScreen, titlemenu: TitleMenu,
  explore: ExploreScreen, topten: TopTenScreen, sagas: SagasScreen, saga: SagaScreen, calendar: CalendarScreen, surprise: SurpriseScreen, discover: DiscoverScreen,
  cinegraph: CineGraphScreen, cinemap: CineMapScreen, cinewhy: CineWhyScreen, shared: SharedListsScreen, sharedlist: SharedListScreen, year: YearScreen, requests: RequestsScreen, request: RequestScreen, update: UpdateScreen,
};
/** Se posent sur l'écran qui les ouvre, visible derrière. */
const OVER = ['titlemenu', 'ask', 'listname'];
/** Page d'Explorer dont dépend une sous-page, pour la limite d'âge. */
const PARENT: { [name: string]: string } = { cinemap: 'cinegraph', cinewhy: 'cinegraph', sharedlist: 'shared', request: 'requests' };

const Rail = ({ page }: { page: string }) => {
  // Les chaînes n'ont pas de restriction d'âge ; un profil limité ne discute pas avec des inconnus.
  const hidden = nav.railHidden().concat(limit() ? ['live', 'party'] : []);
  /** OK entre dans la page choisie ; Paramètres reste dans le menu, comme sur Android TV. */
  const choose = (name: string, link: HTMLElement) => {
    const here = page === name;
    if (!here) nav.root(name);
    if (!here && name === 'settings') return;
    link.blur();
    setTimeout(keepFocus, 0);
  };
  return (
    <div class="rail" data-rail>
      <img src={mark} />
      {nav.MENU.filter(([name]) => hidden.indexOf(name) < 0).map(([name, icon]) => (
        <a
          key={name}
          class={name === 'settings' ? 'end' : ''}
          data-f
          tabIndex={-1}
          data-current={page === name || undefined}
          onClick={(e) => choose(name, e.currentTarget)}
        >
          <Icon name={icon} />
          <span>{t(`nav_${name}`)}</span>
        </a>
      ))}
    </div>
  );
};

/** Proposée une seule fois par lancement, jamais pendant une lecture. */
const offered: string[] = [];
onNewAddress((domain) => {
  if (!nav.top() || offered.indexOf(domain) >= 0 || nav.routes().some((r) => PLAYING.indexOf(r.name) >= 0 || r.name === 'ask')) return;
  offered.push(domain);
  const accept = () => acceptAddress(domain).then(() => Promise.all([account.sync(), account.refreshVip(), site()])).catch(() => {});
  nav.open('ask', {
    title: t('address_title'),
    body: t('address_body', domain),
    actions: [
      { label: t('address_later'), onOk: () => nav.close() },
      {
        label: t('address_use', domain),
        onOk: () => {
          nav.close();
          withCode(locked(), accept);
        },
      },
    ],
  });
});
/** Page interdite au profil depuis son ouverture : elle se ferme. */
function Closed({ id }: { id: number }) {
  useEffect(() => nav.leave(id), []);
  return null;
}

function App() {
  useStore();
  const [ready, setReady] = useState<'wait' | 'yes' | 'no'>('wait');
  const start = () => {
    setReady('wait');
    connect(true).then(
      () => {
        const hidden = nav.railHidden();
        nav.root(nav.MENU.map((m) => m[0]).filter((m) => m !== 'search' && hidden.indexOf(m) < 0).concat('search')[0]);
        if (account.account()) {
          // Liste gardée sur la télé : l'écran s'ouvre sans attendre le réseau.
          if (prefs().prompt && account.cachedProfiles().length > 1) nav.open('profiles');
          else account.profiles().catch(() => {});
          // Les images de profil viennent du site.
          site();
        } else if (!get('tv_welcomed')) {
          set('tv_welcomed', '1');
          nav.open('link');
        }
        setReady('yes');
        account.refreshVip().catch(() => {});
        account.sync().catch(() => {});
        checkIfDue();
      },
      () => setReady('no'),
    );
  };
  useEffect(start, []);
  // Le focus suit le contenu qui arrive.
  useEffect(() => {
    const o = new MutationObserver(keepFocus);
    o.observe(document.body, { childList: true, subtree: true });
    return () => o.disconnect();
  }, []);
  // Profil supprimé depuis le site : en choisir un autre, une fois le film fini. Demandé une fois.
  const gone = ready === 'yes' && account.profileGone();
  const [asked, setAsked] = useState(false);
  const busy = nav.routes().some((r) => PLAYING.indexOf(r.name) >= 0 || r.name === 'link' || r.name === 'code');
  useEffect(() => {
    if (!gone) return setAsked(false);
    if (busy || asked) return;
    setAsked(true);
    if (!nav.routes().some((r) => r.name === 'profiles')) nav.open('profiles');
  }, [gone, busy, asked]);
  // Nouvelle version : dite sur une page du menu, jamais par-dessus autre chose.
  const news = ready === 'yes' && !gone && nav.routes().length === 1 && pending();
  useEffect(() => {
    // Relu ici : fermer l'avis vient de le mettre de côté.
    if (news && pending()) nav.open('update');
  }, [!!news]);
  const accent = ACCENTS[prefs().accent] || ACCENTS.red;
  useEffect(() => document.documentElement.style.setProperty('--red', accent), [accent]);
  if (ready === 'no') return <Message title={t('service_title')} body={t('service_body')} action={t('action_retry')} onOk={start} />;
  if (ready === 'wait') return null;
  const all = nav.routes();
  return (
    <div>
      {all.map((r, i) => {
        const Page = SCREENS[r.name];
        const front = i === all.length - 1;
        const over = OVER.indexOf(r.name) >= 0;
        const under = i === all.length - 2 && OVER.indexOf(all[i + 1].name) >= 0;
        // Limite d'âge arrivée pendant que la page est ouverte (réglage changé sur le site).
        const closed = !shows(PARENT[r.name] || r.name, limit(), true);
        const content = closed ? <Closed key={r.key} id={r.key} /> : Page ? <Page key={r.key} {...r.props} /> : <Browse key={r.key} page={r.name} />;
        // Une seule couche pour toutes les pages du menu : il garde le focus en changeant de page.
        return (
          <div key={i ? r.key : 'main'} class={`screen ${i ? '' : 'main'} ${over ? 'over' : ''} ${front || under ? '' : 'off'}`} data-layer={front || undefined}>
            {content}
            {i === 0 && <Rail page={r.name} />}
          </div>
        );
      })}
      <AlertBanner />
      <Saver />
    </div>
  );
}

install(() => {
  if (nav.close()) return;
  if (inRail() || !nav.top()) window.close();
  else focusRail();
});
// Retour de veille : le service a pu être arrêté, et la bibliothèque du site avoir avancé.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) account.push().catch(() => {});
  else
    connect(true)
      .then(() => Promise.all([account.sync(), checkIfDue()]))
      .catch(() => {});
});
// Ce qu'un autre appareil change pendant que la télé reste allumée.
setInterval(() => document.hidden || account.sync().catch(() => {}), 5 * 60000);
setInterval(() => document.hidden || account.refreshVip().catch(() => {}), 10 * 60000);
render(<App />, document.getElementById('app')!);
