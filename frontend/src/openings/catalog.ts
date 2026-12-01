import data from './data.json';
import { buildIndex, groupOpenings } from './model';
import type { Opening } from './import';

export const openings: Opening[] = data.openings;
export const source = data.source;
export const openingIndex = buildIndex(openings);

// Exact upstream roots; no fuzzy merging of historical names.
export const catalog = groupOpenings(openings);
