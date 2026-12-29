import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CONTRIBUTORS_URL, fetchContributors, type Contributor } from '@/services/githubContributors';
import { ABOUT_CONTAINER } from './aboutLayout';

// Les contributeurs, présentés comme un générique de fin : le travail à
// gauche, le nom à droite, de part et d'autre d'un axe central.

const AboutContributors: React.FC = () => {
  const { t, i18n } = useTranslation();
  const sectionRef = useRef<HTMLElement>(null);
  const [people, setPeople] = useState<Contributor[] | null>(null);

  // GitHub n'est appelé que si on descend jusqu'ici.
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return undefined;
    const controller = new AbortController();
    const load = () => {
      void fetchContributors(controller.signal).then((list) => {
        if (!controller.signal.aborted) setPeople(list);
      });
    };
    if (typeof IntersectionObserver === 'undefined') {
      load();
      return () => controller.abort();
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      load();
    }, { rootMargin: '600px' });
    observer.observe(section);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, []);

  const number = new Intl.NumberFormat(i18n.language);

  return (
    <section ref={sectionRef} id="contributeurs" className="scroll-mt-24 py-24 md:py-32">
      <div className={ABOUT_CONTAINER}>
        <div className="mx-auto max-w-[34em] text-center">
          <h2 className="text-3xl font-bold leading-tight tracking-tight sm:text-4xl lg:text-[44px]">{t('whatIsMovix.credits.title')}</h2>
          <p className="mt-4 text-[17px] text-zinc-400">{t('whatIsMovix.credits.text')}</p>
        </div>

        {/* Place réservée pendant le chargement : la fin de page ne saute pas. */}
        <ul className={`mt-14 ${people === null ? 'min-h-[480px]' : ''}`} aria-busy={people === null}>
          {people?.map((person) => (
            <li key={person.login}>
              <a
                href={person.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group grid grid-cols-2 items-center gap-x-5 rounded-lg py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-white sm:gap-x-8"
              >
                <span className="text-right text-[15px] tabular-nums text-zinc-400 sm:text-[17px]">
                  {t('whatIsMovix.credits.commits', { count: person.commits, formatted: number.format(person.commits) })}
                </span>
                <span className="flex min-w-0 items-center gap-3">
                  <img src={person.avatar} alt="" width={36} height={36} loading="lazy" decoding="async" className="h-9 w-9 flex-none rounded-full bg-zinc-800" />
                  <span className="min-w-0 break-words text-lg font-semibold tracking-tight underline decoration-transparent underline-offset-4 transition-colors group-hover:decoration-white sm:text-[22px]">
                    {person.login}
                  </span>
                </span>
              </a>
            </li>
          ))}
        </ul>

        <p className="mt-10 text-center text-[15px] text-zinc-400">
          {people?.length === 0 && <>{t('whatIsMovix.credits.unavailable')}{' '}</>}
          <a
            href={CONTRIBUTORS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-white underline decoration-white/30 underline-offset-[3px] transition-colors hover:decoration-white"
          >
            {t('whatIsMovix.credits.link')}
          </a>
        </p>
      </div>
    </section>
  );
};

export default AboutContributors;
