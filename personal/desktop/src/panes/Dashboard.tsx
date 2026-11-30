import { useLayoutEffect, useRef } from 'react';
import { openConsole, resumeJobs, runAction, type Perform } from '../lib/commands';
import { t, textLanguage, type Locale, type Message } from '../lib/i18n';
import { orderedLibraries, readoutRows, relativeTime, retryReadout } from '../lib/readouts';
import { consoleHome, consolePage, consolePreferences, deepLibrary, health, type ShallowLibrary, type Snapshot, type Steps, type SyncStatus } from '../lib/state';
import Icon from './Icon';

const steps: [keyof Steps, Message][] = [
  ['infra', 'infra'], ['credentials', 'credentials'], ['profile', 'profile'],
  ['skill', 'skill'], ['first_compile', 'firstCompile'],
];
const healthMessages = { grey: 'healthGrey', green: 'healthGreen', amber: 'healthAmber', red: 'healthRed' } as const;

interface DashboardProps {
  state: Snapshot;
  busy: boolean;
  perform: Perform;
  now: number;
  locale: Locale;
}

function SyncReceipt({ sync, now, locale }: { sync: SyncStatus; now: number; locale: Locale }) {
  const result = sync.last_result;
  if (!result) return null;
  const counts = [
    ['syncScanned', result.scanned],
    ['syncIngested', result.ingested],
    ['syncNew', result.new],
    ['syncIncrements', result.increments],
    ['syncHeld', result.held],
    ['syncUnchanged', result.unchanged],
    ['syncRewritten', result.rewritten],
    ['syncSkipped', result.skipped],
  ] satisfies [Message, number][];
  return <details className="sync-receipt">
    <summary>
      <span>{t(locale, 'syncReport')}</span>
      {sync.last_run_at && <time dateTime={sync.last_run_at}>{relativeTime(sync.last_run_at, now, locale)}</time>}
    </summary>
    <dl>{counts.map(([label, value]) =>
      <div key={label}><dt>{t(locale, label)}</dt><dd>{value}</dd></div>
    )}</dl>
  </details>;
}

function LibraryBook({ state, library, busy, perform, now, locale }: DashboardProps & { library: ShallowLibrary }) {
  const deep = deepLibrary(state, library);
  const marks = deep?.steps ?? library.steps;
  const currentStep = steps.find(([key]) => !marks[key])?.[0];
  const sync = deep?.sync ?? library.sync;
  const retry = retryReadout(deep?.queue ?? library.queue, locale);
  const retryFocus = useRef<HTMLButtonElement | null>(null);
  const statusHeading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (retry.count > 0) return;
    const removed = retryFocus.current;
    if (removed && !removed.isConnected && document.activeElement === document.body) {
      statusHeading.current?.focus();
    }
    retryFocus.current = null;
  }, [retry.count]);
  return <div className="library-grid">
    <div className="library-sidebar">
      <section aria-label={t(locale, 'importHeading')}>
        <h2>{t(locale, 'importHeading')}</h2>
        <p className="muted">{t(locale, 'syncHelp')}</p>
        <div className="sync-actions">
          <button type="button" className="action-button" disabled={!library.engine.up}
            aria-disabled={busy || sync?.running === true || undefined} onClick={() => {
              if (!busy && !sync?.running) void perform(
                () => runAction({ kind: 'sync', library: library.name }), t(locale, 'synced'));
            }}>
            <Icon name="sync" />{t(locale, sync?.running ? 'syncing' : 'syncFolders')}
          </button>
          <button type="button" className="action-button" disabled={busy || !library.engine.up}
            onClick={() => void perform(() => openConsole(consolePage(library.engine.port, 'sources', consolePreferences(locale))))}>
            {t(locale, 'browseSources')}<Icon name="external" />
          </button>
        </div>
        {!!sync?.last_result?.rewritten && <p className="muted library-note">{t(locale, 'rewritten', { count: sync.last_result.rewritten })}</p>}
        {!!sync?.last_result?.skipped && <p className="muted library-note">{t(locale, 'skipped', { count: sync.last_result.skipped })}</p>}
        {sync && <SyncReceipt sync={sync} now={now} locale={locale} />}
      </section>
      {retry.count > 0 && <section className="queue-recovery" aria-label={t(locale, 'retryHeading')}>
        <h2><Icon name="alert" />{t(locale, 'retryHeading')}</h2>
        <p className="queue-readout">{retry.text}</p>
        <p className="muted">{t(locale, 'continueHelp')}</p>
        <button type="button" className="action-button" disabled={!library.engine.up} aria-disabled={busy || undefined}
          onFocus={event => { retryFocus.current = event.currentTarget; }}
          onBlur={event => { if (event.relatedTarget) retryFocus.current = null; }}
          onClick={() => {
            if (busy || !library.engine.up) return;
            let resumed = 0;
            void perform(async () => { resumed = await resumeJobs(library.name); },
              () => t(locale, 'continued', { count: resumed }));
          }}>{t(locale, 'continueTasks', { count: retry.count })}</button>
        {!library.choices.unattended && <p className="muted library-note">{t(locale, 'manualCompile')}</p>}
      </section>}
    </div>
    <section className="library-status" aria-label={t(locale, 'libraryStatus')}>
      <h2 ref={statusHeading} tabIndex={-1}>{t(locale, 'libraryStatus')}</h2>
      <dl className="ledger">{readoutRows(state, library, now, locale).map(row =>
        <div className="readout" key={row.id}>
          <dt>{t(locale, row.id)}</dt><dd title={row.title}>{row.value}</dd>
          {row.note && <dd className="readout-note" lang={textLanguage(row.note)}>{row.note}</dd>}
        </div>)}</dl>
      {!deep && <p className="muted library-note">{t(locale, library.engine.up ? 'detailedUnavailable' : 'detailedOffline')}</p>}
      <section className="setup-progress" aria-label={t(locale, 'setup')}>
        <h3>{t(locale, 'setup')}</h3>
        <ol className="setup-steps">
          {steps.map(([key, label]) => <li key={key} className={marks[key] ? 'complete' : 'incomplete'} aria-current={key === currentStep ? 'step' : undefined}
            title={typeof marks[key] === 'string' ? relativeTime(marks[key], now, locale) : t(locale, marks[key] ? 'complete' : 'incomplete')}>
            <span className="step-mark">{marks[key] && <Icon name="check" />}</span>
            <span>{t(locale, label)}</span><span className="sr-only">. {t(locale, marks[key] ? 'complete' : 'incomplete')}</span>
          </li>)}
        </ol>
      </section>
    </section>
  </div>;
}

