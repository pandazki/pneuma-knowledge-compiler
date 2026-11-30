import { useId, useRef, useState } from 'react';
import { t, type Locale } from '../lib/i18n';
import { checkedTime } from '../lib/readouts';
import type { Snapshot } from '../lib/state';
import Icon from './Icon';

interface Status { text: string; error: boolean; id: number }

function Receipt({ status, locale, onDismiss }: { status: Status; locale: Locale; onDismiss: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const firstLine = status.text.split('\n', 1)[0];
  const preview = firstLine.length > 112 ? firstLine.slice(0, 112).trimEnd() + '…' : firstLine;
  const canExpand = status.error && preview !== status.text;
  return <div className={status.error ? 'footer-status error-status' : 'footer-status'}>
    <Icon name={status.error ? 'alert' : 'check'} />
    {canExpand ? <div className="footer-diagnostic">
      <span className="sr-only" role="alert">{status.text}</span>
      <span aria-hidden="true">{preview}</span>
      <button type="button" className="diagnostic-toggle" aria-expanded={expanded} aria-controls={detailsId}
        onClick={() => setExpanded(value => !value)}>
        {t(locale, expanded ? 'hideErrorDetails' : 'showErrorDetails')}
      </button>
      <p className="diagnostic-body" id={detailsId} hidden={!expanded} tabIndex={expanded ? 0 : undefined}>{status.text}</p>
    </div> : <span role={status.error ? 'alert' : 'status'} tabIndex={status.error ? 0 : undefined}>{status.text}</span>}
    <button type="button" className="dismiss-status" aria-label={t(locale, 'dismiss')} onClick={onDismiss}><Icon name="close" /></button>
  </div>;
}

export default function Footer({ state, busy, status, locale, settings, onSettings, onQuit, onDismiss }: {
  state: Snapshot; busy: boolean; status: Status | null;
  locale: Locale; settings: boolean; onSettings: () => void; onQuit: () => void; onDismiss: () => void;
}) {
  const settingsButton = useRef<HTMLButtonElement>(null);
  return <footer className="tray-footer">
    <div className="footer-readout">
      {status ? <Receipt key={status.id} status={status} locale={locale} onDismiss={() => {
        onDismiss();
        settingsButton.current?.focus();
      }} /> : <span role="status">{busy ? t(locale, 'applying') : state.fetched_at ? t(locale, 'checked', { time: checkedTime(state.fetched_at, locale) }) : t(locale, 'unavailable')}</span>}
    </div>
    <div className="footer-actions">
      <button ref={settingsButton} type="button" aria-controls="panel-body" aria-current={settings ? 'page' : undefined} onClick={onSettings}>
        <Icon name={settings ? 'book' : 'settings'} />{t(locale, settings ? 'back' : 'settings')}
      </button>
      <button type="button" onClick={onQuit}><Icon name="power" />{t(locale, 'quit')}</button>
    </div>
  </footer>;
}
