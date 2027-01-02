// Briques visuelles de la page profil : un seul accent (rouge thémable),
// surfaces plates en white/5, boutons communs du site, aucune ombre ni dégradé
// (sauf le voile sombre posé sur une photo pour lire le texte).

import React from 'react';
import { Loader2 } from 'lucide-react';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { Button as CommonButton, type ButtonProps } from '@/components/ui/button';
import { buttonClass } from '@/components/ui/buttonClass';
import { cn } from '@/lib/utils';

interface ProfileButtonProps extends ButtonProps {
  loading?: boolean;
  /**
   * Action en cours sans désactiver le bouton : sablier, aria-disabled et
   * clics ignorés, mais le focus clavier reste dessus (un bouton `disabled`
   * le perd et le renvoie sur <body>).
   */
  pending?: boolean;
}

/** Bouton commun, avec l'attente (sablier) en plus. */
export const Button = React.forwardRef<HTMLButtonElement, ProfileButtonProps>(
  ({ variant = 'secondary', loading = false, pending = false, className = '', children, disabled, type = 'button', onClick, ...rest }, ref) => (
    <CommonButton
      ref={ref}
      type={type}
      variant={variant}
      disabled={disabled || loading}
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      onClick={pending ? (event) => event.preventDefault() : onClick}
      className={cn('shrink-0 gap-2', pending && 'cursor-progress opacity-70', className)}
      {...rest}
    >
      {(loading || pending) && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </CommonButton>
  ),
);
Button.displayName = 'ProfileButton';

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  tone?: 'dark' | 'light' | 'danger';
}

/** Bouton rond à icône seule ; `label` sert d'aria-label et d'infobulle. */
export function IconButton({ label, tone = 'dark', className = '', children, type = 'button', ...rest }: IconButtonProps) {
  const tones = {
    dark: 'bg-black/70 text-white hover:bg-black',
    light: 'bg-white/10 text-white hover:bg-white/[0.16] [&_svg]:opacity-80 hover:[&_svg]:opacity-100',
    danger: 'bg-black/70 text-white hover:bg-red-600',
  };
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-[background-color,color,transform] duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${tones[tone]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

/** Attente commune du site ; `className` ajuste seulement la place autour. */
export function Spinner({ label, className }: { label?: string; className?: string }) {
  return (
    <div className={cn('flex items-center justify-center gap-3 py-20 text-sm text-white/60', className)} role="status">
      <Loader2 className="h-6 w-6 animate-spin text-red-500" aria-hidden="true" />
      {label && <span>{label}</span>}
    </div>
  );
}

interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description?: string;
  /** `pending` : action en cours (bouton seulement, voir Button). */
  action?: { label: string; to?: string; onClick?: () => void; pending?: boolean };
  /** Contenu en plus sous la description (détail d'une erreur…). */
  children?: React.ReactNode;
}

export function EmptyState({ icon, title, description, action, children }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-4 px-6 py-10 text-center">
      <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-white/10 text-gray-300 [&>svg]:h-6 [&>svg]:w-6">
        {icon}
      </span>
      <div className="min-w-0">
        <h3 className="text-lg font-semibold text-white">{title}</h3>
        {description && <p className="mt-1 max-w-xl text-[15px] leading-relaxed text-white/60">{description}</p>}
        {children}
      </div>
      {action && (action.to ? (
        <Link to={action.to} className={buttonClass({}, 'shrink-0')}>{action.label}</Link>
      ) : (
        <Button variant="default" onClick={action.onClick} pending={action.pending}>{action.label}</Button>
      ))}
    </div>
  );
}

export type TicketTone = 'default' | 'accent' | 'light';

/** Rythme des talons dans une grille : surtout sombres, un rouge et un blanc de temps en temps. */
export const ticketToneAt = (index: number): TicketTone => (index % 7 === 3 ? 'accent' : index % 7 === 6 ? 'light' : 'default');

const STRIP_TONES: Record<TicketTone, { strip: string; meta: string }> = {
  default: { strip: 'bg-white/5 text-white', meta: 'text-white/55' },
  accent: { strip: 'bg-red-600 text-white', meta: 'text-white/80' },
  light: { strip: 'bg-white text-black', meta: 'text-black/60' },
};

