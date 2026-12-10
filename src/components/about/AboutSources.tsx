import React from 'react';
import { Trans, useTranslation } from 'react-i18next';
import HintTip from './HintTip';
import { ABOUT_CONTAINER } from './aboutLayout';

// La liste des sources de la page « C'est quoi Movix ? », rangée par statut.
// Les sites retirés restent affichés, barrés, avec la raison derrière « ? ».
// Tout tient dans une colonne centrée, et chaque ligne suit la même grille :
// les valeurs et les étiquettes tombent sur le même bord droit.

type Kind = 'moviesSeries' | 'anime' | 'asianDramas' | 'replay' | 'liveTv';

interface ActiveSource {
  name: string;
  color: string;
  kind: Kind;
  /** Badge affiché à côté du nom. */
  tag?: 'soonArchived';
}

const ACTIVE_SOURCES: ActiveSource[] = [
  { name: 'FStream', color: '#06b6d4', kind: 'moviesSeries' },
  { name: 'French-Stream', color: '#e11d48', kind: 'moviesSeries' },
  { name: 'Wiflix', color: '#f97316', kind: 'moviesSeries' },
  { name: 'Coflix', color: '#3b82f6', kind: 'moviesSeries' },
  { name: 'SwiftFlow', color: '#0ea5e9', kind: 'moviesSeries' },
  { name: 'Frembed', color: '#84cc16', kind: 'moviesSeries' },
  { name: 'Purstream', color: '#d946ef', kind: 'moviesSeries' },
  { name: 'Anime-Sama', color: '#ec4899', kind: 'anime' },
  { name: 'VoirDrama', color: '#facc15', kind: 'asianDramas' },
  { name: 'KissKH', color: '#f43f5e', kind: 'asianDramas' },
  { name: 'France.tv', color: '#14b8a6', kind: 'replay', tag: 'soonArchived' },
  { name: 'Northlive', color: '#f59e0b', kind: 'liveTv' },
  { name: 'Vavoo', color: '#10b981', kind: 'liveTv' },
];

// Sites qui ont mis des protections : on a arrêté de les interroger.
const STOPPED_SOURCES = ['Cpasmal', '1jour1film'];
// Liens tirés de la base de données de DarkiWorld qui a fuité.
const ARCHIVED_SOURCES = ['DarkiWorld'];

/** Grille de toutes les lignes : pastille, nom, valeur, bouton « ? » (vide hors sites retirés). */
const ROW_GRID = 'grid grid-cols-[16px_minmax(6rem,1fr)_auto_28px] items-center gap-x-2.5';

const Group: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="mt-10">
    <h3 className="mb-1.5 text-base font-medium text-zinc-400">{title}</h3>
    <ul>{children}</ul>
  </div>
);

