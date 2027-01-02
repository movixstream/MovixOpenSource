import '../service/compat.js';
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import * as account from './lib/account';
import { limit } from './lib/age';
import { shows } from './lib/explore';
import { focusDefault, focusRail, inRail, install, keepFocus } from './lib/focus';
import { t } from './lib/i18n';
import * as nav from './lib/nav';
import { connect, site } from './lib/service';
import { ACCENTS, get, prefs, set, useStore } from './lib/store';
import { LivePlayerScreen } from './player/liveScreen';
import { PlayerScreen } from './player/screen';
import { CodeScreen } from './screens/code';
import { LinkScreen } from './screens/account';
import { Browse, Collection, TitleMenu } from './screens/browse';
import { CineGraphScreen, CineMapScreen, CineWhyScreen } from './screens/cinegraph';
import { Blocked, DetailsScreen, PersonScreen, Trailer } from './screens/details';
import { AlertBanner, CalendarScreen, DiscoverScreen, ExploreScreen, SagaScreen, SagasScreen, SurpriseScreen, TopTenScreen } from './screens/explore';
import { LibraryScreen, ListName, ListPicker } from './screens/library';
import { LiveScreen } from './screens/live';
import { PartiesScreen } from './screens/party';
import { ProfilesScreen } from './screens/profiles';
import { RequestScreen, RequestsScreen } from './screens/requests';
import { Saver } from './screens/saver';
import { SearchScreen } from './screens/search';
import { SettingsScreen } from './screens/settings';
import { SharedListScreen, SharedListsScreen } from './screens/shared';
import { YearScreen } from './screens/year';
import mark from './ui/mark.svg';
import { Dialog, Icon, Message } from './ui/parts';
import './ui/style.css';

const SCREENS: { [name: string]: (props: any) => any } = {
  search: SearchScreen, watchlist: LibraryScreen, lists: ListPicker, listname: ListName, ask: Dialog, live: LiveScreen, party: PartiesScreen, channel: LivePlayerScreen, settings: SettingsScreen, collection: Collection, details: DetailsScreen, person: PersonScreen, trailer: Trailer, player: PlayerScreen,
  code: CodeScreen, link: LinkScreen, profiles: ProfilesScreen, titlemenu: TitleMenu,
  explore: ExploreScreen, topten: TopTenScreen, sagas: SagasScreen, saga: SagaScreen, calendar: CalendarScreen, surprise: SurpriseScreen, discover: DiscoverScreen,
  cinegraph: CineGraphScreen, cinemap: CineMapScreen, cinewhy: CineWhyScreen, shared: SharedListsScreen, sharedlist: SharedListScreen, year: YearScreen, requests: RequestsScreen, request: RequestScreen,
};
/** Se posent sur l'écran qui les ouvre, visible derrière. */
const OVER = ['titlemenu', 'ask', 'listname'];
/** Page d'Explorer dont dépend une sous-page, pour la limite d'âge. */
const PARENT: { [name: string]: string } = { cinemap: 'cinegraph', cinewhy: 'cinegraph', sharedlist: 'shared', request: 'requests' };

const Rail = ({ page }: { page: string }) => {
  // Les chaînes n'ont pas de restriction d'âge ; un profil limité ne discute pas avec des inconnus.
  const hidden = nav.railHidden().concat(limit() ? ['live', 'party'] : []);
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
          onClick={() => (page === name ? focusDefault() : nav.root(name))}
        >
          <Icon name={icon} />
          <span>{t(`nav_${name}`)}</span>
        </a>
      ))}
    </div>
  );
};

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
        const content = closed ? <Blocked key={r.key} age={null} /> : Page ? <Page key={r.key} {...r.props} /> : <Browse key={r.key} page={r.name} />;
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
      .then(() => account.sync())
      .catch(() => {});
});
// Ce qu'un autre appareil change pendant que la télé reste allumée.
setInterval(() => document.hidden || account.sync().catch(() => {}), 5 * 60000);
render(<App />, document.getElementById('app')!);
