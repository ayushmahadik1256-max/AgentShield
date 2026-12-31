import { useEffect, useState } from 'react';

export interface Capabilities {
  canHover: boolean;
  coarsePointer: boolean;
  reducedMotion: boolean;
}

function read(query: string): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia(query).matches;
}

export function useCapabilities(): Capabilities {
  const [caps, setCaps] = useState<Capabilities>(() => ({
    canHover: read('(hover: hover) and (pointer: fine)'),
    coarsePointer: read('(pointer: coarse)'),
    reducedMotion: read('(prefers-reduced-motion: reduce)'),
  }));

  useEffect(() => {
    const queries = [
      '(hover: hover) and (pointer: fine)',
      '(pointer: coarse)',
      '(prefers-reduced-motion: reduce)',
    ];
    const lists = queries.map((q) => window.matchMedia(q));
    const sync = () =>
      setCaps({
        canHover: lists[0].matches,
        coarsePointer: lists[1].matches,
        reducedMotion: lists[2].matches,
      });
    sync();
    lists.forEach((list) => list.addEventListener('change', sync));
    return () => lists.forEach((list) => list.removeEventListener('change', sync));
  }, []);

  return caps;
}
