import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Vrai si le téléphone demande moins d'animations. */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduce).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => subscription.remove();
  }, []);

  return reduce;
}
