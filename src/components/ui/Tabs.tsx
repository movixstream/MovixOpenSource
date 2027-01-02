// Les onglets du site, les seuls : défilent au doigt sur téléphone,
// soulignement rouge qui glisse d'un onglet à l'autre, flèches au clavier.

import { useId, useRef, type KeyboardEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { nextTabIndex, tabId, tabPanelId } from './tabNavigation';

export interface Tab<Id extends string> {
  id: Id;
  label: string;
  /** Petit texte gris après le nom : un total, ou le choix en cours. */
  count?: number | string;
}

interface TabsProps<Id extends string> {
  tabs: Tab<Id>[];
  active: Id;
  onChange: (id: Id) => void;
  /** Nom lu par les lecteurs d'écran. */
  label: string;
  /** Relie chaque onglet à sa zone (`tabId`, `tabPanelId`). */
  id?: string;
  className?: string;
}

export function Tabs<Id extends string>({ tabs, active, onChange, label, id, className }: TabsProps<Id>) {
  const reduceMotion = useReducedMotion();
  const underline = useId();
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: KeyboardEvent, index: number) => {
    const next = nextTabIndex(event.key, index, tabs.length);
    if (next < 0) return;
    event.preventDefault();
    buttons.current[next]?.focus();
    onChange(tabs[next].id);
  };

  return (
    <div className={cn('max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', className)}>
      <div role="tablist" aria-label={label} className="flex min-w-max gap-1 sm:gap-2">
        {tabs.map((tab, index) => {
          const selected = tab.id === active;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                buttons.current[index] = node;
              }}
              id={id && tabId(id, tab.id)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={id && selected ? tabPanelId(id, tab.id) : undefined}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(tab.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              className={`relative flex h-12 items-center gap-2 rounded-t-md px-3 text-[15px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70 ${selected ? 'text-white' : 'text-white/55 hover:text-white'}`}
            >
              <span className="whitespace-nowrap">{tab.label}</span>
              {tab.count !== undefined && (
                <span className={`whitespace-nowrap tabular-nums text-sm ${selected ? 'text-white/70' : 'text-white/35'}`}>{tab.count}</span>
              )}
              {selected && (
                <motion.span
                  layoutId={underline}
                  transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 36 }}
                  className="absolute inset-x-3 bottom-0 h-[3px] rounded-full bg-red-600"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
