import { useEffect, useRef, useState } from 'preact/hooks';
import { limit } from '../lib/age';
import { focus, KEY, keepFocus, onKeys } from '../lib/focus';
import { t } from '../lib/i18n';
import { Channel, isFavorite, serverName, toggleFavorite } from '../lib/live';
import * as nav from '../lib/nav';
import { quality } from '../lib/select';
import { useStore } from '../lib/store';
import { origin } from '../screens/live';
import { Button, F, Icon, Spinner } from '../ui/parts';
import { LivePlayer } from './live';

const HIDE_MS = 5000;
/** Chaînes montrées de part et d'autre de celle à l'écran. */
const AROUND = 40;

type Props = { channels: Channel[]; channel: Channel };
/** Chaîne à l'écran, fermée si une limite d'âge arrive pendant la lecture ; [channels] : la liste d'où elle vient, pour zapper. */
export function LivePlayerScreen(props: Props) {
  useStore();
  const blocked = limit() > 0;
  useEffect(() => {
    if (blocked) nav.close();
  }, [blocked]);
  return blocked ? null : <Live {...props} />;
}
function Live({ channels, channel }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const player = useRef<LivePlayer | null>(null);
  const [, redraw] = useState(0);
  const [shown, setShown] = useState(true);
  const [panel, setPanel] = useState<'channels' | 'servers' | null>(null);
  const hide = useRef<any>(null);

  useEffect(() => {
    const p = new LivePlayer(video.current!, channels, channel, () => redraw((n) => n + 1));
    player.current = p;
    const away = () => (document.hidden ? p.suspend() : p.resume());
    document.addEventListener('visibilitychange', away);
    return () => {
      document.removeEventListener('visibilitychange', away);
      clearTimeout(hide.current);
      p.close();
    };
  }, []);

  const wake = () => {
    setShown(true);
    clearTimeout(hide.current);
    hide.current = setTimeout(() => setShown(false), HIDE_MS);
  };
  useEffect(wake, []);

  const p = player.current;
  const playing = !!p && p.phase === 'playing';
  const visible = shown || (playing && p!.paused);
  const press = (code: number): boolean => {
    if (!p) return false;
    if (code === KEY.back) {
      if (panel) setPanel(null);
      else if (playing && shown && !p.paused) setShown(false);
      else nav.close();
      setTimeout(keepFocus, 0);
      return true;
    }
    const keys: { [code: number]: () => void } = {
      [KEY.channelUp]: () => p.zap(1), [KEY.channelDown]: () => p.zap(-1), [KEY.stop]: () => nav.close(),
      [KEY.toggle]: () => p.toggle(), [KEY.play]: () => p.paused && p.toggle(), [KEY.pause]: () => !p.paused && p.toggle(),
    };
    if (keys[code]) {
      keys[code]();
      wake();
      return true;
    }
    if (panel || !playing) return false;
    const was = visible;
    wake();
    // Commandes cachées : la première touche les montre.
    if (!was) setTimeout(() => focus(document.querySelector<HTMLElement>('.cb.big')), 30);
    return !was;
  };
  const latest = useRef(press);
  latest.current = press;
  useEffect(() => onKeys((code) => nav.top()!.name === 'channel' && latest.current(code)), []);
  useEffect(() => {
    window.addEventListener('mousemove', wake);
    return () => window.removeEventListener('mousemove', wake);
  }, []);
  const behind = !!p && p.behind;
  useEffect(keepFocus, [visible, panel, p && p.phase, behind]);

  const now = p ? p.channel : channel;
  const at = channels.findIndex((c) => c.id === now.id);
  const close = (act: () => void) => () => {
    setPanel(null);
    act();
    wake();
  };
  return (
    <div class="scroll player">
      <video ref={video} style={{ objectFit: 'contain' }} />
      {!playing && (
        <div class="wait">
          <div>
            <h1 class="tt">{now.name}</h1>
            <p class="body">{t(p && p.phase === 'failed' ? (p.opened ? 'live_unreadable' : 'live_failed') : 'live_loading')}</p>
            {p && p.phase === 'failed' ? (
              <div class="btns" data-row>
                <Button auto label={t('action_retry')} onOk={() => p.open(now)} />
                <Button icon="list" label={t('live_channels')} onOk={() => setPanel('channels')} />
                <Button label={t('live_back')} onOk={() => nav.close()} />
              </div>
            ) : (
              <div class="spin" />
            )}
          </div>
        </div>
      )}
      {playing && p!.waiting && !p!.paused && <Spinner />}
      {playing && (
        <div class={visible ? 'ui' : 'ui hide'}>
          <div class="ptop">
            <div class="kick">{origin(now)}</div>
            <div class="pt cut">{now.name}</div>
          </div>
          <div class="pbot lv">
            <div class="ctrl" data-row>
              <div class="lf">
                <span class="lab dir">{t('live_now')}</span>
                {p!.height > 0 && <span class="lab">{quality(p!.height)}</span>}
                {behind && <Button label={t('live_back_to_live')} onOk={() => p!.live()} />}
              </div>
              <div class="mid">
                <F class="cb" onOk={() => p!.zap(-1)}>
                  <Icon name="down" />
                </F>
                <F class="cb big" auto current onOk={() => p!.toggle()}>
                  <Icon name={p!.paused ? 'play' : 'pause'} />
                </F>
                <F class="cb" onOk={() => p!.zap(1)}>
                  <Icon name="up" />
                </F>
              </div>
              <div class="rt">
                {!now.event && (
                  <F class={isFavorite(now) ? 'cb fav' : 'cb'} onOk={() => toggleFavorite(now)}>
                    <Icon name="star" full={isFavorite(now)} />
                  </F>
                )}
                <F class="cb" onOk={() => setPanel('channels')}>
                  <Icon name="list" />
                </F>
                {p!.servers.length > 1 && (
                  <F class="cb" onOk={() => setPanel('servers')}>
                    <Icon name="gear" />
                  </F>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {panel && (
        <div class="pv" data-layer>
          <div class="side m" data-sy data-memo>
            <div class="pt">{t(panel === 'channels' ? 'live_channels' : 'live_servers')}</div>
            {panel === 'channels'
              ? channels.slice(Math.max(0, at - AROUND), at + AROUND).map((c) => (
                  <F key={c.id} class={c === now ? 'opt on' : 'opt'} auto={c.id === now.id} current={c.id === now.id} onOk={close(() => c.id !== now.id && p!.open(c))}>
                    <div class="l1">
                      <div class="nmb cut">{c.name}</div>
                      {isFavorite(c) && <span class="fav"><Icon name="star" full /></span>}
                      {c.id === now.id && <span class="tag">{t('live_on_screen')}</span>}
                    </div>
                  </F>
                ))
              : p!.servers.map((s, i) => (
                  <F key={s.id} class={s === p!.server ? 'opt on' : 'opt'} auto={s === p!.server} current={s === p!.server} onOk={close(() => p!.choose(s))}>
                    <div class="l1">
                      <div class="nmb cut">{serverName(s, i)}</div>
                      {s === p!.server && <Icon name="check" />}
                    </div>
                  </F>
                ))}
          </div>
        </div>
      )}
    </div>
  );
}
