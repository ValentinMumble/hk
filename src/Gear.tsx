import {useEffect, useState, type ReactNode} from 'react';
import {Sheet} from './Sheet';
import {attempt} from './toast';
import {GearForm} from './GearForm';
import {GearPhoto} from './GearPhoto';
import {boughtWhen} from './gearText';
import type {Gear as GearList, GearDraft, GearItem} from './useGear';
import './Gear.css';

type GearProps = {
  gear: GearList;
  token: string;
  onSold: (id: string, sold: boolean) => Promise<void>;
  onSave: (draft: GearDraft) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onClose: () => void;
};

type PieceProps = {item: GearItem; token: string; onSold: GearProps['onSold']; onEdit: () => void};

const Piece = ({item, token, onSold, onEdit}: PieceProps) => (
  <li className={`gear-item ${item.sold ? 'sold' : ''}`}>
    <div className="gear-photo">{item.photo && <GearPhoto id={item.photo} token={token} />}</div>
    <div className="gear-words">
      {item.kind && <span className="readout-label gear-kind">{item.kind}</span>}
      <h3 className="name">
        <span className="gear-maker">{item.maker}</span> {item.model}
      </h3>
      {item.description && <p className="gear-description">{item.description}</p>}
      {(item.bought || item.price) && (
        <p className="gear-bought">{[item.bought, item.price].filter(Boolean).join(' · ')}</p>
      )}
      <div className="gear-sold">
        {item.sold && <span className="status">sold</span>}
        <button type="button" className="key worded" aria-label={`Edit ${nameOf(item)}`} onClick={onEdit}>
          <span className="word">Edit</span>
        </button>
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

const nameOf = (item: GearItem) => `${item.maker} ${item.model}`;

/** Newest first, the pieces with no date at the end. */
const byDate = (first: GearItem, second: GearItem) =>
  (boughtWhen(second.bought) ?? -1) - (boughtWhen(first.bought) ?? -1) || nameOf(first).localeCompare(nameOf(second));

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

type PageProps = {
  /** The form is over it: Escape is the form's. */
  isCovered: boolean;
  onClose: () => void;
  children: ReactNode;
};

const Page = ({isCovered, onClose, children}: PageProps) => {
  useEffect(() => {
    if (isCovered) return;

    const leave = (event: KeyboardEvent) => {
      if ('Escape' === event.key) onClose();
    };
    window.addEventListener('keydown', leave);

    return () => window.removeEventListener('keydown', leave);
  }, [isCovered, onClose]);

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
export const Gear = ({gear, token, onSold, onSave, onRemove, onClose}: GearProps) => {
  const isWide = useWide();
  const [order, setOrder] = useState<Order>(() => {
    const kept = localStorage.getItem(ORDER_KEY);

    return ORDERS.some(entry => entry.order === kept) ? (kept as Order) : 'type';
  });

  /** What the form is open on: a piece, or a new one. */
  const [editing, setEditing] = useState<GearItem | 'new' | null>(null);

  const choose = (next: Order) => {
    setOrder(next);
    localStorage.setItem(ORDER_KEY, next);
  };

  const list = (items: GearItem[]) => (
    <ul className="gear-list">
      {items.map(item => (
        <Piece key={item.id} item={item} token={token} onSold={onSold} onEdit={() => setEditing(item)} />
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
        <button type="button" className="key worded gear-add" onClick={() => setEditing('new')}>
          <span className="word">Add</span>
        </button>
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

  return (
    <>
      {isWide ? (
        <Page isCovered={Boolean(editing)} onClose={onClose}>
          {content}
        </Page>
      ) : (
        <Sheet title="gear" onClose={onClose}>
          {content}
        </Sheet>
      )}
      {editing && (
        <GearForm
          item={'new' === editing ? null : editing}
          groups={gear.groups}
          token={token}
          onSave={onSave}
          onRemove={onRemove}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
};
