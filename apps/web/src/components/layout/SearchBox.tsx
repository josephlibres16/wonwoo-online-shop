import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { formatPeso } from '@wonwoo/shared';
import { getSuggestions } from '../../lib/catalog';
import { useAsync } from '../../lib/useAsync';

/** Header search with live suggestions (artists and products) after two characters. */
export function SearchBox() {
  const navigate = useNavigate();
  const listId = useId();
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(text.trim()), 200);
    return () => clearTimeout(id);
  }, [text]);

  // Close when focus or a click leaves the search box.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const enabled = debounced.length >= 2;
  const { data } = useAsync(
    () => (enabled ? getSuggestions(debounced) : Promise.resolve(undefined)),
    enabled ? debounced : '',
  );
  const hasResults = !!data && (data.artists.length > 0 || data.products.length > 0);
  const showList = open && enabled && hasResults;

  function submit(event: FormEvent) {
    event.preventDefault();
    const q = text.trim();
    if (!q) return;
    setOpen(false);
    navigate(`/search?q=${encodeURIComponent(q)}`);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') setOpen(false);
  }

  const close = () => {
    setOpen(false);
    setText('');
  };

  return (
    <form
      ref={root}
      role="search"
      onSubmit={submit}
      onKeyDown={onKeyDown}
      className="relative order-last w-full md:order-none md:flex-1"
    >
      <div className="flex overflow-hidden rounded-xl border-2 border-white bg-white">
        <label htmlFor="site-search" className="sr-only">
          Search the shop
        </label>
        <input
          id="site-search"
          type="search"
          autoComplete="off"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          aria-controls={showList ? listId : undefined}
          aria-expanded={showList}
          placeholder={'Search "SEVENTEEN", "lightstick", "photocard binder"…'}
          className="min-w-0 flex-1 px-4 py-2.5 text-ink outline-none placeholder:text-muted"
        />
        <button type="submit" className="bg-ink px-5 font-bold text-white hover:bg-black">
          Search
        </button>
      </div>

      {showList && data && (
        <div
          id={listId}
          className="absolute left-0 right-0 top-full z-30 mt-2 overflow-hidden rounded-xl border border-line bg-white py-2 text-ink shadow-lg"
        >
          {data.artists.length > 0 && (
            <div>
              <p className="px-4 pb-1 pt-2 text-xs font-bold uppercase tracking-wide text-muted">
                Artists
              </p>
              {data.artists.map((a) => (
                <Link
                  key={a.slug}
                  to={`/catalog?artist=${encodeURIComponent(a.slug)}`}
                  onClick={close}
                  className="block px-4 py-2 font-semibold hover:bg-primary-soft"
                >
                  {a.name}
                </Link>
              ))}
            </div>
          )}
          {data.products.length > 0 && (
            <div>
              <p className="px-4 pb-1 pt-2 text-xs font-bold uppercase tracking-wide text-muted">
                Products
              </p>
              {data.products.map((p) => (
                <Link
                  key={p.slug}
                  to={`/products/${p.slug}`}
                  onClick={close}
                  className="flex items-center gap-3 px-4 py-2 hover:bg-primary-soft"
                >
                  {p.imageUrl ? (
                    <img
                      src={p.imageUrl}
                      alt=""
                      className="size-9 rounded-md bg-primary-soft object-cover"
                    />
                  ) : (
                    <span className="size-9 rounded-md bg-primary-soft" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{p.name}</span>
                    {p.artistName && (
                      <span className="block text-xs text-muted">{p.artistName}</span>
                    )}
                  </span>
                  <span className="text-sm font-extrabold text-primary">
                    {formatPeso(p.priceCentavos)}
                  </span>
                </Link>
              ))}
            </div>
          )}
          <Link
            to={`/search?q=${encodeURIComponent(text.trim())}`}
            onClick={() => setOpen(false)}
            className="mt-1 block border-t border-line px-4 py-2 text-sm font-bold text-primary hover:bg-primary-soft"
          >
            See all results for “{text.trim()}”
          </Link>
        </div>
      )}
    </form>
  );
}
