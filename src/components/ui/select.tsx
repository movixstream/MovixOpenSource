import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check, ChevronDown, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getOverlayPortalRoot } from '@/utils/overlayPortal';
import { isTvPlatform } from '@/utils/tvPlatform';
import { DETAILS_FOCUS, DETAILS_PRESS } from '@/components/details/layout';
import { DETAILS_EASE_OUT } from '@/components/details/motion';

export interface SelectOption {
  value: string;
  label: string;
  icon?: ReactNode;
  /** Petit nombre à droite (épisodes, images…). */
  count?: number;
  /** Nombre écrit en entier (« 23 épisodes ») : affiché en pastille à la place du nombre seul. */
  countLabel?: string;
  /** Ligne mise à part en tête (« Toutes les langues ») : masquée pendant une recherche. */
  pinned?: boolean;
  /** Autres textes qui retrouvent la ligne (code de langue…), en plus du libellé. */
  keywords?: string[];
}

export interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  /** Texte du bouton quand rien n'est choisi, et nom accessible de la liste. */
  placeholder?: string;
  searchLabel?: string;
  emptyLabel?: string;
  /** Nom accessible, si aucun texte visible ne l'annonce. */
  'aria-label'?: string;
  id?: string;
  disabled?: boolean;
  /** Icône posée devant le libellé du bouton. */
  icon?: ReactNode;
  /** Au-delà de ce nombre de lignes, la liste se filtre au clavier. */
  searchThreshold?: number;
  /** Bouton à la largeur de son texte, liste au moins aussi large (saisons). */
  fit?: boolean;
  /** Liste chargée par morceaux : appelé près du bas. */
  onReachEnd?: () => void;
  /** Ligne sous la liste (chargement de la suite). */
  footer?: ReactNode;
  className?: string;
  triggerClassName?: string;
}

const GAP = 8;
const MARGIN = 12;
const MAX_HEIGHT = 352;
/** Place qui suffit sous le bouton : en dessous, la liste s'ouvre vers le haut. */
const ENOUGH = 240;

/** Normalise pour la recherche : sans casse ni accents. */
const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * La liste de choix du site, la seule. Au-delà de `searchThreshold` lignes, un
 * champ de recherche apparaît. Pilotage au clavier : flèches, Début, Fin,
 * Entrée, Échap. La page défile toujours, menu ouvert : seule la liste garde la
 * molette quand on est dessus (`data-lenis-prevent`).
 */
