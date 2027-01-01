import { useState } from 'preact/hooks';
import { wantsCode } from '../lib/account';
import { t } from '../lib/i18n';
import * as nav from '../lib/nav';
import * as parental from '../lib/parental';
import { F, Icon } from '../ui/parts';

type Then = (code?: string) => void;
/** Exécute [then], après le code si [guarded] ; [why] dit pourquoi. Le code donné lui est passé : le serveur le redemande. */
export const withCode = (guarded: boolean, then: Then, why = 'parental_enter') => (guarded ? nav.open('code', { then, why }) : then());

/** Le serveur a refusé faute de code : le demander, puis recommencer avec. `false` : autre erreur. */
export function retryWithCode(e: any, again: Then): boolean {
  if (!wantsCode(e)) return false;
  parental.noteAccountCode(true);
  withCode(true, again);
  return true;
}
export const PROBLEMS = { wrong: 'parental_wrong', wait: 'parental_wait', offline: 'profiles_network' };

/** Pavé de chiffres : le code part tout seul au quatrième. [create] : en choisir un, saisi deux fois, [current] étant l'actuel. Retour annule. */
export function CodeScreen({ create, current, then, why }: { create?: boolean; current?: string; then?: Then; why?: string }) {
  const [typed, setTyped] = useState('');
  const [first, setFirst] = useState('');
  const [problem, setProblem] = useState('');
  const submit = async (code: string) => {
    if (create && !first) return setFirst(code);
    if (create && code !== first) {
      setFirst('');
      return setProblem('parental_differ');
    }
    const key = nav.top()!.key;
    const outcome = create ? await parental.setCode(code, current) : await parental.check(code);
    if (outcome !== 'ok') {
      setFirst('');
      return setProblem(PROBLEMS[outcome]);
    }
    // Retour pendant la vérification : l'action est annulée.
    if (nav.top()!.key !== key) return;
    nav.close();
    if (then) then(code);
  };
  const type = (digit: string) => {
    if (typed.length >= parental.LENGTH) return;
    const code = typed + digit;
    setProblem('');
    setTyped(code);
    if (code.length < parental.LENGTH) return;
    const key = nav.top()!.key;
    // Le dernier point se voit avant la réponse.
    // Points pleins jusqu'à la réponse : un second code ne part pas pendant la vérification.
    setTimeout(async () => {
      if (nav.top()!.key === key) await submit(code);
      setTyped('');
    }, 150);
  };
  return (
    <div class="pick pin">
      <h1 class="hh">{t(!create ? 'parental_title' : first ? 'parental_confirm' : 'parental_choose')}</h1>
      {!create && <p class="body">{t(why!)}</p>}
      <div class="dots">
        {[0, 1, 2, 3].map((i) => (
          <i key={i} class={i < typed.length ? 'on' : ''} />
        ))}
      </div>
      {/* Place gardée : le pavé ne bouge pas quand un message arrive. */}
      <p class="body err">{problem ? t(problem) : '\u00a0'}</p>
      {/* Sans `data-row` : Haut et Bas vont à la touche voisine, pas à la dernière utilisée de la ligne. */}
      <div class="pad">
        {['123', '456', '789'].map((line) => (
          <div class="kl" key={line}>
            {line.split('').map((d) => (
              <F class="key" key={d} auto={d === '1'} onOk={() => type(d)}>
                {d}
              </F>
            ))}
          </div>
        ))}
        <div class="kl">
          <div class="key none" />
          <F class="key" onOk={() => type('0')}>
            0
          </F>
          <F class="key" aria-label={t('search_delete')} onOk={() => typed.length < parental.LENGTH && setTyped(typed.slice(0, -1))}>
            <Icon name="delete" />
          </F>
        </div>
      </div>
      {!create && parental.ofAccount() && <p class="body forgot">{t('parental_forgot')}</p>}
    </div>
  );
}
