import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { loginStatus, openConsole, runAction, setLogin, type Perform } from '../lib/commands';
import { t, type Locale, type Message } from '../lib/i18n';
import { consoleHome, consolePreferences, credentialName, currentLibrary, deepLibrary, keyReadout, loginReadout, timeLabel, type Backend, type KeyReadout, type LoginStatus, type Snapshot } from '../lib/state';
import { LedgerSelect, SettingRow } from './Ledger';

const verdicts: Record<Exclude<KeyReadout, 'absent' | 'unknown'>, Message> = {
  verified: 'keyVerified', unverified: 'keyUnverified', unused: 'keyUnused',
};

function TextToggle({ id, value, disabled, pending, onChange, locale, describedBy }: {
  id: string; value: boolean | null; disabled?: boolean; pending?: boolean; onChange: (value: boolean) => void; locale: Locale; describedBy?: string;
}) {
  return <button id={id} type="button" className="text-toggle" role="switch" aria-checked={value === true}
    aria-labelledby={`${id}-label`} aria-describedby={describedBy} disabled={disabled || value === null} aria-disabled={pending || undefined}
    onClick={() => { if (!pending) onChange(!value); }}>
    {value === null ? t(locale, 'unknown') : <>
      <span data-active={value}>{t(locale, 'on')}</span>
      <span data-active={!value}>{t(locale, 'off')}</span>
    </>}
  </button>;
}

