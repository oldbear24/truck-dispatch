import { useMemo } from 'react';
import { type Truck, getNotebook } from '../api';
import { whereabouts } from '../fleet';
import type { Notes } from '../notebook';
import { useLoaded } from './useLoaded';

/** The notes about all visited cities, loaded again after every arrival. Null until they are there. */
export function useNotebook(fleet: Truck[]) {
  const { data, error, reload } = useLoaded(getNotebook, whereabouts(fleet));
  const notes = useMemo((): Notes | null => data && new Map(data.map((n) => [n.city, n])), [data]);
  return { notes, error, reload };
}

export type Notebook = ReturnType<typeof useNotebook>;
