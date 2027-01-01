import qrcode from 'qrcode-generator';
import { useEffect, useState } from 'preact/hooks';
import * as account from '../lib/account';
import { t } from '../lib/i18n';
import * as nav from '../lib/nav';
import { Button, Spinner } from '../ui/parts';
import wordmark from '../ui/wordmark.svg';

export function qr(text: string): string {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path d="${d}" fill="#0a0a0a"/></svg>`;
}

/** Code à entrer sur le téléphone ; un nouveau est demandé quand il expire. */
export function LinkScreen() {
  const [link, setLink] = useState<account.Link | null>(null);
  const [error, setError] = useState(false);
  const [left, setLeft] = useState(0);
  const leave = () => {
    nav.close();
    nav.refresh();
  };
  useEffect(() => {
    let alive = true;
    let cur: account.Link | null = null;
    let end = 0;
    let next = 0;
    let busy = false;
    let wait = 0;
    const step = async () => {
      if (cur) setLeft(Math.max(0, Math.round((end - Date.now()) / 1000)));
      if (busy || Date.now() < next) return;
      busy = true;
      try {
        if (!cur || Date.now() > end) {
          // L'ancien code ne marche plus : il s'efface pendant la demande.
          cur = null;
          if (alive) setLink(null);
          cur = await account.startLink();
          end = Date.now() + cur.expiresIn * 1000;
          wait = Math.max(3, cur.interval) * 1000;
          if (alive) {
            setLink(cur);
            setError(false);
          }
        } else {
          const status = await account.pollLink(cur.deviceCode);
          if (status === 'approved' && alive) return leave();
          if (status === 'slow_down') wait += 5000;
          if (status === 'expired') cur = null;
        }
        next = Date.now() + (cur ? wait : 0);
      } catch (e) {
        // Coupure pendant l'attente : le code vaut toujours, rien à dire.
        if (alive && !cur) setError(true);
        next = Date.now() + (cur ? wait : 10000);
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(step, 1000);
    step();
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  return (
    <div class="scroll link">
      <div class="lk">
        <img class="lg" src={wordmark} />
        <h1 class="tt">{t('link_title')}</h1>
        <ol>
          <li>
            <span>1</span>
            <div>
              {t('link_step1_before')}
              <b>{link ? link.verificationUrl.replace(/^https?:\/\//, '').replace(/\?.*$/, '') : '…'}</b>
              {t('link_step1_after')}
            </div>
          </li>
          <li>
            <span>2</span>
            <div>{t('link_step2')}</div>
          </li>
        </ol>
        <div class="code">
          {(link ? link.userCode.split('') : ['', '', '', '', '']).map((c, i) => (
            <span key={i}>{c}</span>
          ))}
        </div>
        <div class={error ? 'body err' : 'mt'}>{error ? t('link_network') : link ? t('link_expires', Math.floor(left / 60), left % 60) : t('link_loading')}</div>
      </div>
      <div class="qrs">
        {link ? <div class="qr" key="qr" dangerouslySetInnerHTML={{ __html: qr(link.verificationUrl) }} /> : <div class="qr soon" key="soon"><Spinner /></div>}
        <div class="mt">{t('link_scan')}</div>
        <div class="btns" data-row>
          <Button label={t('link_use_vip')} onOk={() => nav.root('settings')} />
          <Button auto label={t('link_later')} onOk={leave} />
        </div>
      </div>
    </div>
  );
}
