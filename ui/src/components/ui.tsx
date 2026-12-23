import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { Icon, type IconName } from './Icon';

/* ── Buttons ─────────────────────────────────────────────────────────────────── */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', extra = ''): string {
  return `btn btn--${variant} btn--${size}${extra ? ` ${extra}` : ''}`;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  loading = false,
  className = '',
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  loading?: boolean;
}) {
  return (
    <button
      type={type}
      className={buttonClass(variant, size, className)}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? (
        <Icon name="spinner" size={size === 'sm' ? 15 : 17} className="icon-spin" />
      ) : icon ? (
        <Icon name={icon} size={size === 'sm' ? 15 : 17} />
      ) : null}
      {children != null && children !== false ? <span>{children}</span> : null}
    </button>
  );
}

/* ── Panels / Karten ─────────────────────────────────────────────────────────── */

export function Panel({
  title,
  subtitle,
  action,
  className = '',
  padded = true,
  children,
  id,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  className?: string;
  padded?: boolean;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section className={`panel${padded ? '' : ' panel--flush'}${className ? ` ${className}` : ''}`} id={id}>
      {(title || action) && (
        <header className="panel-head">
          <div className="panel-head-text">
            {title && <h2 className="panel-title">{title}</h2>}
            {subtitle && <p className="panel-sub">{subtitle}</p>}
          </div>
          {action && <div className="panel-action">{action}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/* ── Badges ──────────────────────────────────────────────────────────────────── */

export type Tone = 'neutral' | 'ok' | 'warn' | 'danger' | 'negative' | 'info' | 'brand';

export function Badge({ tone = 'neutral', children, className = '' }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={`badge badge--${tone}${className ? ` ${className}` : ''}`}>{children}</span>;
}

export function statusTone(status: string): Tone {
  switch (status) {
    case 'ok':
    case 'done':
      return 'ok';
    case 'warn':
    case 'payment':
      return 'warn';
    case 'blocked':
    case 'error':
    case 'danger':
      return 'danger';
    case 'info':
      return 'info';
    default:
      return 'neutral';
  }
}

export function StatusIcon({ status, size = 20 }: { status: string; size?: number }) {
  const tone = statusTone(status);
  const name: IconName =
    status === 'ok' || status === 'done'
      ? 'check'
      : status === 'blocked' || status === 'error'
        ? 'alertCircle'
        : status === 'warn'
          ? 'alertTriangle'
          : status === 'info'
            ? 'info'
            : 'check';
  return (
    <span className={`status-icon status-icon--${tone}`} aria-hidden="true">
      <Icon name={name} size={size} />
    </span>
  );
}

/* ── Page header ─────────────────────────────────────────────────────────────── */

export function PageHeader({
  title,
  subtitle,
  actions,
  onRefresh,
  refreshing = false,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  return (
    <header className="page-head">
      <div className="page-head-text">
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      <div className="page-actions">
        {actions}
        {onRefresh && (
          <Button
            variant="ghost"
            size="sm"
            icon="refresh"
            onClick={onRefresh}
            aria-label="Daten aktualisieren"
            title="Daten aktualisieren"
            className={refreshing ? 'is-refreshing' : ''}
          >
            <span className="hide-sm">Aktualisieren</span>
          </Button>
        )}
      </div>
    </header>
  );
}

/* ── Loading / Error / Empty ─────────────────────────────────────────────────── */

export function Spinner({ label = 'Wird geladen' }: { label?: string }) {
  return (
    <span className="spinner-wrap" role="status" aria-live="polite">
      <Icon name="spinner" size={18} className="icon-spin" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function Skeleton({ lines = 3, className = '' }: { lines?: number; className?: string }) {
  return (
    <div className={`skeleton${className ? ` ${className}` : ''}`} aria-hidden="true">
      {Array.from({ length: lines }).map((_, i) => (
        <span key={i} className="skeleton-line" style={{ width: `${i === lines - 1 ? 62 : 100 - i * 8}%` }} />
      ))}
    </div>
  );
}

export function ErrorPanel({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="state-box state-box--error" role="alert">
      <span className="state-icon">
        <Icon name="alertCircle" size={24} />
      </span>
      <div className="state-text">
        <h2>Daten konnten nicht geladen werden</h2>
        <p>{message}</p>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" icon="refresh" onClick={onRetry}>
          Erneut versuchen
        </Button>
      )}
    </div>
  );
}

export function EmptyState({
  icon = 'info',
  title,
  text,
  action,
}: {
  icon?: IconName;
  title: string;
  text?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="state-box state-box--empty">
      <span className="state-icon">
        <Icon name={icon} size={26} />
      </span>
      <div className="state-text">
        <h2>{title}</h2>
        {text && <p>{text}</p>}
      </div>
      {action && <div className="state-action">{action}</div>}
    </div>
  );
}

/* ── Form controls ───────────────────────────────────────────────────────────── */

export function Field({
  label,
  hint,
  htmlFor,
  children,
  className = '',
}: {
  label: string;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`field${className ? ` ${className}` : ''}`}>
      <label className="field-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint && <p className="field-hint">{hint}</p>}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className={`toggle-row${disabled ? ' is-disabled' : ''}`}>
      <div className="toggle-text">
        <span className="toggle-label" id={`toggle-${label.replace(/\s+/g, '-')}`}>
          {label}
        </span>
        {description && <p className="toggle-desc">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`toggle-${label.replace(/\s+/g, '-')}`}
        className={`toggle${checked ? ' is-on' : ''}`}
        onClick={() => onChange(!checked)}
        disabled={disabled}
      >
        <span className="toggle-thumb" aria-hidden="true" />
      </button>
    </div>
  );
}

/* ── Kopieren ────────────────────────────────────────────────────────────────── */

export function CopyButton({ text, label = 'Kopieren' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  const copy = async () => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Button variant="ghost" size="sm" icon={copied ? 'check' : 'copy'} onClick={copy} aria-live="polite">
      {copied ? 'Kopiert' : label}
    </Button>
  );
}

/* ── Code-Snippet ────────────────────────────────────────────────────────────── */

export function CodeLine({ command }: { command: string }) {
  return (
    <div className="code-line">
      <code>{command}</code>
      <CopyButton text={command} />
    </div>
  );
}
