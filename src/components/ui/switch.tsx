import * as React from 'react';
import { cn } from '@/lib/utils';

type SwitchSize = 'sm' | 'default';

const DIMS = {
    sm: { track: 'h-5 w-9', thumb: 'h-3.5 w-3.5', translate: 'translate-x-4' },
    default: { track: 'h-6 w-11', thumb: 'h-4 w-4', translate: 'translate-x-5' },
} as const;

const track = (checked: boolean, size: SwitchSize) => cn(
    'relative inline-flex shrink-0 items-center rounded-full border-2 border-transparent',
    'transition-colors duration-200 ease-in-out motion-reduce:transition-none',
    DIMS[size].track,
    checked ? 'bg-red-600' : 'bg-white/20',
);

const Thumb = ({ checked, size }: { checked: boolean; size: SwitchSize }) => (
    <span
        aria-hidden="true"
        className={cn(
            'pointer-events-none inline-block transform rounded-full bg-white shadow-lg ring-0',
            'transition-transform duration-200 ease-in-out motion-reduce:transition-none',
            DIMS[size].thumb,
            checked ? DIMS[size].translate : 'translate-x-0.5',
        )}
    />
);

/** Le dessin seul, quand toute la ligne est déjà le bouton `role="switch"`. */
export const SwitchMark = ({ checked, size = 'default' }: { checked: boolean; size?: SwitchSize }) => (
    <span aria-hidden="true" className={track(checked, size)}><Thumb checked={checked} size={size} /></span>
);

export interface SwitchProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'type' | 'role'> {
    checked: boolean;
    onCheckedChange: (next: boolean) => void;
    size?: SwitchSize;
}

/** L'interrupteur du site, le seul. */
const Switch = React.forwardRef<HTMLButtonElement, SwitchProps>(
    ({ checked, onCheckedChange, disabled, className, size = 'default', ...props }, ref) => (
        <button
            {...props}
            ref={ref}
            type="button"
            role="switch"
            aria-checked={checked}
            disabled={disabled}
            onClick={() => onCheckedChange(!checked)}
            className={cn(
                track(checked, size),
                'cursor-pointer',
                !checked && 'hover:bg-white/30',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black',
                'disabled:cursor-not-allowed disabled:opacity-50',
                // La zone à toucher reste de 44 px de haut, autour du dessin.
                "after:absolute after:-inset-x-2 after:-inset-y-3 after:content-['']",
                className,
            )}
        >
            <Thumb checked={checked} size={size} />
        </button>
    ),
);
Switch.displayName = 'Switch';

export { Switch };
