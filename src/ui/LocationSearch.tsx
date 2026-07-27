import { useEffect, useId, useRef, useState } from 'react';
import {
  searchAddress,
  MIN_QUERY_LENGTH,
  type GeocodeResult,
} from '../services/geocode';
import type { LatLng } from '../services/polyline';

/**
 * Address search box with type-ahead suggestions.
 *
 * Debounced so a burst of keystrokes costs one request against a donated
 * geocoding service, and every superseded request is aborted.
 */
const DEBOUNCE_MS = 320;

export interface LocationSearchProps {
  /** Current map centre, used to bias results toward what the runner is viewing. */
  near: LatLng | null;
  onSelect: (result: GeocodeResult) => void;
  /** Whether picking a result will move an existing start point. */
  hasRoute: boolean;
}

export function LocationSearch({ near, onSelect, hasRoute }: LocationSearchProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [searched, setSearched] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Set when a result is chosen, so echoing its name back into the box does not
  // immediately trigger a fresh search for that same text.
  const suppressNextSearch = useRef(false);

  const listId = useId();
  const optionId = (i: number) => `${listId}-opt-${i}`;

  useEffect(() => {
    if (suppressNextSearch.current) {
      suppressNextSearch.current = false;
      return;
    }

    const trimmed = query.trim();
    if (trimmed.length < MIN_QUERY_LENGTH) {
      setResults([]);
      setError(null);
      setLoading(false);
      setSearched(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);

    const timer = window.setTimeout(() => {
      searchAddress(trimmed, near, controller.signal)
        .then((found) => {
          setResults(found);
          setActiveIndex(found.length > 0 ? 0 : -1);
          setError(null);
          setOpen(true);
          setSearched(true);
        })
        .catch((err: Error) => {
          if (err.name === 'AbortError') return;
          setResults([]);
          setError(err.message);
          setOpen(true);
          setSearched(true);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // `near` deliberately excluded: panning the map should not re-fire a search
    // the user has already finished typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  // Close when focus or a click leaves the widget.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const choose = (result: GeocodeResult) => {
    suppressNextSearch.current = true;
    setQuery(result.label);
    setOpen(false);
    setResults([]);
    setActiveIndex(-1);
    onSelect(result);
    inputRef.current?.blur();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setOpen(false);
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (results.length === 0) return;
      event.preventDefault();
      setOpen(true);
      setActiveIndex((current) => {
        const next = event.key === 'ArrowDown' ? current + 1 : current - 1;
        // Wrap, so the list is reachable in either direction.
        return (next + results.length) % results.length;
      });
      return;
    }

    if (event.key === 'Enter') {
      if (open && activeIndex >= 0 && results[activeIndex]) {
        event.preventDefault();
        choose(results[activeIndex]);
      }
    }
  };

  const showEmpty = open && searched && !loading && !error && results.length === 0;

  return (
    <div className="location-search" ref={rootRef}>
      <div className="search-field">
        <span className="search-icon" aria-hidden="true">
          ⌕
        </span>
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            open && activeIndex >= 0 ? optionId(activeIndex) : undefined
          }
          autoComplete="off"
          spellCheck={false}
          placeholder={hasRoute ? 'Move the start to an address…' : 'Start from an address…'}
          aria-label={hasRoute ? 'Move the start to an address' : 'Start from an address'}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            if (results.length > 0) setOpen(true);
          }}
          onKeyDown={onKeyDown}
        />
        {loading && <span className="search-spinner" aria-hidden="true" />}
        {query && !loading && (
          <button
            type="button"
            className="search-clear"
            aria-label="Clear search"
            onClick={() => {
              setQuery('');
              setResults([]);
              setOpen(false);
              setError(null);
              setSearched(false);
              inputRef.current?.focus();
            }}
          >
            ×
          </button>
        )}
      </div>

      {open && (results.length > 0 || error || showEmpty) && (
        <ul className="search-results" id={listId} role="listbox">
          {error && (
            <li className="search-message error" role="presentation">
              {error}
            </li>
          )}

          {showEmpty && (
            <li className="search-message" role="presentation">
              No matches for “{query.trim()}”.
            </li>
          )}

          {results.map((result, i) => (
            <li
              key={result.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === activeIndex}
              className={i === activeIndex ? 'active' : ''}
              // mousedown fires before the input's blur, so the click is not
              // swallowed by the list closing first.
              onMouseDown={(e) => {
                e.preventDefault();
                choose(result);
              }}
              onMouseEnter={() => setActiveIndex(i)}
            >
              <span className="result-main">
                <span className="result-label">{result.label}</span>
                <span className="result-kind">{result.kind}</span>
              </span>
              {result.detail && <span className="result-detail">{result.detail}</span>}
            </li>
          ))}
        </ul>
      )}

      {/* Announced to screen readers without stealing focus. */}
      <span className="visually-hidden" role="status" aria-live="polite">
        {loading
          ? 'Searching'
          : results.length > 0
            ? `${results.length} suggestion${results.length === 1 ? '' : 's'}`
            : ''}
      </span>
    </div>
  );
}
