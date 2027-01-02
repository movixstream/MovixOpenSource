import { useEffect, useState } from 'preact/hooks';
import { ZONE_COLORS } from '../../../../src/components/cinegraph/zones';
import { CineMap, MapEntity, MapItem, MapZone, ZoneKind } from '../../../../src/services/cineGraph/types';
import { limit } from '../lib/age';
import { aboutOf, Center, chipOf, cineMap, cineSearch, cineTrending, Hit, titleOf, trail, whyOf } from '../lib/cinegraph';
import { failure, stars, t } from '../lib/i18n';
import * as nav from '../lib/nav';
import { bgImage, Brackets, Button, F, Field, Icon, IconButton, Message, Spinner, useFirstCard, useLoad } from '../ui/parts';
import { Badge } from './browse';

const ICONS: Record<ZoneKind, string> = { team: 'people', saga: 'layers', director: 'clapper', cast: 'masks', mood: 'spark', roles: 'masks', crew: 'clapper', partners: 'people', directors: 'camera' };
/** Chemin TMDB d'une image complète. */
const pathOf = (img?: string) => (img ? img.replace(/^.*\/t\/p\/\w+/, '') : null);
const centerOf = (e: MapEntity): Center => ({ type: e.type, id: e.tmdbId, title: e.title });
const openMap = (center: Center) => nav.open('cinemap', { center });
const openPage = (e: MapEntity) => (e.type === 'person' ? nav.open('person', { id: e.tmdbId, name: e.title, photo: pathOf(e.img) }) : nav.open('details', { type: e.type, id: e.tmdbId }));

/** Bouton de la fiche d'un titre ou d'un artiste vers sa carte ; un profil limité ne l'a pas. */
export const CineButton = ({ center }: { center: Center }) => (limit() ? null : <IconButton icon="graph" label={t('cinegraph_title')} onOk={() => openMap(center)} />);

const Picture = ({ e }: { e: { type: string; title: string; img?: string } }) =>
  e.type === 'person' ? (
    <div class="ph" style={bgImage(e.img || '')}>
      {!e.img && e.title.split(' ').map((w) => w.charAt(0).toUpperCase()).slice(0, 2).join('')}
    </div>
  ) : (
    <div class="im" style={bgImage(e.img || '')} />
  );
/** Affiche ou portrait, nom, et la raison dans la couleur de sa zone. */
const Card = ({ e, sub, color, auto, onOk, onFocus }: { e: { type: string; title: string; img?: string }; sub: string; color?: string; auto?: boolean; onOk: () => void; onFocus?: () => void }) => (
  <div class="cg">
    {e.type === 'person' ? (
      <F class="cast" auto={auto} onOk={onOk} onFocus={onFocus}>
        <div class="fw">
          <Picture e={e} />
          <Brackets />
        </div>
      </F>
    ) : (
      <F class="card post" auto={auto} onOk={onOk} onFocus={onFocus}>
        <div class="fw">
          <Picture e={e} />
          <Brackets />
        </div>
      </F>
    )}
    <div class="ct clamp two">{e.title}</div>
    <div class="cs clamp two" style={color ? { color } : {}}>
      {sub}
    </div>
  </div>
);

/** Choix du point de départ. */
export function CineGraphScreen() {
  const [query, setQuery] = useState('');
  const [typed, setTyped] = useState('');
  useEffect(() => {
    const text = query.trim().length < 2 ? '' : query.trim();
    const timer = setTimeout(() => setTyped(text), text ? 350 : 0);
    return () => clearTimeout(timer);
  }, [query]);
  const l = useLoad<Hit[]>(() => (typed ? cineSearch(typed) : cineTrending()), [typed]);
  useFirstCard(!!l.value);
  return (
    <div class="scroll sub" data-sy>
      <h1 class="tt">{t('cinegraph_title')}</h1>
      <p class="body">{t('cinegraph_hint')}</p>
      <Field value={query} hint={t('cinegraph_search')} onInput={setQuery} />
      {!typed && <h2>{t('cinegraph_trending')}</h2>}
      {!l.value && !l.error && <Spinner />}
      {l.error && <Message title={t('catalog_error')} body={failure()} action={t('action_retry')} onOk={l.retry} />}
      {l.value && !l.value.length && <p class="body none">{t('cinegraph_none')}</p>}
      <div class="grid">
        {(l.value || []).map((h, n) => (
          <Card key={`${h.type}-${h.id}`} e={h} sub={h.sub} auto={!typed && n === 0} onOk={() => openMap(h)} />
        ))}
      </div>
    </div>
  );
}

const Meta = ({ e, genres = [] }: { e: MapEntity; genres?: string[] }) => (
  <div class="line mt">
    {e.type === 'person' ? <span class="badge">{t('cinegraph_artist')}</span> : <Badge type={e.type} />}
    {e.year && <span>{e.year}</span>}
    {!!e.rating && <span class="light">{stars(e.rating)}</span>}
    {genres.length > 0 && <span class="cut">{genres.slice(0, 2).join(', ')}</span>}
  </div>
);

