import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { detailsButtonClass, type DetailsButtonSkin } from './detailsButtonClass';

interface DetailsButtonLook extends DetailsButtonSkin {
  /** Icône lucide avant le texte. */
  icon?: ReactNode;
  /** Icône lucide après le texte (flèche d'un lien). */
  trailingIcon?: ReactNode;
  /** Texte secondaire après un filet : temps de reprise, pourcentage estimé. */
  detail?: ReactNode;
  /** Avancement de 0 à 1 : dessine la barre au bas du bouton. */
  progress?: number | null;
}

export type DetailsButtonProps = DetailsButtonLook & ButtonHTMLAttributes<HTMLButtonElement>;

export interface DetailsLinkButtonProps extends DetailsButtonLook {
  /** Route interne ouverte par le lien. */
  to: string;
  className?: string;
  children: ReactNode;
}

function ButtonContent({ icon, trailingIcon, detail, progress, children }: DetailsButtonLook & { children: ReactNode }) {
  const ratio = typeof progress === 'number' && Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : null;
  return (
    <>
      {icon}
      {children}
      {detail && (
        <small className="ml-0.5 border-l border-white/35 pl-[11px] text-[13px] font-medium tabular-nums opacity-90 md:pl-3">
          {detail}
        </small>
      )}
      {trailingIcon}
      {ratio !== null && (
        <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1 bg-black/35">
          <span className="block h-full bg-white" style={{ width: `${ratio * 100}%` }} />
        </span>
      )}
    </>
  );
}

/** Bouton des fiches : principal rouge avec temps et barre d'avancement, ou translucide. */
export const DetailsButton = forwardRef<HTMLButtonElement, DetailsButtonProps>(function DetailsButton(
  { variant, size, icon, trailingIcon, detail, progress, className, children, type = 'button', ...rest }, ref,
) {
  return (
    <button ref={ref} type={type} className={detailsButtonClass({ variant, size }, className)} {...rest}>
      <ButtonContent icon={icon} trailingIcon={trailingIcon} detail={detail} progress={progress}>{children}</ButtonContent>
    </button>
  );
});

/** Même habillage que `DetailsButton`, pour un lien vers une autre page du site. */
export function DetailsLinkButton({ to, variant, size, icon, trailingIcon, detail, progress, className, children }: DetailsLinkButtonProps) {
  return (
    <Link to={to} className={detailsButtonClass({ variant, size }, className)}>
      <ButtonContent icon={icon} trailingIcon={trailingIcon} detail={detail} progress={progress}>{children}</ButtonContent>
    </Link>
  );
}

export default DetailsButton;
