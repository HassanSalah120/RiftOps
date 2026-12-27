import type { LucideIcon } from 'lucide-react';
import { useEffect, useState, type ImgHTMLAttributes, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, CircleUserRound, Loader2 } from 'lucide-react';
import { ddProfileIcon } from '../api/ddragon.ts';

export type StatusTone = 'neutral' | 'live' | 'warning' | 'danger' | 'gold' | 'violet';

export function StatusBadge({
  tone = 'neutral',
  icon: Icon,
  children,
  pulse = false,
}: {
  tone?: StatusTone;
  icon?: LucideIcon;
  children: ReactNode;
  pulse?: boolean;
}) {
  return (
    <span className={`ro-status ro-status--${tone}`}>
      {Icon ? <Icon aria-hidden="true" /> : <i className={pulse ? 'is-pulsing' : ''} aria-hidden="true" />}
      <span>{children}</span>
    </span>
  );
}

export type FeedbackState = { tone: 'working' | 'success' | 'error' | 'info'; message: string } | null;

export function ActionFeedback({ state, className = '' }: { state: FeedbackState; className?: string }) {
  if (!state) return null;
  const Icon = state.tone === 'working' ? Loader2 : state.tone === 'success' ? CheckCircle2 : state.tone === 'error' ? AlertCircle : null;
  return (
    <div className={`ro-feedback ro-feedback--${state.tone} ${className}`} role="status" aria-live="polite">
      {Icon ? <Icon className={state.tone === 'working' ? 'animate-spin' : ''} aria-hidden="true" /> : <i aria-hidden="true" />}
      <span>{state.message}</span>
    </div>
  );
}

export function GlassPanel({
  as: Tag = 'div',
  elevated = false,
  className = '',
  children,
}: {
  as?: 'div' | 'section' | 'aside' | 'article';
  elevated?: boolean;
  specular?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tag className={`${elevated ? 'ro-glass-overlay' : 'ro-glass-panel'} ${className}`.trim()}>
      {children}
    </Tag>
  );
}

export function GlassModal({
  className = '',
  ariaLabel,
  ariaLabelledBy,
  children,
}: {
  className?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={`ro-glass-overlay ro-glass-modal rounded-xl ${className}`.trim()}
    >
      {children}
    </div>
  );
}

export function GlassButton({
  variant = 'primary',
  type = 'button',
  className = '',
  disabled = false,
  onClick,
  title,
  ariaLabel,
  children,
}: {
  variant?: 'primary' | 'secondary' | 'danger';
  type?: 'button' | 'submit' | 'reset';
  className?: string;
  disabled?: boolean;
  onClick?: () => void;
  title?: string;
  ariaLabel?: string;
  children: ReactNode;
}) {
  const variantClass =
    variant === 'primary'
      ? 'ro-btn-primary'
      : variant === 'danger'
        ? 'ro-btn-danger'
        : 'ro-btn-secondary';
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel}
      className={`${variantClass} ${className}`.trim()}
    >
      {children}
    </button>
  );
}

export function GlassToggle({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  className = '',
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`ro-glass-toggle ${checked ? 'is-on' : ''} ${className}`.trim()}
    >
      <span className="ro-glass-toggle__thumb" aria-hidden="true" />
    </button>
  );
}

export function WorkspaceSection({
  title,
  description,
  actions,
  children,
  className = '',
  id,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={`ro-section ${className}`}>
      <header className="ro-section__header">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {actions && <div className="ro-section__actions">{actions}</div>}
      </header>
      <div className="ro-section__body">{children}</div>
    </section>
  );
}

export function ContextPanel({
  title,
  description,
  children,
  footer,
  className = '',
}: {
  eyebrow: string;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <aside className={`ro-inspector ${className}`}>
      <header>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </header>
      <div className="ro-inspector__body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </aside>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  tone = 'neutral',
  size = 'default',
  className = '',
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  tone?: 'neutral' | 'error';
  size?: 'default' | 'compact';
  className?: string;
}) {
  return (
    <div className={`ro-empty ro-empty--${tone} ${size === 'compact' ? 'ro-empty--compact' : ''} ${className}`.trim()}>
      <span><Icon aria-hidden="true" /></span>
      <div><strong>{title}</strong><p>{description}</p></div>
      {action && <div className="ro-empty__action">{action}</div>}
    </div>
  );
}

type SafeImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
  src?: string | null;
  fallback?: ReactNode;
};

export function SafeImage({ src, fallback = null, onError, ...props }: SafeImageProps) {
  const [failed, setFailed] = useState(false);
  const cleanSrc = typeof src === 'string' ? src.trim() : '';
  useEffect(() => {
    setFailed(false);
  }, [cleanSrc]);

  if (!cleanSrc || failed) {
    return <>{fallback}</>;
  }
  return (
    <img
      {...props}
      src={cleanSrc}
      onError={(event) => {
        setFailed(true);
        onError?.(event);
      }}
    />
  );
}

export function ProfileAvatar({
  iconId,
  version = '',
  alt = '',
  size = 40,
  className = '',
  fallbackClassName = 'w-full h-full flex items-center justify-center text-cyan-300',
  fallback,
  loading = 'lazy',
}: {
  iconId?: number | null;
  version?: string;
  alt?: string;
  size?: number;
  className?: string;
  fallbackClassName?: string;
  fallback?: ReactNode;
  loading?: 'lazy' | 'eager';
}) {
  const src = iconId !== undefined && iconId !== null && iconId >= 0 ? ddProfileIcon(version, iconId) : '';
  const defaultFallback = (
    <span className={fallbackClassName} aria-hidden={alt === '' ? true : undefined}>
      <CircleUserRound style={{ width: Math.max(16, Math.round(size * 0.52)), height: Math.max(16, Math.round(size * 0.52)) }} />
    </span>
  );
  return (
    <SafeImage
      src={src}
      alt={alt}
      width={size}
      height={size}
      loading={loading}
      className={className}
      fallback={fallback ?? defaultFallback}
    />
  );
}

export function WorkspaceSwitcher<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ value: T; label: string; description: string; icon: LucideIcon }>;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <nav className="ro-workspace-switcher" aria-label={label}>
      {options.map((option) => {
        const Icon = option.icon;
        const active = option.value === value;
        return (
          <button type="button" key={option.value} className={active ? 'is-active' : ''} onClick={() => onChange(option.value)} aria-current={active ? 'page' : undefined}>
            <Icon aria-hidden="true" />
            <span><strong>{option.label}</strong><small>{option.description}</small></span>
          </button>
        );
      })}
    </nav>
  );
}