export default function Settings({ state, busy, perform, locale, preference, onLanguage, onFoldSettings }: {
  state: Snapshot; busy: boolean; perform: Perform; locale: Locale; preference: string;
  onLanguage: (value: string) => void; onFoldSettings: () => void;
}) {
  const library = currentLibrary(state);
  const [key, setKey] = useState('');
  const [keyName, setKeyName] = useState('OPENROUTER_API_KEY');
  const [replacing, setReplacing] = useState(false);
  const replaceButton = useRef<HTMLButtonElement>(null);
  const credentialField = useRef<HTMLInputElement>(null);
  const [login, setLoginState] = useState<LoginStatus | null>(null);
  const [directory, setDirectory] = useState('');
  const directoryField = useRef<HTMLInputElement>(null);
  const savedInterval = String(state.shallow.sync_config?.interval_minutes ?? 15);
  const [interval, setInterval] = useState(savedInterval);
  const intervalField = useRef<HTMLInputElement>(null);
  const intervalMinutes = Number(interval);
  const intervalDirty = interval !== savedInterval;
  const validInterval = Number.isSafeInteger(intervalMinutes) && intervalMinutes >= 1;
  useEffect(() => { setInterval(savedInterval); }, [savedInterval]);
  useEffect(() => { void perform(async () => { setLoginState(await loginStatus()); }); }, [perform]);
  const deep = library ? deepLibrary(state, library) : undefined;
  const storedName = credentialName(library?.choices.embedding);
  const readout = keyReadout(library, deep);
  const loginRow = loginReadout(login);
  // A stored key is a readout, not a waiting field; the field is revealed to replace it.
  const editing = readout === 'absent' || replacing;
  const credentialReady = state.shallow.configured && !busy && !!key.trim() && /^[A-Z][A-Z0-9_]*$/.test(keyName);
  const stamped = (deep ?? library)?.steps.credentials;
  const savedAt = typeof stamped === 'string' ? stamped : null;
  const verdict = readout === 'absent' || readout === 'unknown' ? null : t(locale, verdicts[readout]);
  const backends = [
    { value: 'codex', label: 'Codex' }, { value: 'claude-code', label: 'Claude Code' }, { value: 'api', label: t(locale, 'modelApi') },
  ] satisfies { value: Backend; label: string }[];
  const provenance = [savedAt ? t(locale, 'keySavedAt', { time: timeLabel(savedAt) }) : null, verdict].filter(Boolean).join(' · ');
  useEffect(() => { setKeyName(storedName); setKey(''); setReplacing(false); }, [library?.name, storedName]);
  useLayoutEffect(() => { if (replacing) credentialField.current?.focus(); }, [replacing]);
  const cancelCredential = () => {
    setReplacing(false);
    setKeyName(storedName);
    setKey('');
    replaceButton.current?.focus({ preventScroll: true });
  };
  const saveCredential = () => {
    if (!credentialReady) return;
    const value = key; setKey('');
    void perform(async () => {
      try { await runAction({ kind: 'credential', key: keyName, value }); }
      catch (error) {
        // The submitted value is scrubbed out of the tool's words on the Rust side,
        // so a refusal can state its reason; only silence falls back to a generic line.
        throw String(error ?? '').trim() || t(locale, 'keySaveFailed');
      }
    }, t(locale, 'keySaved')).then(saved => {
      const active = document.activeElement;
      const restoreFocus = active === document.body || active?.closest('#key-controls');
      if (saved) {
        setReplacing(false);
        if (restoreFocus) replaceButton.current?.focus({ preventScroll: true });
      } else if (restoreFocus) {
        credentialField.current?.focus({ preventScroll: true });
      }
    });
  };
  const cancelInterval = () => {
    setInterval(savedInterval);
    intervalField.current?.focus({ preventScroll: true });
  };
  const saveInterval = () => {
    if (busy || !state.shallow.configured || !validInterval || !intervalDirty) return;
    void perform(() => runAction({ kind: 'sync_interval', minutes: intervalMinutes }), t(locale, 'intervalSaved'));
  };
  const addDirectory = (trigger?: HTMLButtonElement) => {
    if (busy || !library || !directory.trim()) return;
    void perform(() => runAction({ kind: 'watch_add', library: library.name, path: directory }), t(locale, 'added')).then(saved => {
      if (!saved) return;
      setDirectory(value => value === directory ? '' : value);
      if (trigger && document.activeElement === trigger) directoryField.current?.focus();
    });
  };

  return <form className="settings" onSubmit={event => event.preventDefault()}>
    <h1>{t(locale, 'settings')}</h1>
    <div className="settings-grid">
      <section className="setting-group" aria-labelledby="library-heading">
        <h2 id="library-heading">{t(locale, 'librarySettings')}</h2>
        <SettingRow id="library" label={t(locale, 'current')}>
          <LedgerSelect id="library" disabled={!state.shallow.libraries.length} pending={busy} value={library?.name ?? ''} placeholder={t(locale, 'chooseLibrary')}
            options={state.shallow.libraries.map(lib => ({ value: lib.name, label: lib.name }))} onChange={name => {
              void perform(() => runAction({ kind: 'use_library', library: name }), t(locale, 'switched', { name }));
            }} />
        </SettingRow>
        {!library && <p className="muted">{t(locale, 'choosePreferences')}</p>}
        <button type="button" className="action-button" disabled={!library?.engine.up} onClick={onFoldSettings}>
          <Icon name="fold" />{t(locale, 'foldSettings')}<Icon name="next" />
        </button>
      </section>
      <section className="setting-group" aria-labelledby="desktop-heading">
        <h2 id="desktop-heading">{t(locale, 'clientSettings')}</h2>
        <SettingRow id="language" label={t(locale, 'language')}>
          <LedgerSelect id="language" value={preference} onChange={onLanguage} options={[
            { value: 'system', label: t(locale, 'systemLanguage') }, { value: 'en', label: 'English', lang: 'en' }, { value: 'zh-CN', label: '简体中文', lang: 'zh-CN' },
          ]} />
        </SettingRow>
        <SettingRow id="login" label={t(locale, 'login')}>
          <TextToggle id="login" value={loginRow.value} pending={busy} locale={locale} describedBy="login-help" onChange={enabled => {
            void perform(async () => { setLoginState(await setLogin(enabled)); });
          }} />
        </SettingRow>
        <p id="login-help" role="status" className="muted setting-help">
          {loginRow.error ? t(locale, 'loginRefused', { reason: loginRow.error }) : t(locale, 'loginHelp')}</p>
      </section>

      <section className="setting-group" aria-labelledby="embedding-heading">
        <h2 id="embedding-heading">{t(locale, 'credentialsSettings')}</h2>
        <p className="muted setting-help">{library ? library.choices.embedding : t(locale, 'sharedKey')}</p>
        {readout !== 'absent' && <dl className="ledger"><div className="readout credential-readout">
          <dt>{t(locale, 'embeddingKey')}</dt>
          <dd className="credential-value">{readout === 'unknown' ? t(locale, 'unknown') : storedName}</dd>
          <dd className="readout-action"><button id="replace-key" ref={replaceButton} type="button" className="action-button" aria-expanded={replacing} aria-controls="key-controls" aria-disabled={busy || undefined}
            onClick={() => { if (!busy) replacing ? cancelCredential() : setReplacing(true); }}>{t(locale, replacing ? 'cancel' : 'replace')}</button></dd>
          {provenance && <dd className="readout-note">{provenance}</dd>}
        </div></dl>}
        {editing && <div id="key-controls" className="key-controls" onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
            event.preventDefault();
            saveCredential();
          }
          if (event.key === 'Escape' && replacing) {
            event.preventDefault();
            if (!busy) cancelCredential();
          }
        }}>
          <label className={readout === 'absent' ? undefined : 'sr-only'} htmlFor="key-name">{t(locale, 'credentialName')}</label>
          <input id="key-name" aria-describedby="key-help" value={keyName} disabled={busy || !state.shallow.configured}
            onChange={event => setKeyName(event.target.value)} autoCapitalize="characters" spellCheck={false} />
          <label className="sr-only" htmlFor="embedding-key">{t(locale, 'embeddingKey')}</label>
          <div className="input-action"><input id="embedding-key" ref={credentialField} type="password" value={key} autoComplete="new-password" autoCorrect="off" autoCapitalize="none"
            spellCheck={false} placeholder={t(locale, 'pasteKey')} disabled={!state.shallow.configured} readOnly={busy} onChange={event => setKey(event.target.value)} />
            <button type="button" className="action-button" disabled={!credentialReady} onClick={saveCredential}>{t(locale, 'save')}</button></div>
          <p id="key-help" className="muted setting-help">{t(locale, 'keyHelp')}</p>
        </div>}
        <SettingRow id="semantic" label={t(locale, 'semantic')}>
          <TextToggle id="semantic" value={library?.choices.semantic_retrieval ?? null} disabled={!library} pending={busy} locale={locale} onChange={enabled => {
            if (library) void perform(() => runAction({ kind: 'semantic_retrieval', library: library.name, enabled }), t(locale, 'retrievalSaved'));
          }} />
        </SettingRow>
      </section>

      <section className="setting-group" aria-labelledby="compile-heading">
        <h2 id="compile-heading">{t(locale, 'compileSettings')}</h2>
        <SettingRow id="unattended" label={t(locale, 'unattended')}>
          <TextToggle id="unattended" value={library?.choices.unattended ?? null} disabled={!library} pending={busy} locale={locale} describedBy="unattended-help" onChange={enabled => {
            if (library) void perform(() => runAction({ kind: 'unattended', library: library.name, enabled }), t(locale, 'unattendedSaved'));
          }} />
        </SettingRow>
        <p id="unattended-help" className="muted setting-help">{t(locale, 'unattendedHelp')}</p>
        <SettingRow id="backend" label={t(locale, 'backend')}>
          <LedgerSelect id="backend" value={library?.choices.backend ?? 'codex'} disabled={!library} pending={busy} onChange={value => {
            const backend = backends.find(option => option.value === value)?.value;
            if (library && backend) void perform(() => runAction({ kind: 'backend', library: library.name, backend }), t(locale, 'backendSaved'));
          }} options={backends} />
        </SettingRow>
      </section>

      <section className="setting-group" aria-labelledby="sync-heading">
        <h2 id="sync-heading">{t(locale, 'syncSettings')}</h2>
        <SettingRow id="auto-sync" label={t(locale, 'autoSync')}>
          <TextToggle id="auto-sync" value={state.shallow.sync_config?.enabled ?? true} disabled={!state.shallow.configured} pending={busy} locale={locale} onChange={enabled => {
            void perform(() => runAction({ kind: 'sync_enabled', enabled }), t(locale, 'autoSyncSaved'));
          }} />
        </SettingRow>
        <SettingRow id="sync-interval" label={t(locale, 'interval')}>
          <div className="input-action interval-control">
            <button type="button" className="interval-step" aria-label={t(locale, 'decreaseInterval')} aria-controls="sync-interval"
              disabled={busy || !state.shallow.configured || !validInterval || intervalMinutes <= 1}
              onClick={() => setInterval(String(intervalMinutes - 1))}>−</button>
            <span className="interval-value"><input id="sync-interval" ref={intervalField} type="number" min="1" step="1" value={interval}
              aria-describedby="interval-unit interval-help" disabled={!state.shallow.configured} readOnly={busy} onChange={event => setInterval(event.target.value)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter') { event.preventDefault(); saveInterval(); }
                if (event.key === 'Escape' && intervalDirty) { event.preventDefault(); if (!busy) cancelInterval(); }
              }} />
              <span id="interval-unit">{t(locale, 'minuteUnit')}</span></span>
            <button type="button" className="interval-step" aria-label={t(locale, 'increaseInterval')} aria-controls="sync-interval"
              disabled={busy || !state.shallow.configured || !validInterval || intervalMinutes >= Number.MAX_SAFE_INTEGER}
              onClick={() => setInterval(String(intervalMinutes + 1))}>+</button>

          </div>
        </SettingRow>
        <p id="interval-help" className="muted setting-help">{t(locale, 'intervalHelp')}</p>
        {intervalDirty && <div className="settings-draft-actions">
          <button type="button" className="action-button" disabled={busy} onClick={cancelInterval}>{t(locale, 'cancel')}</button>
          <button type="button" className="action-button accent-button" disabled={busy || !state.shallow.configured || !validInterval}
            onClick={() => { intervalField.current?.focus({ preventScroll: true }); saveInterval(); }}>{t(locale, 'save')}</button>
        </div>}
      </section>

      <section className="setting-group" aria-labelledby="directories-heading">
        <h2 id="directories-heading">{t(locale, 'directories')}</h2>
        <ul className="directories">{(library?.watching ?? []).map(path => <li key={path}>
          <span className="directory-path" title={path}>{path}</span>
          <button type="button" className="remove-directory" aria-disabled={busy || undefined} aria-label={t(locale, 'removeDirectory', { path })} onClick={event => {
            if (!library || busy) return;
            const trigger = event.currentTarget;
            void perform(() => runAction({ kind: 'watch_remove', library: library.name, path }), t(locale, 'removed')).then(removed => {
              if (removed && (document.activeElement === trigger || document.activeElement === document.body)) directoryField.current?.focus();
            });
          }}>{t(locale, 'remove')}</button>
        </li>)}</ul>
        {!library?.watching?.length && <p className="muted setting-help">{t(locale, 'directoryHint')}</p>}
        <label className="sr-only" htmlFor="watch-directory">{t(locale, 'directories')}</label>
        <div className="input-action"><input id="watch-directory" ref={directoryField} value={directory} placeholder={t(locale, 'directoryPlaceholder')}
          disabled={!library} readOnly={busy} onChange={event => setDirectory(event.target.value)} onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            addDirectory();
          }} />
          <button type="button" className="action-button" disabled={!library} aria-disabled={busy || !directory.trim()}
            onClick={event => addDirectory(event.currentTarget)}>{t(locale, 'add')}</button></div>
      </section>

    </div>
    <div className="settings-end">
      <p className="muted home-path">{state.shallow.home.path}</p>
      <button type="button" className="action-button" disabled={busy || !library?.engine.up}
        onClick={() => { if (library) void perform(() => openConsole(consoleHome(library.engine.port, consolePreferences(locale)))); }}>
        {t(locale, 'openConsole')}<Icon name="external" />
      </button>
    </div>
  </form>;
}
