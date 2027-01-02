import { useEffect, useMemo, useState } from 'react';
import { useAgeLimit } from './useAgeUnrestricted';
import {
  AgeClassifiableContent,
  filterContentByAge,
  getContentAgeKey,
} from '../utils/contentAgeFilter';

const EMPTY_CONTENT: readonly never[] = [];
const asContent = (item: unknown) => item as AgeClassifiableContent;

interface AgeFilterState {
  ageRestriction: number;
  requestKey: string;
  allowedKeys: Set<string>;
}

export interface AgeRestrictedContentResult<T> {
  items: T[];
  isFiltering: boolean;
}

/**
 * Hides list items until they have been checked against the selected profile's
 * age ceiling. The synchronous request key guard avoids a one-render leak when
 * the user changes profile.
 */
export function useAgeRestrictedContent<T extends AgeClassifiableContent>(content: readonly T[] | undefined | null): AgeRestrictedContentResult<T>;
/** `classify` (fonction stable) donne le titre TMDB d'un élément qui n'en a pas la forme. */
export function useAgeRestrictedContent<T>(content: readonly T[] | undefined | null, classify: (item: T) => AgeClassifiableContent): AgeRestrictedContentResult<T>;
export function useAgeRestrictedContent<T>(
  content: readonly T[] | undefined | null,
  classify: (item: T) => AgeClassifiableContent = asContent,
): AgeRestrictedContentResult<T> {
  const items = content ?? EMPTY_CONTENT;
  const ageRestriction = useAgeLimit();
  const contentKey = useMemo(
    () => items.map((item) => getContentAgeKey(classify(item))).join('|'),
    [items, classify],
  );
  const requestKey = `${ageRestriction}:${contentKey}`;
  const [state, setState] = useState<AgeFilterState>({
    ageRestriction: 0,
    requestKey: '',
    allowedKeys: new Set(),
  });

  useEffect(() => {
    if (!ageRestriction || ageRestriction <= 0) return;

    let cancelled = false;

    void filterContentByAge(items, ageRestriction, classify).then((allowedItems) => {
      if (cancelled) return;
      setState({
        ageRestriction,
        requestKey,
        allowedKeys: new Set(allowedItems.map((item) => getContentAgeKey(classify(item)))),
      });
    });

    return () => {
      cancelled = true;
    };
    // `requestKey` deliberately represents the content identity. Consumers
    // often create an inline array; restarting the verification for an
    // unchanged list on every render would otherwise create a render loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ageRestriction, requestKey]);

  // Preserve identity on unrelated renders (carousel arrow state, for example)
  // so consumers do not rebuild every card's progress/watchlist data.
  return useMemo(() => {
    if (!ageRestriction || ageRestriction <= 0) {
      return { items: [...items], isFiltering: false };
    }

    // Never expose the previous profile's cards while its replacement loads.
    if (state.ageRestriction !== ageRestriction) {
      return { items: [], isFiltering: true };
    }

    return {
      items: items.filter((item) => state.allowedKeys.has(getContentAgeKey(classify(item)))),
      // A growing list keeps the cards already checked for this age ceiling.
      isFiltering: state.requestKey !== requestKey,
    };
  }, [items, ageRestriction, state, requestKey, classify]);
}
