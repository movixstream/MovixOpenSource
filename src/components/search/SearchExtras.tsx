import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { stripSagaSuffix } from '@/utils/sagaInfo';
import type { SearchExtrasResult } from '@/hooks/useSearchExtras';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { posterFallback } from '@/utils/posterFallback';
import { personJob } from '@/utils/searchExtras';

const LINK = 'block rounded-[14px] outline-none transition-opacity duration-200 hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white motion-reduce:transition-none';

function Row({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="mb-3 text-xl font-bold text-white">{title}</h2>
      <ul className="-m-1.5 flex gap-3 overflow-x-auto p-1.5 md:gap-4">{children}</ul>
    </section>
  );
}

/** Sagas puis personnes trouvées, au-dessus des titres. */
export function SearchExtras({ sagas, people }: SearchExtrasResult) {
  const { t } = useTranslation();
  return (
    <>
      {sagas.length > 0 && (
        <Row title={t('nav.collections')}>
          {sagas.map((saga) => (
            <li key={saga.id} className="w-32 flex-none md:w-40">
              <Link to={`/collection/${saga.id}`} className={LINK}>
                <img
                  src={`https://image.tmdb.org/t/p/w342${saga.poster_path}`}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="aspect-[2/3] w-full rounded-[14px] bg-gray-900 object-cover"
                  onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = posterFallback(stripSagaSuffix(saga.name)); }}
                />
                <b className="mt-2 line-clamp-2 text-sm font-semibold text-white">{stripSagaSuffix(saga.name)}</b>
              </Link>
            </li>
          ))}
        </Row>
      )}
      {people.length > 0 && (
        <Row title={t('search.people')}>
          {people.map((person) => {
            const job = personJob(person);
            return (
              <li key={person.id} className="w-24 flex-none text-center md:w-28">
                <Link to={`/person/${person.id}`} className={LINK}>
                  {/* Sans portrait : le rond reste, le nom est écrit dessous. */}
                  <span className="block aspect-square overflow-hidden rounded-full bg-gray-900">
                    <img
                      src={`https://image.tmdb.org/t/p/w185${person.profile_path}`}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover"
                      onError={(e) => { e.currentTarget.hidden = true; }}
                    />
                  </span>
                  <b className="mt-2 line-clamp-2 text-sm font-semibold text-white">{person.name}</b>
                  {job && <span className="block text-xs text-white/60">{t(`search.jobs.${job}`)}</span>}
                </Link>
              </li>
            );
          })}
        </Row>
      )}
    </>
  );
}
