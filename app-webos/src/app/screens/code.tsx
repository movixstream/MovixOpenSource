import { useState } from 'preact/hooks';
import { t } from '../lib/i18n';
import * as nav from '../lib/nav';
import * as parental from '../lib/parental';
import { F, Icon } from '../ui/parts';

/** Exécute [then], après le code si [guarded]. */
export const withCode = (guarded: boolean, then: () => void) => (guarded ? nav.open('code', { then }) : then());

/** Pavé de chiffres : le code part tout seul au quatrième. [create] : en choisir un, saisi deux fois. Retour annule. */
export function CodeScreen({ create, then }: { create?: boolean; then?: () => void }) {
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
    const outcome = create ? await parental.setCode(code).then(() => 'ok') : await parental.check(code);
    if (outcome !== 'ok') return setProblem(outcome === 'wait' ? 'parental_wait' : 'parental_wrong');
    // Retour pendant la vérification : l'action est annulée.
    if (nav.top()!.key !== key) return;
    nav.close();
    if (then) then();
  };
  const type = (digit: string) => {
    if (typed.length >= parental.LENGTH) return;
    const code = typed + digit;
    setProblem('');
    setTyped(code);
    if (code.length < parental.LENGTH) return;
    const key = nav.top()!.key;
    // Le dernier point se voit avant la réponse.
    setTimeout(() => {
      setTyped('');
      if (nav.top()!.key === key) submit(code);
    }, 150);
  };
  return (
    <div class="pick pin">
      <h1 class="hh">{t(!create ? 'parental_title' : first ? 'parental_confirm' : 'parental_choose')}</h1>
      <div class="dots">
        {[0, 1, 2, 3].map((i) => (
          <i key={i} class={i < typed.length ? 'on' : ''} />
        ))}
      </div>
      {/* Place gardée : le pavé ne bouge pas quand un message arrive. */}
      <p class="body red">{problem ? t(problem) : '\u00a0'}</p>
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
          <F class="key" onOk={() => typed.length < parental.LENGTH && setTyped(typed.slice(0, -1))}>
            <Icon name="delete" />
          </F>
        </div>
      </div>
    </div>
  );
}