const Tag: React.FC<{ children: React.ReactNode; strong?: boolean }> = ({ children, strong }) => (
  <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] ${strong ? 'bg-zinc-800 text-zinc-200' : 'bg-[#1f1f1f] text-zinc-400'}`}>
    {children}
  </span>
);

const RetiredRow: React.FC<{ name: string; tag: string; archived?: boolean; children: React.ReactNode }> = ({ name, tag, archived, children }) => (
  <li>
    <details className="group/row">
      <summary className={`${ROW_GRID} min-h-[44px] cursor-pointer list-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-white [&::-webkit-details-marker]:hidden`}>
        <span className="h-3 w-3 justify-self-center rounded-full border-2 border-zinc-600" />
        <span className="truncate text-base font-medium text-zinc-400 line-through decoration-zinc-600">{name}</span>
        <Tag strong={archived}>{tag}</Tag>
        <span
          aria-hidden="true"
          className="grid h-7 w-7 place-items-center rounded-full bg-[#262626] text-sm font-bold transition-[background-color,transform] duration-150 group-hover/row:bg-[#333] group-open/row:rotate-12 group-open/row:bg-red-600"
        >
          ?
        </span>
      </summary>
      <p className="relative mb-2.5 ml-[26px] mt-0.5 max-w-[34em] rounded-xl bg-[#1f1f1f] px-3.5 py-3 text-[15px] leading-relaxed">
        {children}
      </p>
    </details>
  </li>
);

const AboutSources: React.FC = () => {
  const { t } = useTranslation();
  const stats = [
    { key: 'active', value: ACTIVE_SOURCES.length, red: false },
    { key: 'ours', value: 1, red: true },
    { key: 'retired', value: STOPPED_SOURCES.length + ARCHIVED_SOURCES.length, red: false },
  ] as const;

  return (
    <section id="sources" className="scroll-mt-24 bg-[#111] py-20 md:py-28 lg:py-36">
      <div className={ABOUT_CONTAINER}>
        <div className="mx-auto max-w-[680px]">
          <h2 className="text-3xl font-bold leading-tight tracking-tight sm:text-4xl lg:text-[44px]">{t('whatIsMovix.sources.title')}</h2>
          <p className="mt-3.5 text-zinc-400">{t('whatIsMovix.sources.intro')}</p>

          <ul className="mt-10 grid grid-cols-3 gap-4 sm:gap-6" aria-label={t('whatIsMovix.sources.statsLabel')}>
            {stats.map((stat) => (
              <li key={stat.key}>
                <b className={`block text-5xl font-extrabold leading-none tracking-[-0.04em] tabular-nums sm:text-6xl ${stat.red ? 'text-red-600' : ''}`}>
                  {stat.value}
                </b>
                <span className="mt-2 block text-sm text-zinc-400 sm:text-[15px]">{t(`whatIsMovix.sources.stats.${stat.key}`)}</span>
              </li>
            ))}
          </ul>

          <Group title={t('whatIsMovix.sources.groups.ours')}>
            <li className={`${ROW_GRID} min-h-[44px]`}>
              <span className="h-3.5 w-3.5 justify-self-center rounded-full bg-red-600" />
              <span className="truncate text-xl font-bold">Vodix</span>
              <span className="text-right text-sm text-zinc-400">{t('whatIsMovix.sources.kinds.vodix')}</span>
            </li>
          </Group>

          <Group title={t('whatIsMovix.sources.groups.active')}>
            {ACTIVE_SOURCES.map((source) => (
              <li key={source.name} className={`${ROW_GRID} min-h-[40px]`}>
                <span className="h-3 w-3 justify-self-center rounded-full" style={{ backgroundColor: source.color }} />
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-base font-medium">{source.name}</span>
                  {source.tag && <Tag>{t(`whatIsMovix.sources.tags.${source.tag}`)}</Tag>}
                </span>
                <span className="text-right text-sm text-zinc-400">{t(`whatIsMovix.sources.kinds.${source.kind}`)}</span>
              </li>
            ))}
          </Group>

          <Group title={t('whatIsMovix.sources.groups.stopped')}>
            {STOPPED_SOURCES.map((name) => (
              <RetiredRow key={name} name={name} tag={t('whatIsMovix.sources.tags.stopped')}>
                <Trans
                  i18nKey="whatIsMovix.sources.why.stopped"
                  components={{ tip: <HintTip tip={t('whatIsMovix.sources.why.scrapeTip')} /> }}
                />
              </RetiredRow>
            ))}
          </Group>

          <Group title={t('whatIsMovix.sources.groups.archive')}>
            {ARCHIVED_SOURCES.map((name) => (
              <RetiredRow key={name} name={name} tag={t('whatIsMovix.sources.tags.archive')} archived>
                {t('whatIsMovix.sources.why.archive')}
              </RetiredRow>
            ))}
          </Group>

          <p className="mt-12 text-sm text-zinc-500">{t('whatIsMovix.sources.updated')}</p>
        </div>
      </div>
    </section>
  );
};

export default AboutSources;
