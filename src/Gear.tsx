import {useEffect, useState, type ReactNode} from 'react';
import {Sheet} from './Sheet';
import {attempt} from './toast';
import {gearHeaders, type Gear as GearList, type GearItem} from './useGear';
import './Gear.css';

type GearProps = {
  gear: GearList;
  token: string;
  onSold: (id: string, sold: boolean) => Promise<void>;
  onClose: () => void;
};

/** A photo from the private server: fetched with the key, then shown from memory. */
const Photo = ({id, token, alt}: {id: string; token: string; alt: string}) => {
  const [source, setSource] = useState<string | null>(null);

  useEffect(() => {
    let address: string | null = null;
    let isGone = false;

    (async () => {
      try {
        const response = await fetch(`/api/gear?photo=${id}`, {headers: gearHeaders(token)});
        if (!response.ok || isGone) return;
        address = URL.createObjectURL(await response.blob());
        setSource(address);
      } catch {
        // Offline and not in the browser's cache: the frame stays empty
      }
    })();

    return () => {
      isGone = true;
      if (address) URL.revokeObjectURL(address);
    };
  }, [id, token]);

  return source ? <img src={source} alt={alt} /> : null;
};

const Piece = ({item, token, onSold}: {item: GearItem; token: string; onSold: GearProps['onSold']}) => (
  <li className={`gear-item ${item.sold ? 'sold' : ''}`}>
    <div className="gear-photo">{item.photo && <Photo id={item.photo} token={token} alt="" />}</div>
    <div className="gear-words">
      <span className="readout-label gear-kind">{item.kind}</span>
      <h3 className="name">
        <span className="gear-maker">{item.maker}</span> {item.model}
      </h3>
      <p className="gear-description">{item.description}</p>
      {(item.bought || item.price) && (
        <p className="gear-bought">{[item.bought, item.price].filter(Boolean).join(' · ')}</p>
      )}
      <div className="gear-sold">
        {item.sold && <span className="status">sold</span>}
        <button
          type="button"
          className="key worded"
          onClick={() => attempt(() => onSold(item.id, !item.sold), item.sold ? '↩ kept' : '💸 sold')}
        >
          <span className="word">{item.sold ? 'Not sold' : 'Sold'}</span>
        </button>
      </div>
    </div>
  </li>
);

type Order = 'date' | 'name' | 'type';

const ORDERS: Array<{order: Order; label: string}> = [
  {order: 'date', label: 'Date'},
  {order: 'name', label: 'Name'},
  {order: 'type', label: 'Type'},
];

const ORDER_KEY = 'hk.gearOrder';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** When a piece was bought, as a number to sort on ("Jan 2016, a shop" gives 2016.00), or null when not known. */
const boughtWhen = (item: GearItem) => {
  const found = /([A-Za-z]{3})[a-z]*\s+(\d{4})/.exec(item.bought ?? '') ?? /(\d{4})/.exec(item.bought ?? '');
  if (!found) return null;
  const year = Number(found[found.length - 1]);
  const month = found.length > 2 ? MONTHS.indexOf(found[1].toLowerCase()) : 0;

  return year + Math.max(month, 0) / 12;
};

const nameOf = (item: GearItem) => `${item.maker} ${item.model}`;

/** Newest first, the pieces with no date at the end. */
const byDate = (first: GearItem, second: GearItem) =>
  (boughtWhen(second) ?? -1) - (boughtWhen(first) ?? -1) || nameOf(first).localeCompare(nameOf(second));

const byName = (first: GearItem, second: GearItem) => nameOf(first).localeCompare(nameOf(second));

/** Desktop gets the whole window, a phone the sheet. */
const WIDE = '(min-width: 900px)';

const useWide = () => {
  const [isWide, setWide] = useState(() => window.matchMedia(WIDE).matches);

  useEffect(() => {
    const query = window.matchMedia(WIDE);
    const follow = () => setWide(query.matches);
    query.addEventListener('change', follow);

    return () => query.removeEventListener('change', follow);
  }, []);

  return isWide;
};

const Page = ({onClose, children}: {onClose: () => void; children: ReactNode}) => {
  useEffect(() => {
    const leave = (event: KeyboardEvent) => {
      if ('Escape' === event.key) onClose();
    };
    window.addEventListener('keydown', leave);

    return () => window.removeEventListener('keydown', leave);
  }, [onClose]);

  return (
    <div className="gear-page" role="dialog" aria-label="gear" data-no-swipe>
      <header className="gear-page-bar">
        <h1>gear</h1>
        <button type="button" className="key main" onClick={onClose}>
          Done
        </button>
      </header>
      {children}
    </div>
  );
};

/** The owner's sound gear, each piece with its photo, what it is, when it was bought and what it cost. By date, by name, or in a section per type. */
export const Gear = ({gear, token, onSold, onClose}: GearProps) => {
  const isWide = useWide();
  const [order, setOrder] = useState<Order>(() => {
    const kept = localStorage.getItem(ORDER_KEY);

    return ORDERS.some(entry => entry.order === kept) ? (kept as Order) : 'type';
  });

  const choose = (next: Order) => {
    setOrder(next);
    localStorage.setItem(ORDER_KEY, next);
  };

  const list = (items: GearItem[]) => (
    <ul className="gear-list">
      {items.map(item => (
        <Piece key={item.id} item={item} token={token} onSold={onSold} />
      ))}
    </ul>
  );

  const content = (
    <div className="gear">
      <div className="gear-order" role="group" aria-label="Order">
        {ORDERS.map(entry => (
          <button
            key={entry.order}
            type="button"
            className={`key worded ${entry.order === order ? 'on' : ''}`}
            aria-pressed={entry.order === order}
            onClick={() => choose(entry.order)}
          >
            <span className="word">{entry.label}</span>
          </button>
        ))}
      </div>
      {'type' === order
        ? gear.groups.map(group => {
            const items = gear.items.filter(item => item.group === group);

            return (
              items.length > 0 && (
                <section key={group}>
                  <h2 className="gear-group">{group}</h2>
                  {list(items)}
                </section>
              )
            );
          })
        : list([...gear.items].sort('date' === order ? byDate : byName))}
    </div>
  );

  return isWide ? (
    <Page onClose={onClose}>{content}</Page>
  ) : (
    <Sheet title="gear" onClose={onClose}>
      {content}
    </Sheet>
  );
};