const services = [['docker', 'Docker'], ['postgres', 'Postgres'], ['qdrant', 'Qdrant'], ['meili', 'Meilisearch'], ['rustfs', 'RustFS']];

function Machine({ state, busy, perform, locale }: Omit<DashboardProps, 'now'>) {
  const { shallow } = state;
  const running = shallow.libraries.some(library => library.engine.up);
  const stopped = shallow.libraries.some(library => !library.engine.up);
  const status = health(shallow);
  const controls = useRef<HTMLDivElement>(null);
  const focusedControl = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (focusedControl.current?.isConnected === false && document.activeElement === document.body) {
      controls.current?.querySelector('button')?.focus();
    }
  }, [running, stopped]);
  const runService = (kind: 'up' | 'down' | 'restart', receipt: Message) => {
    if (!busy) void perform(() => runAction({ kind }), t(locale, receipt));
  };
  return <section className="machine" aria-label={t(locale, 'localServices')}>
    <div className="machine-head">
      <h2>{t(locale, 'localServices')}</h2>
      {status !== 'green' && <span className="machine-status"><span className={`health-dot ${status}`} />{t(locale, healthMessages[status])}</span>}
    </div>
    <div className="machine-row">
      <ul className="machine-line">
        {services.map(([key, label]) => {
          const up = key === 'docker' ? shallow.docker.reachable : shallow.services[key]?.up;
          const status = t(locale, up == null ? 'unknown' : up ? 'serviceUp' : 'serviceDown');
          return <li key={key}>
            <span className={`health-dot ${up == null ? 'grey' : up ? 'green' : 'red'}`} />
            <span>{label}</span><span className="service-value">{status}</span>
          </li>;
        })}
      </ul>
      <div className="machine-controls" role="group" ref={controls} aria-label={t(locale, 'allLibraries')} title={t(locale, 'allLibraries')}
        onFocus={event => { if (event.target instanceof HTMLButtonElement) focusedControl.current = event.target; }}>
        {stopped && <button type="button" className="action-button primary" aria-disabled={busy || undefined} onClick={() => runService('up', 'started')}>
          <Icon name="power" />{t(locale, 'start')}
        </button>}
        {running && <button type="button" className="action-button" aria-disabled={busy || undefined} onClick={() => runService('down', 'stopped')}>
          <Icon name="power" />{t(locale, 'stop')}
        </button>}
        {!!shallow.libraries.length && <button type="button" className="action-button" aria-disabled={busy || undefined} title={t(locale, 'restartHelp')}
          onClick={() => runService('restart', 'restarted')}>
          <Icon name="sync" />{t(locale, 'restart')}
        </button>}
      </div>
    </div>
    {!!shallow.libraries.length && <p className="muted machine-help">{t(locale, 'restartHelp')}</p>}
  </section>;
}

