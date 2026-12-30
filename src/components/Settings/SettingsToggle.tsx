import type { ButtonHTMLAttributes } from 'react';

interface SettingsToggleProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'color'> {
  checked: boolean;
  onToggle: () => void;
}

/** Shared with the appearance settings (scroll position, background, etc.). */
export function SettingsToggle({ checked, onToggle, className = '', ...props }: SettingsToggleProps) {
  return (
    <button
      {...props}
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className={`relative ml-4 w-14 h-8 rounded-full transition-colors duration-300 flex-shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none ${checked ? 'bg-red-600' : 'bg-white/20'} ${className}`}
    >
      <span
        aria-hidden="true"
        className={`absolute top-1 left-1 w-6 h-6 bg-white rounded-full shadow-md transform transition-transform duration-300 motion-reduce:transition-none ${checked ? 'translate-x-6' : 'translate-x-0'}`}
      />
    </button>
  );
}
