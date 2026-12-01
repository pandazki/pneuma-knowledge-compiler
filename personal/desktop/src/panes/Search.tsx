import { useCallback, useEffect, useRef, useState } from 'react';
import { openConsole, runAction, search, type Perform } from '../lib/commands';
import { t, textLanguage, type Locale } from '../lib/i18n';
import { searchResults, type Footnote, type SearchEntry } from '../lib/searchResults';
import { consolePreferences, currentLibrary, type RecallResult, type ShallowLibrary, type Snapshot } from '../lib/state';
import Icon from './Icon';

function Citation({ note, perform, locale, text }: { note: Footnote; perform: Perform; locale: Locale; text?: string }) {
  return <a href={note.url} data-result-link title={note.label} className={text ? 'result-title' : 'citation'}
    aria-label={text ? `${text} · ${note.label}` : t(locale, 'citation', { number: note.number }) + ': ' + note.label}
    onClick={event => { event.preventDefault(); void perform(() => openConsole(note.url)); }}>
    <span>{note.number}</span>{text && <><b>{text}</b><Icon name="external" /></>}
  </a>;
}

const entryType = {
  claim: 'claimExcerpt', document: 'bookExcerpt', source: 'sourcePassage', episode: 'derivedSummary',
} as const;

function Evidence({ entry, locale, perform }: { entry: SearchEntry; locale: Locale; perform: Perform }) {
  const type = t(locale, entryType[entry.kind]);
  const document = entry.kind === 'claim' || entry.kind === 'document';
  const path = entry.title.split('/');
  const filename = path.at(-1)?.replace(/\.md$/i, '') || entry.title;
  const title = document ? (filename === 'overview' && path.length > 1 ? path.at(-2)! : filename) : type;
  return <li className="result-entry">
    <div className="source-line" lang={textLanguage(title)}>
      {entry.citation ? <Citation note={entry.citation} perform={perform} locale={locale} text={title} />
        : <strong>{title}</strong>}
      {entry.sources.map((source, i) => <Citation key={`${source.url}:${i}`} note={source} perform={perform} locale={locale} />)}
    </div>
    <p className="source-location" lang={textLanguage(entry.title)}>{document && <span>{type} · </span>}{entry.title}</p>
    {entry.text && <blockquote className="source-excerpt" lang={textLanguage(entry.text)}>{entry.text}</blockquote>}
  </li>;
}

function Results({ result, library, locale, perform }: {
  result: RecallResult; library: ShallowLibrary; locale: Locale; perform: Perform;
}) {
  const view = searchResults(result, library.engine.port, consolePreferences(locale));
  // The first passage the reader sees in the answer leads the evidence list.
  const entries = view.entries.sort((a, b) =>
    (a.citation?.number ?? Number.MAX_SAFE_INTEGER) - (b.citation?.number ?? Number.MAX_SAFE_INTEGER));
  return <div className="search-results">
    <section className="answer-section" aria-labelledby="result-answer">
      <header className="answer-heading">
        <h1 id="result-answer">{t(locale, 'answer')}</h1>
        <span className="search-library" lang={textLanguage(library.name)}><Icon name="book" />{library.name}</span>
      </header>
      {result.answer.trim() ? <p className="answer" lang={textLanguage(result.answer)}>{view.answer.map((part, i) => part.citation
        ? <sup key={i}><Citation note={part.citation} perform={perform} locale={locale} /></sup> : <span key={i}>{part.text}</span>)}</p>
        : <p className="muted">{t(locale, 'noAnswer')}</p>}
    </section>
    {entries.length > 0 ? <section className="result-evidence" aria-labelledby="result-evidence">
      <h2 id="result-evidence">{t(locale, 'evidence')}</h2>
      <ol className="result-entries">{entries.map(entry =>
        <Evidence key={entry.key} entry={entry} locale={locale} perform={perform} />
      )}</ol>
    </section> : <p className="muted no-evidence">{t(locale, 'noEvidence')}</p>}
  </div>;
}
/** Debounce the typing path. Enter and retry bypass the pause. */
export const SEARCH_IDLE_MS = 900;

type RequestState = { kind: 'waiting' } | { kind: 'searching' } | { kind: 'success'; result: RecallResult } | { kind: 'error'; reason: string };

function SearchRequest({ library, perform, query, locale, submitted }: {
  library: ShallowLibrary; perform: Perform; query: string; locale: Locale; submitted: number;
}) {
  const [reply, setReply] = useState<RequestState>({ kind: 'waiting' });
  const started = useRef(false);
  const mounted = useRef(false);
  const lastSubmitted = useRef(submitted);
  const name = library.name;
  const start = useCallback(() => {
    if (started.current) return;
    started.current = true;
    setReply({ kind: 'searching' });
    void search(name, query).then(
      result => { if (mounted.current) setReply({ kind: 'success', result }); },
      error => {
        if (!mounted.current) return;
        started.current = false;
        setReply({ kind: 'error', reason: String(error) });
      },
    );
  }, [name, query]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    const immediate = submitted !== lastSubmitted.current;
    lastSubmitted.current = submitted;
    const timer = setTimeout(start, immediate ? 0 : SEARCH_IDLE_MS);
    return () => clearTimeout(timer);
  }, [start, submitted]);

  if (reply.kind === 'success') return <Results result={reply.result} library={library} locale={locale} perform={perform} />;
  if (reply.kind === 'error') return <section className="pane-empty">
    <h1>{t(locale, 'searchFailed')}</h1>
    <p className="inline-error" role="alert">{reply.reason}</p>
    <button type="button" className="action-button" onClick={start}>
      <Icon name="sync" />{t(locale, 'retrySearch')}
    </button>
  </section>;
  return <section className="pane-empty">
    <h1>{t(locale, 'searchHeading')}</h1>
    <p className="query-status muted" role="status">
      {reply.kind === 'searching' && <span className="work-dot" />}
      {reply.kind === 'searching' ? t(locale, 'searching', { name }) : t(locale, 'waitToSearch')}
    </p>
  </section>;
}

export default function Search({ state, busy, perform, query, composing, locale, submitted }: {
  state: Snapshot; busy: boolean; perform: Perform; query: string; composing: boolean; locale: Locale; submitted: number;
}) {
  const library = currentLibrary(state);
  const question = query.trim();
  if (!library || !library.engine.up || !question || composing) return <section className="pane-empty">
    <h1>{t(locale, 'searchHeading')}</h1>
    <p className="muted">{t(locale, !library ? 'chooseHelp' : !library.engine.up ? 'engineOff' : 'searchHint')}</p>
    {library && !library.engine.up && <button type="button" className="action-button primary" disabled={busy}
      onClick={() => void perform(() => runAction({ kind: 'up' }), t(locale, 'started'))}>
      <Icon name="power" />{t(locale, 'startIt')}
    </button>}
  </section>;
  // Changing the library or question discards the old request's view and its response handler.
  return <SearchRequest key={JSON.stringify([library.name, library.engine.port, question])}
    library={library} perform={perform} query={question} locale={locale} submitted={submitted} />;
}
