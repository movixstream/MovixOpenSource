import { useEffect, useState } from 'preact/hooks';
import { t, uiLang } from '../lib/i18n';
import * as nav from '../lib/nav';
import { available, check, later } from '../lib/update';
import { Button } from '../ui/parts';
import wordmark from '../ui/wordmark.svg';
import { qr } from './account';

/** Avis d'une nouvelle version, comme sur Apple TV : notes et page d'installation. */
export function UpdateScreen() {
  const [m] = useState(available);
  // « Retour » vaut « Plus tard ».
  useEffect(() => later, []);
  if (!m) return null;
  return (
    <div class="scroll link">
      <div class="lk">
        <img class="lg" src={wordmark} />
        <h1 class="tt">{t('update_available', m.versionName)}</h1>
        <p class="body light" style={{ marginTop: '48px' }}>{m.notes[uiLang()]}</p>
        <p class="body" style={{ marginTop: '28px' }}>{t('update_page_how')}</p>
      </div>
      <div class="qrs">
        <div class="qr" dangerouslySetInnerHTML={{ __html: qr(m.installUrl) }} />
        <div class="mt">{t('update_page')}</div>
        <div class="btns" data-row>
          <Button auto label={t('update_later')} onOk={() => nav.close()} />
        </div>
      </div>
    </div>
  );
}

/** Paramètres > Mise à jour. */
export function UpdateRow() {
  const [state, setState] = useState<'' | 'checking' | 'up_to_date' | 'err_network'>('');
  const m = available();
  const search = () => {
    if (state === 'checking') return;
    setState('checking');
    check().then(() => setState('up_to_date'), () => setState('err_network'));
  };
  const note = state === 'err_network' ? t('update_err_network') : m ? t('update_available', m.versionName) : state === 'up_to_date' ? t('update_up_to_date') : '';
  return (
    <div style={{ marginTop: '24px' }}>
      <div class="btns" data-row>
        <Button label={t(state === 'checking' ? 'update_checking' : 'update_check')} onOk={search} />
        {m && <Button label={t('update_show')} onOk={() => nav.open('update')} />}
      </div>
      {note && <p class={state === 'err_network' ? 'body err' : 'body light'} style={{ marginTop: '20px' }}>{note}</p>}
    </div>
  );
}
