import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { ABOUT_CONTAINER } from './aboutLayout';

// Fin de la page « C'est quoi Movix ? » : la recherche déjà ouverte sur un
// fond rouge. Le pied de page du site vient juste après : rien à rajouter.

const AboutClosing: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const value = query.trim();
    navigate(value ? `/search?q=${encodeURIComponent(value)}` : '/search');
  };

  return (
    <section className="bg-red-600">
      <div className={`${ABOUT_CONTAINER} grid items-center gap-10 py-16 md:grid-cols-2 md:gap-12 md:py-24`}>
        <div>
          <p className="text-[clamp(48px,6vw,88px)] font-extrabold leading-[0.92] tracking-[-0.045em]">
            {t('whatIsMovix.cta.line1')}
            <br />
            {t('whatIsMovix.cta.line2')}
          </p>
          <p className="mt-5 max-w-[26em] text-[17px]">{t('whatIsMovix.cta.text')}</p>
          <p className="mt-3 max-w-[26em] text-[15px]">
            {t('whatIsMovix.cta.vip')}{' '}
            <Link
              to="/vip"
              className="font-semibold underline decoration-white/50 underline-offset-[3px] transition-colors hover:decoration-white"
            >
              {t('whatIsMovix.cta.vipLink')}
            </Link>
          </p>
        </div>

        <form
          onSubmit={submit}
          className="w-full max-w-[440px] rounded-2xl bg-black p-[22px] shadow-[0_30px_60px_-20px_rgba(0,0,0,0.55)] md:justify-self-end"
        >
          <label htmlFor="about-search" className="text-lg font-semibold">{t('whatIsMovix.cta.dialogTitle')}</label>
          <input
            id="about-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('whatIsMovix.cta.placeholder')}
            className="mt-3.5 h-12 w-full rounded-[10px] border border-white/15 bg-[#141414] px-3.5 text-base text-white outline-none placeholder:text-zinc-500 focus:border-white/40"
          />
          <button
            type="submit"
            className="mt-4 h-[52px] w-full rounded-[14px] bg-red-600 text-base font-semibold text-white transition-[background-color,transform] duration-150 [transition-timing-function:cubic-bezier(0.23,1,0.32,1)] hover:bg-red-700 active:scale-[0.98]"
          >
            {t('whatIsMovix.cta.submit')}
          </button>
        </form>
      </div>
    </section>
  );
};

export default AboutClosing;
