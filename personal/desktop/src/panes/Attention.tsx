import { useEffect, useRef, useState } from 'react';
import { runAction, type Perform } from '../lib/commands';
import { t, type Locale } from '../lib/i18n';
import { currentLibrary, type Snapshot } from '../lib/state';
import Icon from './Icon';

type Shortcut = 'search' | 'dismiss';

export default function Attention({ state, locale, settings, busy, perform, onShortcut }: {
  state: Snapshot;
  locale: Locale;
  settings: boolean;
  busy: boolean;
  perform: Perform;
  onShortcut: (key: Shortcut) => void;
}) {
  const library = currentLibrary(state);
  const origin = library?.engine.up ? `http://127.0.0.1:${library.engine.port}` : null;
  const frame = useRef<HTMLIFrameElement>(null);
  const [theme, setTheme] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)');
    const changed = () => setTheme(query.matches ? 'dark' : 'light');
    query.addEventListener('change', changed);
    return () => query.removeEventListener('change', changed);
  }, []);
  useEffect(() => {
    if (!origin) return;
    const handle = (event: MessageEvent<unknown>) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      const message = event.data;
      if (!message || typeof message !== 'object' || !('type' in message) || !('key' in message)) return;
      if (message.type === 'pkc:tray-shortcut' && (message.key === 'search' || message.key === 'dismiss')) {
        onShortcut(message.key);
      }
    };
    window.addEventListener('message', handle);
    return () => window.removeEventListener('message', handle);
  }, [origin, onShortcut]);

  if (!origin) return <section className="pane-empty">
    <h1>{t(locale, 'fold')}</h1>
    <p className="muted">{t(locale, 'foldUnavailable')}</p>
    {library && <button type="button" className="action-button primary" disabled={busy}
      onClick={() => void perform(() => runAction({ kind: 'up' }), t(locale, 'started'))}>
      <Icon name="power" />{t(locale, 'start')}
    </button>}
  </section>;

  return <iframe ref={frame} className="attention-frame" title={t(locale, 'foldFrame')}
    src={`${origin}/home/attention/view?locale=${locale}&theme=${theme}&embed=tray${settings ? '&settings=1' : ''}`}
    sandbox="allow-scripts allow-same-origin allow-forms" />;
}
