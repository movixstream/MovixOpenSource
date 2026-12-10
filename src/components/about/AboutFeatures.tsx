import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Plus } from 'lucide-react';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { ABOUT_CONTAINER } from './aboutLayout';

// « Plus qu'un lecteur » : une fiche épinglée à gauche, des réglages à droite.
// Chaque réglage change la fiche tout de suite, comme dans le vrai site.

const INTERSTELLAR_ID = '157336';

const PROFILES = [
  { key: 'lea', letter: 'L', resume: '1 h 12' },
  { key: 'tom', letter: 'T', resume: '23 min' },
  { key: 'kids', letter: 'E', resume: null },
] as const;

type ProfileKey = (typeof PROFILES)[number]['key'];
type Language = 'VF' | 'VOSTFR';

function Segmented<T extends string>({ name, label, value, options, onChange }: {
  name: string;
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-0.5 rounded-full bg-[#1f1f1f] p-1">
      {options.map((option) => (
        <label key={option.value} className="relative">
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
            className="peer absolute inset-0 cursor-pointer opacity-0"
          />
          <span className="block rounded-full px-4 py-2.5 text-[15px] text-zinc-400 transition-colors peer-checked:bg-white peer-checked:text-black peer-focus-visible:ring-2 peer-focus-visible:ring-white">
            {option.label}
          </span>
        </label>
      ))}
    </div>
  );
}

const Block: React.FC<{ title: string; text: string; first?: boolean; children: React.ReactNode }> = ({ title, text, first, children }) => (
  <div className={`max-w-[44ch] ${first ? 'pt-12' : 'pt-14 md:pt-[22vh]'}`}>
    <h3 className="text-2xl font-bold leading-tight tracking-tight lg:text-[32px]">{title}</h3>
    <p className="mt-2.5 text-zinc-400">{text}</p>
    <div className="mt-[18px]">{children}</div>
  </div>
);

const AboutFeatures: React.FC<{ backdropUrl: string | null }> = ({ backdropUrl }) => {
  const { t } = useTranslation();
  const [party, setParty] = useState(false);
  const [inList, setInList] = useState(false);
  const [profileKey, setProfileKey] = useState<ProfileKey>('lea');
  const [language, setLanguage] = useState<Language>('VF');
  const profile = PROFILES.find((entry) => entry.key === profileKey) ?? PROFILES[0];
  const profileName = t(`whatIsMovix.features.profiles.names.${profile.key}`);

  const card = (
    <div className="w-full max-w-[400px] overflow-hidden rounded-2xl bg-black text-sm text-white">
      {backdropUrl
        ? <img src={backdropUrl} alt="" width={780} height={439} loading="lazy" decoding="async" className="aspect-[16/6] w-full object-cover md:aspect-video" />
        : <div className="aspect-[16/6] w-full bg-[#0b1020] md:aspect-video" />}
      <div className="p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[22px] font-bold tracking-tight">Interstellar</h3>
          <span className="grid h-7 w-7 flex-none place-items-center rounded-full bg-red-600 text-xs font-bold">{profile.letter}</span>
        </div>
        <p className="mt-1 text-[13px] text-zinc-400">{t('whatIsMovix.features.card.meta')}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-[#262626] px-2.5 py-1 text-[13px]">{language}</span>
          <span className="rounded-full bg-[#262626] px-2.5 py-1 text-[13px]">2160p</span>
          {party && (
            <span className="rounded-full bg-emerald-900 px-2.5 py-1 text-[13px] text-emerald-200">
              {t('whatIsMovix.features.card.party', { count: 4 })}
            </span>
          )}
        </div>
        <p className="mt-3 text-[13px]">
          {profile.resume
            ? t('whatIsMovix.features.card.resume', { name: profileName, time: profile.resume })
            : t('whatIsMovix.features.card.start', { name: profileName })}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Link
            to={`/watch/movie/${INTERSTELLAR_ID}`}
            className="inline-flex h-[38px] items-center rounded-full bg-red-600 px-4 text-sm font-semibold transition-colors hover:bg-red-700"
          >
            {t('whatIsMovix.radar.watch')}
          </Link>
          <span
            className={`inline-flex h-[38px] items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors ${
              inList ? 'bg-white text-black' : 'border border-white/15'
            }`}
          >
            {inList ? <Check className="h-4 w-4" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
            {inList ? t('whatIsMovix.features.list.cardIn') : t('whatIsMovix.features.list.cardAdd')}
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <section id="fonctions" className="scroll-mt-24 py-20 md:py-28">
      <div className={`${ABOUT_CONTAINER} grid md:grid-cols-2 md:gap-x-12 lg:gap-x-20`}>
        {/* Téléphone : la fiche reste en haut de l'écran pendant que les réglages
            défilent dessous (le fond noir couvre les marges). Écran large : la
            fiche reste épinglée à gauche, le long des réglages. */}
        <div className="sticky top-16 z-10 -mx-6 bg-black px-6 py-3 sm:-mx-10 sm:px-10 md:static md:mx-0 md:bg-transparent md:p-0">
          <div className="grid h-[44svh] place-items-start justify-center overflow-hidden rounded-2xl bg-zinc-100 p-4 md:sticky md:top-24 md:h-[calc(100svh-8rem)] md:max-h-[760px] md:place-items-center md:p-6">
            {card}
          </div>
        </div>

        <div className="pt-10 md:pb-[18vh] md:pt-0">
          <h2 className="text-3xl font-bold leading-tight tracking-tight sm:text-4xl lg:text-[44px]">{t('whatIsMovix.features.title')}</h2>

          <Block first title={t('whatIsMovix.features.party.title')} text={t('whatIsMovix.features.party.text')}>
            <label className="inline-flex cursor-pointer items-center gap-3 text-base">
              <input
                type="checkbox"
                checked={party}
                onChange={(event) => setParty(event.target.checked)}
                className="peer sr-only"
              />
              <span className="relative h-[30px] w-[52px] rounded-full bg-[#262626] transition-colors peer-checked:bg-emerald-500 peer-focus-visible:ring-2 peer-focus-visible:ring-white after:absolute after:left-1 after:top-1 after:h-[22px] after:w-[22px] after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-[22px]" />
              {t('whatIsMovix.features.party.control')}
            </label>
          </Block>

          <Block title={t('whatIsMovix.features.list.title')} text={t('whatIsMovix.features.list.text')}>
            <button
              type="button"
              aria-pressed={inList}
              onClick={() => setInList((value) => !value)}
              className="h-11 rounded-full border border-white/15 px-[18px] text-[15px] font-medium transition-colors hover:bg-white/10 active:scale-[0.97]"
            >
              {inList ? t('whatIsMovix.features.list.remove') : t('whatIsMovix.features.list.add')}
            </button>
          </Block>

          <Block title={t('whatIsMovix.features.profiles.title')} text={t('whatIsMovix.features.profiles.text')}>
            <Segmented
              name="about-profile"
              label={t('whatIsMovix.features.profiles.label')}
              value={profileKey}
              onChange={setProfileKey}
              options={PROFILES.map((entry) => ({ value: entry.key, label: t(`whatIsMovix.features.profiles.names.${entry.key}`) }))}
            />
          </Block>

          <Block title={t('whatIsMovix.features.language.title')} text={t('whatIsMovix.features.language.text')}>
            <Segmented<Language>
              name="about-language"
              label={t('whatIsMovix.features.language.label')}
              value={language}
              onChange={setLanguage}
              options={[{ value: 'VF', label: 'VF' }, { value: 'VOSTFR', label: 'VOSTFR' }]}
            />
          </Block>
        </div>
      </div>
    </section>
  );
};

export default AboutFeatures;
