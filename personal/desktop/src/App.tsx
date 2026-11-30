import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { listen } from '@tauri-apps/api/event';
import Dashboard from './panes/Dashboard';
import Attention from './panes/Attention';
import Search from './panes/Search';
import Settings from './panes/Settings';
import Footer from './panes/Footer';
import Icon from './panes/Icon';
import { fitPanel, frontendReady, getState, hidePanel, quit, revealPanel, type Perform } from './lib/commands';
import { resolveLocale, t } from './lib/i18n';
import { currentLibrary, type Snapshot, type Tab } from './lib/state';

type Page = Tab | 'fold';
type RestingPage = Exclude<Page, 'search'>;
type FoldMode = { kind: 'board' } | { kind: 'settings'; request: number };
const FOLD_WINDOW_HEIGHT = 820;

function languagePreference(): string {
  try { return localStorage.getItem('pkc-desktop.locale') ?? 'system'; } catch { return 'system'; }
}

export default function App({ initial, subscribe }: {
  initial: Snapshot;
  subscribe: (receiver: (state: Snapshot) => void) => () => void;
}) {
  const [state, setState] = useState(initial);
  const [page, setPage] = useState<Page>('dashboard');
  const [foldMode, setFoldMode] = useState<FoldMode | null>(null);
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState(0);
  const [composing, setComposing] = useState(false);
  const [preference, setPreference] = useState(languagePreference);
  const [languages, setLanguages] = useState(navigator.languages);
  const locale = resolveLocale(preference, languages);
  const [pending, setPending] = useState(0);
  const [status, setStatus] = useState<{ text: string; error: boolean; id: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [opened, setOpened] = useState(true);
  const statusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const statusId = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const preferredHeight = useRef<number | null>(null);
  const returnPage = useRef<RestingPage>('dashboard');
  const notify = useCallback((text: string, error: boolean) => {
    clearTimeout(statusTimer.current);
    setStatus({ text, error, id: ++statusId.current });
    // Failures remain available to read and select until the Owner dismisses them.
    if (!error) statusTimer.current = setTimeout(() => setStatus(null), 3500);
  }, []);
  const perform: Perform = useCallback(async (operation, success) => {
    setPending(n => n + 1);
    try {
      await operation();
      if (success) notify(typeof success === 'function' ? success() : success, false);
      return true;
    } catch (error) { notify(String(error), true); return false; }
    finally { setPending(n => n - 1); }
  }, [notify]);

  const showPage = (next: RestingPage) => {
    if (next === 'fold') setFoldMode(mode => mode ?? { kind: 'board' });
    returnPage.current = next;
    setQuery('');
    setPage(next);
  };
  const clearSearch = useCallback(() => {
    setQuery('');
    setPage(returnPage.current);
    input.current?.focus();
  }, []);
  const focusSearch = useCallback(() => {
    setPage('search');
    input.current?.focus();
    input.current?.select();
  }, []);
  const dismiss = useCallback(() => { void perform(hidePanel); }, [perform]);
  const submitSearch = useCallback(() => {
    setPage('search');
    setSubmitted(n => n + 1);
  }, []);

  useLayoutEffect(() => {
    body.current?.scrollTo(0, 0);
    if (page === 'settings') body.current?.focus({ preventScroll: true });
  }, [page]);
  useEffect(() => {
    const panel = popover.current;
    if (!panel) return;
    const measure = () => {
      let total = 0;
      for (const child of panel.children) {
        total += child === body.current ? child.scrollHeight : child.getBoundingClientRect().height;
      }
      const height = panel.dataset.fold === 'true' ? FOLD_WINDOW_HEIGHT : Math.ceil(total);
      if (height !== preferredHeight.current) {
        preferredHeight.current = height;
        void fitPanel(height).catch(() => undefined);
      }
    };
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    for (const child of panel.children) observer.observe(child);
    const mutations = new MutationObserver(measure);
    mutations.observe(panel, { childList: true, subtree: true, characterData: true, attributeFilter: ['hidden', 'open', 'data-fold'] });
    measure();
    return () => { observer.disconnect(); mutations.disconnect(); };
  }, []);
  useEffect(() => subscribe(next => setState(previous => next.fetched_at >= previous.fetched_at ? next : previous)), [subscribe]);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  useEffect(() => {
    const changed = () => setLanguages(navigator.languages);
    window.addEventListener('languagechange', changed);
    return () => window.removeEventListener('languagechange', changed);
  }, []);
  useEffect(() => {
    let disposed = false;
    const listeners: (() => void)[] = [];
    void (async () => {
      listeners.push(await listen<{ state: Snapshot; tab: Tab | null; notice: string | null }>('panel-open', ({ payload }) => {
        flushSync(() => {
          setState(payload.state); setNow(Date.now()); setOpened(true);
          if (payload.tab) {
            setPage(payload.tab);
            if (payload.tab !== 'search') {
              returnPage.current = payload.tab;
              setQuery('');
            }
          }
        });
        if (payload.notice) notify(payload.notice, true);
        // A hidden WKWebView never paints. Commit the cache first, then ask Tauri to show it.
        setTimeout(() => { void perform(async () => {
          await revealPanel();
          if (payload.tab === 'settings') body.current?.focus({ preventScroll: true });
          else input.current?.focus();
          if (preferredHeight.current !== null) await fitPanel(preferredHeight.current).catch(() => undefined);
        }); });
      }));
      listeners.push(await listen('panel-hidden', () => {
        // Dismissing the panel unmounts password fields.
        setPage(previous => previous === 'settings' ? 'dashboard' : previous);
        if (returnPage.current === 'settings') returnPage.current = 'dashboard';
        setComposing(false); setOpened(false);
      }));
      if (disposed) listeners.forEach(unlisten => unlisten());
      else await frontendReady();
    })().catch(error => notify(String(error), true));
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { disposed = true; listeners.forEach(unlisten => unlisten()); clearInterval(clock); clearTimeout(statusTimer.current); };
  }, [perform, notify]);

  const keyboard = useCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || composing) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      focusSearch();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (query) clearSearch();
      else dismiss();
    } else if (page === 'search' && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      const links = Array.from(body.current?.querySelectorAll<HTMLAnchorElement>('[data-result-link]') ?? []);
      const active = links.findIndex(link => link === document.activeElement);
      if (document.activeElement !== input.current && active < 0) return;
      event.preventDefault();
      const next = active + (event.key === 'ArrowDown' ? 1 : -1);
      if (next < 0) input.current?.focus();
      else links[Math.min(next, links.length - 1)]?.focus();
    } else if (event.key === 'Enter' && document.activeElement === input.current) {
      event.preventDefault();
      const first = body.current?.querySelector<HTMLAnchorElement>('[data-result-link]');
      if (first) first.click();
      else if (query.trim()) submitSearch();
    }
  }, [clearSearch, composing, dismiss, focusSearch, page, query, submitSearch]);
  useEffect(() => {
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, [keyboard]);
  const foldShortcut = useCallback((key: 'search' | 'dismiss') => {
    if (page !== 'fold') return;
    if (key === 'search') focusSearch();
    else dismiss();
  }, [dismiss, focusSearch, page]);

  const busy = pending > 0;
  const foldReady = page === 'fold' && currentLibrary(state)?.engine.up === true;
  return <div className="popover" data-open={opened} data-fold={foldReady} ref={popover}>
    <header className="tray-header">
      <div className="tray-brand"><span className="brand-mark"><Icon name="book" /></span><span>PKC</span></div>
      <nav className="tray-nav" aria-label={t(locale, 'trayNavigation')}>
        <button type="button" aria-current={page === 'dashboard' ? 'page' : undefined} onClick={() => showPage('dashboard')}>
          <Icon name="book" />{t(locale, 'back')}
        </button>
        <button type="button" aria-current={page === 'fold' ? 'page' : undefined} onClick={() => showPage('fold')}>
          <Icon name="fold" />{t(locale, 'fold')}
        </button>
      </nav>
      <form className="search-bar" role="search" onSubmit={event => {
        event.preventDefault();
        if (query.trim() && !composing) submitSearch();
      }}>
        <Icon name="search" />
        <label className="sr-only" htmlFor="search-query">{t(locale, 'ask')}</label>
        <input id="search-query" ref={input} type="search" placeholder={t(locale, 'ask')} autoComplete="off" spellCheck={false}
          maxLength={8000} value={query} aria-controls="panel-body" aria-keyshortcuts="Meta+K Control+K"
          onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
          onChange={event => {
            const value = event.target.value;
            setQuery(value);
            setPage(value ? 'search' : returnPage.current);
          }} />
        {query ? <button type="button" className="clear-search" aria-label={t(locale, 'clearSearch')} onClick={clearSearch}>
          <Icon name="close" />
        </button> : <kbd aria-hidden="true">⌘K</kbd>}
        {query.trim() && <button type="submit" className="search-submit" disabled={composing}>{t(locale, 'search')}</button>}
      </form>
    </header>
    <main id="panel-body" ref={body} tabIndex={-1} className={foldReady ? 'fold-body' : undefined} aria-label={t(locale, page === 'dashboard' ? 'back' : page)}>
      {page === 'dashboard' && <Dashboard state={state} busy={busy} perform={perform} now={now} locale={locale} onSettings={() => showPage('settings')} />}
      {page === 'search' && <Search state={state} busy={busy} perform={perform} query={query} composing={composing} locale={locale} submitted={submitted} />}
      {page === 'settings' && <Settings state={state} busy={busy} perform={perform} locale={locale} preference={preference} onLanguage={value => {
        setPreference(value);
        try { localStorage.setItem('pkc-desktop.locale', value); } catch { /* Keep the session preference. */ }
      }} onFoldSettings={() => {
        showPage('fold');
        setFoldMode(previous => ({ kind: 'settings', request: previous?.kind === 'settings' ? previous.request + 1 : 1 }));
      }} />}
      {foldMode && <div hidden={page !== 'fold'}>
        <Attention key={foldMode.kind === 'settings' ? foldMode.request : 0} state={state} locale={locale}
          settings={foldMode.kind === 'settings'} busy={busy} perform={perform}
          onShortcut={foldShortcut} />
      </div>}
    </main>
    <Footer state={state} busy={busy} status={status} locale={locale} settings={page === 'settings'}
      onSettings={() => showPage(page === 'settings' ? 'dashboard' : 'settings')}
      onQuit={() => void perform(quit)} onDismiss={() => setStatus(null)} />
  </div>;
}
export { getState };
