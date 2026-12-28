import {useEffect, useRef, useState, type ChangeEvent, type FormEvent} from 'react';
import {GearPhoto} from './GearPhoto';
import {joinBought, splitBought, today, writePrice} from './gearText';
import {preparePhoto, type PreparedPhoto} from './preparePhoto';
import {attempt, toast} from './toast';
import type {GearDraft, GearItem} from './useGear';
import {useSwipeDown} from './useSwipeDown';
import './Setup.css';

type GearFormProps = {
  /** The piece to change, or null for a new one. */
  item: GearItem | null;
  groups: string[];
  token: string;
  onSave: (draft: GearDraft) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onClose: () => void;
};

const startOf = (item: GearItem | null) => ({
  group: item?.group ?? '',
  kind: item?.kind ?? '',
  maker: item?.maker ?? '',
  model: item?.model ?? '',
  description: item?.description ?? '',
  price: item?.price ?? '',
  ...(item ? splitBought(item.bought) : {when: today(), where: ''}),
});

type Fields = ReturnType<typeof startOf>;

/** The form for one piece, over the gear. Once something is typed only its keys close it, so nothing is lost by a swipe. */
export const GearForm = ({item, groups, token, onSave, onRemove, onClose}: GearFormProps) => {
  const [start] = useState(() => startOf(item));
  const [fields, setFields] = useState(start);
  const [isNewGroup, setNewGroup] = useState(false);
  /** The picture as chosen, to prepare again with or without its background. */
  const [chosen, setChosen] = useState<File | null>(null);
  /** The new photo; null once the one there is taken off, undefined while nothing changed. */
  const [photo, setPhoto] = useState<PreparedPhoto | null | undefined>();
  const [canCut, setCanCut] = useState(false);
  const [isBusy, setBusy] = useState(false);

  const isChanged =
    undefined !== photo || (Object.keys(start) as Array<keyof Fields>).some(name => fields[name] !== start[name]);
  const leave = isChanged || isBusy ? undefined : onClose;
  const sheetRef = useSwipeDown<HTMLDivElement>(leave);

  const fill = (name: keyof Fields) => (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const {value} = event.target;
    setFields(current => ({...current, [name]: value}));
  };

  const bought = joinBought(fields.when, fields.where);
  const address = photo?.address;

  useEffect(() => () => void (address && URL.revokeObjectURL(address)), [address]);

  const close = useRef(leave);
  close.current = leave;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ('Escape' === event.key) close.current?.();
    };
    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const prepare = (file: File, wantsCut: boolean) =>
    attempt(async () => {
      setBusy(true);
      try {
        const prepared = await preparePhoto(file, wantsCut);
        setPhoto(prepared);
        if (wantsCut) setCanCut(prepared.isCut);
        setChosen(file);
      } finally {
        setBusy(false);
      }
    });

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // So the same picture can be picked again
    event.target.value = '';
    if (file) prepare(file, true);
  };

  /** Runs a save or a removal, and closes only when it worked. */
  const finish = (action: () => Promise<void>, success: string) =>
    attempt(async () => {
      setBusy(true);
      try {
        await action();
      } catch (error) {
        setBusy(false);
        throw error;
      }
      onClose();
      toast(success);
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isBusy) return;
    if (null === bought) return toast('This date cannot be read');
    if (!fields.group.trim()) return toast('Pick a type');

    const {group, kind, maker, model, description, price} = fields;
    const draft: GearDraft = {
      ...(item && {id: item.id}),
      group,
      kind,
      maker,
      model,
      description,
      bought,
      price: writePrice(price),
      ...(undefined !== photo && {photo: photo?.base64 ?? null}),
    };
    finish(() => onSave(draft), item ? 'Saved' : 'Added');
  };

  const remove = () => {
    if (!item || !window.confirm(`Remove ${item.maker} ${item.model} and its photo? This cannot be undone.`)) return;

    finish(() => onRemove(item.id), 'Removed');
  };

  const pickGroup = (group: string) => {
    setNewGroup(false);
    setFields(current => ({...current, group}));
  };

  const hasPhoto = undefined === photo ? Boolean(item?.photo) : null !== photo;

  return (
    <>
      <div className="sheet-backdrop gear-form-backdrop" onClick={leave} />
      <div
        className="sheet gear-form"
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={item ? 'Edit piece' : 'Add piece'}
        data-no-swipe
      >
        <header className="sheet-bar">
          <span className="grabber" aria-hidden="true" />
          <button type="button" className="key sheet-action" onClick={onClose}>
            Cancel
          </button>
          <h1>{item ? 'Edit piece' : 'Add piece'}</h1>
          <button type="submit" form="gear-form" className="key main sheet-action" disabled={isBusy}>
            {isBusy ? 'Wait…' : 'Save'}
          </button>
        </header>
        <form id="gear-form" className="fields" onSubmit={submit}>
          <div className="gear-form-photo">
            <div className="gear-photo">
              {address ? (
                <img src={address} alt="The new photo" />
              ) : (
                undefined === photo && item?.photo && <GearPhoto id={item.photo} token={token} />
              )}
            </div>
            <div className="gear-form-keys">
              <label className="key">
                {hasPhoto ? 'Change photo' : 'Choose photo'}
                <input type="file" accept="image/*" onChange={pick} disabled={isBusy} />
              </label>
              {photo && canCut && chosen && (
                <button
                  type="button"
                  className={`key ${photo.isCut ? 'on' : ''}`}
                  aria-pressed={photo.isCut}
                  disabled={isBusy}
                  onClick={() => prepare(chosen, !photo.isCut)}
                >
                  <span className="led" />
                  Cut out
                </button>
              )}
              {hasPhoto && (
                <button
                  type="button"
                  className="key"
                  disabled={isBusy}
                  onClick={() => setPhoto(item?.photo ? null : undefined)}
                >
                  No photo
                </button>
              )}
            </div>
          </div>
          <label className="field">
            Maker
            <input type="text" maxLength={60} autoCorrect="off" value={fields.maker} onChange={fill('maker')} />
          </label>
          <label className="field">
            Model
            <input
              type="text"
              required
              pattern=".*\S.*"
              maxLength={80}
              autoCorrect="off"
              value={fields.model}
              onChange={fill('model')}
            />
          </label>
          <div className="field" role="group" aria-label="Type">
            Type
            <div className="gear-form-keys">
              {groups.map(group => (
                <button
                  key={group}
                  type="button"
                  className={`key ${!isNewGroup && group === fields.group ? 'on' : ''}`}
                  aria-pressed={!isNewGroup && group === fields.group}
                  onClick={() => pickGroup(group)}
                >
                  <span className="led" />
                  {group}
                </button>
              ))}
              <button
                type="button"
                className={`key ${isNewGroup ? 'on' : ''}`}
                aria-pressed={isNewGroup}
                onClick={() => {
                  pickGroup('');
                  setNewGroup(true);
                }}
              >
                <span className="led" />
                New
              </button>
            </div>
          </div>
          {isNewGroup && (
            <label className="field">
              New type
              <input type="text" required maxLength={30} value={fields.group} onChange={fill('group')} />
            </label>
          )}
          <label className="field">
            What it is
            <input
              type="text"
              maxLength={60}
              placeholder="Stereo speakers"
              value={fields.kind}
              onChange={fill('kind')}
            />
          </label>
          <label className="field">
            Description
            <textarea rows={4} maxLength={600} value={fields.description} onChange={fill('description')} />
          </label>
          <div className="gear-form-pair">
            <label className="field">
              Bought on
              <input
                type="text"
                maxLength={20}
                autoCorrect="off"
                placeholder="12 Mar 2020"
                aria-invalid={null === bought}
                aria-describedby={null === bought ? 'gear-when-error' : undefined}
                value={fields.when}
                onChange={fill('when')}
              />
            </label>
            <label className="field">
              Price
              <input
                type="text"
                inputMode={/[a-z$]/i.test(start.price) ? 'text' : 'decimal'}
                maxLength={60}
                placeholder="€"
                value={fields.price}
                onChange={fill('price')}
              />
            </label>
          </div>
          {null === bought && (
            <p id="gear-when-error" className="note gear-form-error">
              A day, a month or a year: 12 Mar 2020, Mar 2020 or 2020
            </p>
          )}
          <label className="field">
            Where
            <input
              type="text"
              maxLength={130}
              placeholder="The shop, or second hand"
              value={fields.where}
              onChange={fill('where')}
            />
          </label>
          {item && (
            <button type="button" className="key gear-form-remove" disabled={isBusy} onClick={remove}>
              Remove
            </button>
          )}
        </form>
      </div>
    </>
  );
};