export function Select({
  value,
  options,
  onChange,
  placeholder: placeholderProp,
  searchLabel: searchLabelProp,
  emptyLabel: emptyLabelProp,
  'aria-label': ariaLabel,
  id,
  disabled = false,
  icon,
  searchThreshold = 6,
  fit = false,
  onReachEnd,
  footer,
  className,
  triggerClassName,
}: SelectProps) {
  const { t } = useTranslation();
  const placeholder = placeholderProp ?? t('common.select');
  const searchLabel = searchLabelProp ?? t('common.searchPlaceholder');
  const emptyLabel = emptyLabelProp ?? t('common.noResults');
  const reduceMotion = useReducedMotion();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<CSSProperties & { above: boolean }>({ above: false });

  const selected = options.find((option) => option.value === value);
  const hasSearch = options.length > searchThreshold;
  const visible = useMemo(() => {
    const needle = fold(query.trim());
    if (!needle) return options;
    return options.filter((option) => !option.pinned
      && (fold(option.label).includes(needle) || option.keywords?.some((keyword) => fold(keyword) === needle)));
  }, [options, query]);

  const close = (focusTrigger = false) => {
    setOpen(false);
    setQuery('');
    if (focusTrigger) triggerRef.current?.focus();
  };

  const choose = (next: string) => {
    onChange(next);
    close(true);
  };

  // Le panneau est posé hors de la page : une fenêtre qui défile ou le plein
  // écran ne le coupent pas. Il s'ouvre vers le haut quand le bas manque.
  const place = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const below = window.innerHeight - rect.bottom - GAP - MARGIN;
    const above = rect.top - GAP - MARGIN;
    const height = Math.min(panelRef.current?.scrollHeight ?? ENOUGH, ENOUGH);
    const up = below < height && above > below;
    const width = Math.max(rect.width, Math.min(panelRef.current?.offsetWidth ?? 0, window.innerWidth - 2 * MARGIN));
    setPosition({
      above: up,
      left: Math.max(MARGIN, Math.min(rect.left, window.innerWidth - width - MARGIN)),
      minWidth: Math.min(rect.width, window.innerWidth - 2 * MARGIN),
      maxHeight: Math.min(MAX_HEIGHT, up ? above : below),
      ...(up ? { bottom: window.innerHeight - rect.top + GAP } : { top: rect.bottom + GAP }),
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place]);

  // À l'ouverture : la ligne choisie est mise en avant, la recherche prend le
  // focus avec une souris (au doigt, le clavier virtuel couvrirait la liste).
  useEffect(() => {
    if (!open) return;
    setActiveIndex(Math.max(0, options.findIndex((option) => option.value === value)));
    if (hasSearch && window.matchMedia?.('(pointer: fine)').matches) searchRef.current?.focus({ preventScroll: true });
    // Seulement à l'ouverture : la sélection ne change pas liste ouverte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => { setActiveIndex(0); }, [query]);

  // Garder la ligne active visible. On ne fait défiler que la liste :
  // `scrollIntoView` déplacerait aussi la page.
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    if (!list || !row) return;
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop - 6;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight + 6;
    }
  }, [activeIndex, open]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !panelRef.current?.contains(target)) close();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  const handleKeyDown = (event: KeyboardEvent) => {
    if (!open) {
      // À la télé, les flèches servent à passer d'un élément à l'autre : OK ouvre.
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !isTvPlatform()) {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => Math.min(visible.length - 1, index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
    } else if (event.key === 'Home' && event.target === triggerRef.current) {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End' && event.target === triggerRef.current) {
      event.preventDefault();
      setActiveIndex(visible.length - 1);
    } else if (event.key === 'Enter') {
      const option = visible[activeIndex];
      if (option) {
        event.preventDefault();
        choose(option.value);
      }
    } else if (event.key === 'Tab') {
      // Depuis la recherche, Tab repart du bouton : la liste est posée hors de la page.
      close(true);
    }
  };

  const optionId = (option: SelectOption) => `${listId}-${option.value.replace(/\s+/g, '_')}`;
  const { above, ...panelStyle } = position;
  const activeId = open && visible[activeIndex] ? optionId(visible[activeIndex]) : undefined;

  return (
    <div ref={rootRef} className={cn('relative', fit && 'inline-block max-w-full', className)} onKeyDown={handleKeyDown}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel ? `${ariaLabel} : ${selected?.label ?? placeholder}` : selected ? undefined : placeholder}
        aria-activedescendant={hasSearch ? undefined : activeId}
        onClick={() => (open ? close() : setOpen(true))}
        className={cn(
          'flex h-10 items-center justify-between gap-2 rounded-lg border px-3 text-sm text-white disabled:cursor-not-allowed disabled:opacity-50',
          fit ? 'max-w-full' : 'w-full',
          open ? 'border-white/20 bg-white/10' : 'border-white/10 bg-white/5 hover:border-white/20 hover:bg-white/10',
          DETAILS_PRESS,
          DETAILS_FOCUS,
          triggerClassName,
        )}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          {selected?.icon ?? icon}
          <span className={cn('truncate', !selected && 'text-white/60')}>{selected?.label ?? placeholder}</span>
          {selected?.count !== undefined && (
            <span className="flex-none whitespace-nowrap rounded-full bg-white/15 px-2 py-0.5 text-xs tabular-nums">{selected.countLabel ?? selected.count}</span>
          )}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            'size-4 flex-none opacity-80 transition-transform duration-200 [transition-timing-function:cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>

      {createPortal(<AnimatePresence>
        {open && (
          <motion.div
            key="panel"
            ref={panelRef}
            style={{ ...panelStyle, transformOrigin: above ? 'bottom center' : 'top center' }}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(-4px) scale(0.97)' }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, transform: 'translateY(0px) scale(1)' }}
            exit={reduceMotion
              ? { opacity: 0, transition: { duration: 0.1 } }
              : { opacity: 0, transform: 'translateY(-4px) scale(0.97)', transition: { duration: 0.12, ease: DETAILS_EASE_OUT } }}
            transition={{ duration: 0.18, ease: DETAILS_EASE_OUT }}
            className={cn(
              'fixed z-[100000] flex w-max max-w-[min(24rem,calc(100vw-24px))] flex-col overflow-hidden rounded-lg border border-white/10 bg-gray-800 shadow-2xl',
            )}
          >
            {hasSearch && (
              <div className="border-b border-white/10 p-2">
                <label className="flex h-10 items-center gap-2 rounded-md bg-white/[.07] px-3 text-white/60 focus-within:bg-white/[.1] focus-within:text-white">
                  <Search aria-hidden="true" className="size-4 flex-none" />
                  <input
                    ref={searchRef}
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={searchLabel}
                    aria-label={searchLabel}
                    aria-controls={listId}
                    aria-activedescendant={activeId}
                    autoComplete="off"
                    spellCheck={false}
                    className="h-full min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-white/45 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
                  />
                </label>
              </div>
            )}

            <div
              ref={listRef}
              id={listId}
              role="listbox"
              aria-label={placeholder}
              data-lenis-prevent
              onScroll={onReachEnd && ((event) => {
                const { scrollTop, clientHeight, scrollHeight } = event.currentTarget;
                if (scrollTop + clientHeight >= scrollHeight * 0.8) onReachEnd();
              })}
              className="relative min-h-0 overflow-y-auto overscroll-contain p-1.5 [scrollbar-color:rgba(255,255,255,0.18)_transparent] [scrollbar-width:thin]"
            >
              {visible.length === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-white/50">{emptyLabel}</p>
              ) : visible.map((option, index) => {
                const isSelected = option.value === value;
                const isActive = index === activeIndex;
                return (
                  <div
                    key={option.value}
                    id={optionId(option)}
                    role="option"
                    aria-selected={isSelected}
                    data-index={index}
                    onPointerMove={() => { if (!isActive) setActiveIndex(index); }}
                    onClick={() => choose(option.value)}
                    className={cn(
                      'flex min-h-11 cursor-pointer select-none items-center gap-3 rounded-md px-3 text-sm',
                      isActive && 'bg-white/[.09]',
                      isSelected ? 'font-semibold text-white' : 'text-white/75',
                      option.pinned && !query && 'mb-1',
                    )}
                  >
                    {/* Coche à droite, seulement sur la ligne choisie : pas de
                        colonne vide à gauche quand rien n'est choisi (épisodes). */}
                    {option.icon}
                    <span className={cn('min-w-0 truncate', !option.countLabel && 'flex-1')}>{option.label}</span>
                    {option.count !== undefined && (option.countLabel ? (
                      <span className="flex-none whitespace-nowrap rounded-full bg-white/[.08] px-2 py-0.5 text-xs font-medium tabular-nums text-white/70">{option.countLabel}</span>
                    ) : (
                      <span className="flex-none text-xs tabular-nums text-white/45">{option.count}</span>
                    ))}
                    {isSelected && <Check aria-hidden="true" className="ml-auto size-4 flex-none text-red-500" />}
                  </div>
                );
              })}
              {footer}
            </div>
          </motion.div>
        )}
      </AnimatePresence>, getOverlayPortalRoot())}
    </div>
  );
}