interface PosterTicketProps {
  title: string;
  poster: string;
  /** Icône affichée quand il n'y a pas d'affiche. */
  fallbackIcon?: React.ReactNode;
  metaLeft?: React.ReactNode;
  metaRight?: React.ReactNode;
  tone?: TicketTone;
  /** Lien (navigation) ou action au clic sur l'affiche. */
  to?: string;
  onOpen?: () => void;
  /** Boutons posés en haut à droite de l'affiche. */
  actions?: React.ReactNode;
  /** Pastille en haut à gauche (épisode, numéro…). */
  badge?: React.ReactNode;
  /** Barre de progression 0–100 au bas de l'affiche. */
  progress?: number;
  selected?: boolean;
  children?: React.ReactNode;
}

/**
 * Affiche + talon de ticket : le talon porte le titre et deux infos courtes,
 * séparé de l'affiche par une ligne perforée et deux encoches.
 */
export function PosterTicket({
  title,
  poster,
  fallbackIcon,
  metaLeft,
  metaRight,
  tone = 'default',
  to,
  onOpen,
  actions,
  badge,
  progress,
  selected = false,
  children,
}: PosterTicketProps) {
  const [failed, setFailed] = React.useState(false);
  const colors = STRIP_TONES[tone];
  const showImage = poster && !failed;

  const art = (
    <div className="relative aspect-[2/3] overflow-hidden rounded-t-lg bg-gray-900">
      {showImage ? (
        <img
          src={poster}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03] motion-reduce:transition-none"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-4 text-center">
          <span className="text-white opacity-40 [&>svg]:h-9 [&>svg]:w-9">{fallbackIcon}</span>
          <span className="line-clamp-3 text-sm font-medium text-white/80">{title}</span>
        </div>
      )}
      {typeof progress === 'number' && progress > 0 && (
        <span className="absolute inset-x-0 bottom-0 h-1 bg-black/60" aria-hidden="true">
          <span className="block h-full bg-red-600" style={{ width: `${Math.min(100, Math.max(0, progress))}%` }} />
        </span>
      )}
    </div>
  );

  const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black rounded-t-lg';

  return (
    <article className={`group relative flex flex-col ${selected ? 'ring-2 ring-red-600 ring-offset-2 ring-offset-black rounded-lg' : ''}`}>
      {to ? (
        <Link to={to} aria-label={title} className={`block ${focusRing}`}>{art}</Link>
      ) : onOpen ? (
        <button type="button" onClick={onOpen} aria-label={title} aria-expanded={selected} className={`block w-full text-left ${focusRing}`}>{art}</button>
      ) : art}

      {badge && <div className="pointer-events-none absolute left-2 top-2">{badge}</div>}
      {actions && (
        <div className="absolute right-2 top-2 flex gap-1.5 opacity-100 transition-opacity duration-150 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
          {actions}
        </div>
      )}

      <div className={`relative rounded-b-lg px-3 pb-3 pt-3 ${colors.strip}`}>
        {/* Perforation et encoches du talon */}
        <span aria-hidden="true" className="absolute inset-x-3 top-0 border-t-2 border-dotted border-black/45" />
        <span aria-hidden="true" className="absolute -left-1.5 -top-1.5 h-3 w-3 rounded-full bg-black" />
        <span aria-hidden="true" className="absolute -right-1.5 -top-1.5 h-3 w-3 rounded-full bg-black" />
        <p className="line-clamp-1 text-sm font-medium" title={title}>{title}</p>
        {(metaLeft || metaRight) && (
          <p className={`mt-0.5 flex items-center justify-between gap-2 text-[13px] tabular-nums ${colors.meta}`}>
            <span className="truncate">{metaLeft}</span>
            {metaRight && <span className="shrink-0">{metaRight}</span>}
          </p>
        )}
      </div>
      {children}
    </article>
  );
}

/** Pastille sombre lisible sur une affiche. */
export function PosterBadge({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex items-center gap-1 rounded-full bg-black/75 px-2.5 py-1 text-xs font-medium text-white tabular-nums">{children}</span>;
}

/** Grille d'affiches commune à tous les onglets. */
export function PosterGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">{children}</div>;
}
