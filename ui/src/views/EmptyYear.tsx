import type { EntityMeta } from '../lib/types';
import { Button, CodeLine, EmptyState } from '../components/ui';
import { Icon } from '../components/Icon';

export function EmptyYearOnboarding({
  entity,
  onNavigate,
}: {
  entity: EntityMeta;
  onNavigate: (view: string) => void;
}) {
  return (
    <div className="onboarding">
      <div className="onboarding-hero">
        <span className="onboarding-mark" aria-hidden="true">
          <Icon name="documents" size={28} />
        </span>
        <h1>Noch keine Daten für {entity.name}</h1>
        <p>
          Sobald Buchungen vorliegen, erscheinen hier Kennzahlen, der Jahresverlauf und alle Prüfschritte. Der Import
          ist lokal und dauert nur wenige Sekunden.
        </p>
      </div>

      <ol className="onboarding-steps">
        <li className="onboarding-step">
          <span className="step-num" aria-hidden="true">
            1
          </span>
          <div className="step-body">
            <h2>Kontoauszug importieren</h2>
            <p>
              Lade eine CAMT-XML-Datei deiner Bank hoch oder einen PayPal-, Qonto- oder Amazon-Export. Die Buchungen
              werden im Container gespeichert und dem gewählten Jahr zugeordnet.
            </p>
            <div className="step-actions">
              <Button variant="primary" icon="upload" onClick={() => onNavigate('accounts')}>
                Zu den Konten
              </Button>
            </div>
            <div className="step-cli">
              <span>Alternativ per Kommandozeile im Container:</span>
              <CodeLine command="steuer transactions import <kontoauszug.xml>" />
            </div>
          </div>
        </li>
        <li className="onboarding-step">
          <span className="step-num" aria-hidden="true">
            2
          </span>
          <div className="step-body">
            <h2>Belege ergänzen</h2>
            <p>
              Rechnungen und Belege als PDF oder Bild hochladen und den Buchungen zuordnen. Damit steigen
              Belegquote und Aussagekraft der Auswertung.
            </p>
            <div className="step-actions">
              <Button variant="secondary" icon="file" onClick={() => onNavigate('documents')}>
                Zu den Belegen
              </Button>
            </div>
          </div>
        </li>
        <li className="onboarding-step">
          <span className="step-num" aria-hidden="true">
            3
          </span>
          <div className="step-body">
            <h2>Steuer prüfen und exportieren</h2>
            <p>
              EÜR, Umsatzsteuer und weitere Formulare werden aus den Buchungen berechnet. Die Prüfschritte zeigen,
              was vor der Abgabe noch offen ist.
            </p>
            <div className="step-actions">
              <Button variant="secondary" icon="tax" onClick={() => onNavigate('taxes')}>
                Zur Steuer-Übersicht
              </Button>
            </div>
          </div>
        </li>
      </ol>

      <div className="note-box">
        <Icon name="info" size={18} />
        <p>
          Unterstützte Importformate: CAMT XML (.xml), PayPal CSV, Qonto XLSX sowie Amazon CSV. Nach dem ersten
          Import erscheint das Jahr automatisch in der Jahresauswahl.
        </p>
      </div>
    </div>
  );
}

export function NoYearState({
  entity,
  onNavigate,
  icon = 'calendar',
  title = 'Für dieses Jahr liegen noch keine Daten vor',
}: {
  entity: EntityMeta;
  onNavigate: (view: string) => void;
  icon?: 'calendar' | 'documents' | 'tax' | 'bookings' | 'info';
  title?: string;
}) {
  return (
    <EmptyState
      icon={icon}
      title={title}
      text={
        <>
          {entity.name} hat noch kein Jahr mit Buchungen. Importiere zuerst einen Kontoauszug – danach stehen
          Buchungen, Belege und Steuerauswertungen automatisch bereit.
        </>
      }
      action={
        <Button variant="primary" icon="upload" onClick={() => onNavigate('accounts')}>
          Kontoauszug importieren
        </Button>
      }
    />
  );
}