/** Une raison, à sa couleur ; le lien précis de la vignette choisie remplace la description. */
const Zone = ({ zone, map }: { zone: MapZone; map: CineMap }) => {
  const [on, setOn] = useState<MapItem | null>(null);
  return (
    <div class="cgz" style={{ color: ZONE_COLORS[zone.kind] }} data-block>
      <h2>
        <Icon name={ICONS[zone.kind]} />
        {titleOf(zone, map)}
      </h2>
      <div class="mt cut">{on ? whyOf(on, map)[0] : aboutOf(zone, map)}</div>
      <div class="strip" data-row data-pin data-sx="168" onBlurCapture={() => setOn(null)}>
        {zone.items.map((key) => (
          <Card
            key={key}
            e={map.items[key]}
            sub={chipOf(map.items[key])}
            color={ZONE_COLORS[zone.kind]}
            onFocus={() => setTimeout(() => setOn(map.items[key]), 0)}
            onOk={() => nav.open('cinewhy', { map, start: key })}
          />
        ))}
      </div>
    </div>
  );
};
/** Un titre ou un artiste au centre, et ce qui lui est lié : une rangée par raison. */
export function CineMapScreen({ center }: { center: Center }) {
  const [steps] = useState(trail);
  const l = useLoad(() => cineMap(center), [center.type, center.id]);
  const map = l.value;
  if (l.error)
    return (
      <Message title={t('cinegraph_error')} body={failure()} action={t('action_retry')} onOk={l.retry} />
    );
  if (!map)
    return (
      <div>
        <Spinner />
        <div class="center mt" style={{ top: '180px' }}>{t('cinegraph_loading')}</div>
      </div>
    );
  const back = map.root.backdrop;
  return (
    <div class="scroll" data-sy="row" data-off="200">
      {back && <div class="dbg" style={bgImage(back)} />}
      <div class="cgt" data-block>
        <Picture e={map.root} />
        <div class="in">
          <div class="mts red cut">{steps.length > 1 ? steps.join('  ›  ') : t('cinegraph_title')}</div>
          <h1 class="tt clamp two">{map.root.title}</h1>
          <Meta e={map.root} genres={map.root.genres} />
          <div class="btns" data-row>
            <Button auto label={t(map.root.type === 'person' ? 'cinegraph_open_person' : 'cinegraph_open_title')} onOk={() => openPage(map.root)} />
          </div>
        </div>
      </div>
      {!map.zones.length && <p class="body say2">{t('cinegraph_emptyMap', map.root.title)}</p>}
      {map.zones.map((z) => (
        <Zone key={z.kind} zone={z} map={map} />
      ))}
      <div style={{ height: '96px' }} />
    </div>
  );
}

/** « Pourquoi c'est là ? » : le lien en image, puis en phrases. */
export function CineWhyScreen({ map, start }: { map: CineMap; start: string }) {
  const [key, setKey] = useState(start);
  const item = map.items[key];
  const reason = item.reasons[0];
  const color = ZONE_COLORS[item.zone];
  const people = reason.type === 'sameDirector' || reason.type === 'sharedCast' ? reason.people.slice(0, 4) : [];
  const works = reason.type === 'together' ? reason.works.slice(0, 4) : [];
  const word = people.length ? people.map((p) => p.name).join(', ')
    : works.length ? ''
      : reason.type === 'plays' ? reason.character || chipOf(item)
        : reason.type === 'themes' ? reason.keywords[0] || reason.genres[0] : chipOf(item);
  return (
    <div class="scroll" data-sy="row" data-off="200" key={key}>
      <div class="cgw">
        <div data-block>
          <div class="mts" style={{ color }}>{t('cinegraph_why_title')}</div>
          <h1 class="tt clamp two">{item.title}</h1>
          <Meta e={item} />
          <div class="cgl" style={{ color }}>
            <Picture e={map.root} />
            <i />
            <div class="by">
              {(people.length > 0 || works.length > 0) && (
                <div>
                  {people.map((p) => <Picture key={p.id} e={{ type: 'person', title: p.name, img: p.img }} />)}
                  {works.map((w) => <Picture key={w.key} e={w} />)}
                </div>
              )}
              {word && <p class="clamp two">{word}</p>}
            </div>
            <i />
            <Picture e={item} />
          </div>
          {whyOf(item, map).map((text) => (
            <div class="cgr" key={text}>
              <i style={{ background: color }} />
              <span>{text}</span>
            </div>
          ))}
          {item.overview && <p class="body clamp three">{item.overview}</p>}
          <div class="btns" data-row>
            <Button auto label={t('cinegraph_explore')} onOk={() => (nav.close(), openMap(centerOf(item)))} />
            <Button label={t(item.type === 'person' ? 'cinegraph_open_person' : 'cinegraph_open_title')} onOk={() => (nav.close(), openPage(item))} />
          </div>
        </div>
        {item.related.length > 0 && (
          <div class="row" data-block>
            <div class="rh">
              <h2>{t('cinegraph_why_alsoInMap')}</h2>
            </div>
            <div class="strip" data-row data-pin data-sx="168">
              {item.related.map((k) => (
                <Card key={k} e={map.items[k]} sub={chipOf(map.items[k])} color={ZONE_COLORS[map.items[k].zone]} onOk={() => setKey(k)} />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
