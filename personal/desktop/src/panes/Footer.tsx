import { t, type Locale } from '../lib/i18n';
import { checkedTime } from '../lib/readouts';
import type { Snapshot } from '../lib/state';
import Icon from './Icon';

export default function Footer({ state, busy, status, locale, settings, onSettings, onQuit, onDismiss }: {
  state: Snapshot; busy: boolean; status: { text: string; error: boolean; id: number } | null;
  locale: Locale; settings: boolean; onSettings: () => void; onQuit: () => void; onDismiss: () => void;
}) {
  return <footer className="tray-footer">
    <div className="footer-readout">
      {status ? <div key={status.id} className={status.error ? 'footer-status error-status' : 'footer-status'}>
        <Icon name={status.error ? 'alert' : 'check'} />
        <span role={status.error ? 'alert' : 'status'} tabIndex={status.error ? 0 : undefined}>{status.text}</span>
        <button type="button" className="dismiss-status" aria-label={t(locale, 'dismiss')} onClick={onDismiss}><Icon name="close" /></button>
      </div> : <span role="status">{busy ? t(locale, 'applying') : state.fetched_at ? t(locale, 'checked', { time: checkedTime(state.fetched_at, locale) }) : t(locale, 'unavailable')}</span>}
    </div>
    <div className="footer-actions">
      <button type="button" aria-controls="panel-body" aria-current={settings ? 'page' : undefined} onClick={onSettings}>
        <Icon name={settings ? 'book' : 'settings'} />{t(locale, settings ? 'back' : 'settings')}
      </button>
      <button type="button" onClick={onQuit}><Icon name="power" />{t(locale, 'quit')}</button>
    </div>
  </footer>;
}