function EngineState({ library, locale }: { library: ShallowLibrary; locale: Locale }) {
  return <span className="engine-state" data-running={library.engine.up}>
    <span className={`health-dot ${library.engine.up ? 'green' : 'grey'}`} />
    {t(locale, library.engine.up ? 'ready' : 'offline')}
  </span>;
}

export default function Dashboard({ onSettings, ...props }: DashboardProps & { onSettings: () => void }) {
  const { state, busy, perform, locale } = props;
  const { shallow } = state;
  if (!shallow.configured) return <section className="pane-empty">
    <h1>{t(locale, 'noLibrary')}</h1>
    <p className="muted">{t(locale, 'pasteHint')}</p>
    <p className="setup-prompt">{t(locale, 'setupPrompt')}</p>
    {shallow.errors.map(error => <p className="inline-error" key={error}>{error}</p>)}
  </section>;

  const libraries = orderedLibraries(state);
  const current = libraries.find(library => library.current);
  const others = libraries.filter(library => !library.current);
  const openLibrary = (library: ShallowLibrary) => void perform(() => openConsole(consoleHome(library.engine.port, consolePreferences(locale))));
  return <div className="dashboard">
    {current ? <section className="current-library" aria-labelledby="current-library-name">
      <div className="library-heading">
        <div className="library-title">
          <h1 id="current-library-name" lang={textLanguage(current.name)}>{current.name}</h1>
          <EngineState library={current} locale={locale} />
        </div>
        <div className="library-actions">
          <button type="button" className="action-button" disabled={busy || !current.engine.up} onClick={() => openLibrary(current)}>
            {t(locale, 'openConsole')}<Icon name="external" />
          </button>
          <button type="button" className="action-button accent-button" disabled={busy || !current.engine.up}
            onClick={() => void perform(() => openConsole(consolePage(current.engine.port, 'ingest', consolePreferences(locale))))}>
            <Icon name="plus" />{t(locale, 'addSources')}
          </button>
        </div>
      </div>
      {shallow.errors.map(error => <p className="inline-error" key={error}>{error}</p>)}
      <LibraryBook {...props} library={current} />
    </section> : <section className="pane-empty">
      <h1>{t(locale, libraries.length ? 'chooseLibrary' : 'noLibrary')}</h1>
      <p className="muted">{t(locale, libraries.length ? 'chooseHelp' : 'emptyLibraries')}</p>
      {libraries.length > 0 && <button type="button" className="action-button" onClick={onSettings}><Icon name="settings" />{t(locale, 'settings')}</button>}
      {shallow.errors.map(error => <p className="inline-error" key={error}>{error}</p>)}
    </section>}
    {others.length > 0 && <section className="other-libraries" aria-labelledby="other-libraries">
      <h2 id="other-libraries">{t(locale, 'otherLibraries')}</h2>
      {others.map(library => <details className="other-library" key={library.name}>
        <summary>
          <Icon name="next" />
          <span className="other-name" lang={textLanguage(library.name)}>{library.name}</span>
          <EngineState library={library} locale={locale} />
        </summary>
        <LibraryBook {...props} library={library} />
        <div className="sibling-actions">
          <button type="button" className="action-button" disabled={busy} onClick={() => void perform(
            () => runAction({ kind: 'use_library', library: library.name }), t(locale, 'switched', { name: library.name }))}>
            {t(locale, 'useLibrary')}
          </button>
          <button type="button" className="action-button" disabled={busy || !library.engine.up} onClick={() => openLibrary(library)}>
            {t(locale, 'openConsole')}<Icon name="external" />
          </button>
        </div>
      </details>)}
    </section>}
    <Machine {...props} />
  </div>;
}
