import { openingIndex } from '../openings/catalog';
import { parseStatistics } from './model';

// Owner-generated, ignored artifact. No network request or fixture fallback.
const artifacts = import.meta.glob('./pilot.generated.json', { eager: true, import: 'default' });
export const localStatistics = (() => {
  const value = artifacts['./pilot.generated.json'];
  if (!value) return { data: null, invalid: false };
  try { return { data: parseStatistics(value, openingIndex), invalid: false }; }
  catch { return { data: null, invalid: true }; }
})();
