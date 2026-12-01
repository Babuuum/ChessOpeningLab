import { useId, useMemo, useState } from 'react';
import type { Opening } from './import';
import { catalog, openingIndex, openings, source } from './catalog';
import { searchOpenings } from './model';

export const FAMILY_PAGE_SIZE = 10;
export const VARIANT_PAGE_SIZE = 10;

function notation(opening: Opening) {
  const keys = openingIndex.paths.get(opening.id)!;
  return opening.moves.map((uci, ply) => {
    const san = openingIndex.nodes.get(keys[ply])!.next.get(uci)!.san;
    return `${ply % 2 === 0 ? `${ply / 2 + 1}. ` : ''}${san}`;
  }).join(' ');
}

export function OpeningCatalog({ onSelect }: { onSelect: (opening: Opening, training: boolean) => void }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [variantPages, setVariantPages] = useState<Record<string, number>>({});
  const prefix = useId();
  const matches = useMemo(() => catalog.map(entry => ({ ...entry, matches: searchOpenings(entry.variants, query) }))
    .filter(entry => entry.matches.length), [query]);
  const count = matches.reduce((sum, entry) => sum + entry.matches.length, 0);
  const pageCount = Math.ceil(matches.length / FAMILY_PAGE_SIZE);
  return <section className="card catalog" aria-label="Каталог дебютов">
    <h2>Каталог дебютов</h2>
    <label>Поиск по названию или ECO<input type="search" value={query} onChange={event => {
      setQuery(event.target.value); setPage(0); setExpanded({}); setVariantPages({});
    }} /></label>
    <p className="muted" role="status">Найдено линий: {count} из {openings.length}; семейств: {matches.length} из {catalog.length}. Число записей источника — не популярность.</p>
    <div className="catalog-list">{matches.slice(page * FAMILY_PAGE_SIZE, (page + 1) * FAMILY_PAGE_SIZE).map(entry => {
      const open = expanded[entry.family] ?? !!query.trim();
      const variantPage = variantPages[entry.family] ?? 0;
      const variantsId = prefix + encodeURIComponent(entry.family);
      return <article key={entry.family} data-testid="catalog-entry">
        <h3>{entry.name}</h3><p><b>{entry.eco}</b> · Вариантов: {entry.variants.length} · Найдено: {entry.matches.length}</p>
        <button onClick={() => onSelect(entry.matches[0], false)} aria-label={`Исследовать дебют ${entry.name}`}>Исследовать</button>{' '}
        <button onClick={() => onSelect(entry.matches[0], true)} aria-label={`Тренировать дебют ${entry.name}`}>Тренировать</button>
        <button className="catalog-expand" aria-expanded={open} aria-controls={variantsId}
          onClick={() => setExpanded(current => ({ ...current, [entry.family]: !open }))}>{open ? 'Свернуть' : 'Раскрыть'} варианты {entry.name}</button>
        <div id={variantsId}>{open && <>
          {entry.matches.slice(variantPage * VARIANT_PAGE_SIZE, (variantPage + 1) * VARIANT_PAGE_SIZE).map(opening => <div key={opening.id} className="catalog-variant" data-testid="catalog-variant" data-opening-id={opening.id}>
            <b>{opening.eco}</b> {opening.name}<small id={prefix + opening.id}>{opening.moves.length} полуходов · {notation(opening)}</small>
            <button onClick={() => onSelect(opening, false)} aria-label={`Исследовать ${opening.eco} ${opening.name}`} aria-describedby={prefix + opening.id}>Исследовать вариант</button>{' '}
            <button onClick={() => onSelect(opening, true)} aria-label={`Тренировать ${opening.eco} ${opening.name}`} aria-describedby={prefix + opening.id}>Тренировать вариант</button>
          </div>)}
          <div className="catalog-pagination">
            <button disabled={variantPage === 0} aria-label={`Предыдущие варианты ${entry.name}`}
              onClick={() => setVariantPages(current => ({ ...current, [entry.family]: variantPage - 1 }))}>Предыдущие варианты</button>
            <span>Варианты {variantPage * VARIANT_PAGE_SIZE + 1}–{Math.min((variantPage + 1) * VARIANT_PAGE_SIZE, entry.matches.length)} из {entry.matches.length}</span>
            <button disabled={(variantPage + 1) * VARIANT_PAGE_SIZE >= entry.matches.length} aria-label={`Следующие варианты ${entry.name}`}
              onClick={() => setVariantPages(current => ({ ...current, [entry.family]: variantPage + 1 }))}>Следующие варианты</button>
          </div>
        </>}</div>
      </article>;
    })}</div>
    {pageCount > 1 && <div className="catalog-pagination">
      <button disabled={page === 0} onClick={() => setPage(current => current - 1)}>Предыдущие семейства</button>
      <span>Страница {page + 1} из {pageCount}</span>
      <button disabled={page + 1 >= pageCount} onClick={() => setPage(current => current + 1)}>Следующие семейства</button>
    </div>}
    {!matches.length && <p>Совпадений нет. Попробуйте другое название или ECO.</p>}
    <p className="muted">Источник: <a href={source.repository}>lichess-org/chess-openings</a> · CC0-1.0. Названия сохранены на английском.</p>
  </section>;
}
