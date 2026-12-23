import {useEffect, useState} from 'react';
import type {HeardDiscChoice} from './api';
import {Sheet} from './Sheet';

type CdPickerProps = {read: () => Promise<HeardDiscChoice[]>; onPick: (id: string) => void; onClose: () => void};

/**
 * The owner's CDs, by their covers, to say which one plays when Shazam does not know its songs. Those whose songs are as
 * long as the ones just heard come first.
 */
export const CdPicker = ({read, onPick, onClose}: CdPickerProps) => {
  const [discs, setDiscs] = useState<HeardDiscChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;

    (async () => {
      try {
        const found = await read();
        if (!isCancelled) setDiscs(found);
      } catch (failure) {
        if (!isCancelled) setError(failure instanceof Error ? failure.message : 'The Pi does not answer');
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [read]);

  const likely = discs?.filter(disc => disc.isLikely) ?? [];
  const groups = likely.length
    ? [
        {label: 'Likely, by length', shown: likely},
        {label: 'Others', shown: discs?.filter(disc => !disc.isLikely) ?? []},
      ]
    : [{label: null, shown: discs ?? []}];

  return (
    <Sheet title="Pick a CD" onClose={onClose}>
      {!discs?.length && <p className="queue-empty">{error ?? (discs ? 'No CDs known on the Pi' : 'Loading…')}</p>}
      {groups.map(
        ({label, shown}) =>
          shown.length > 0 && (
            <section key={label} className="cd-group">
              {label && <h2 className="label">{label}</h2>}
              <ul className="cds">
                {shown.map(({id, title, artist, cover, number}) => (
                  <li key={id}>
                    <button type="button" className="cd-choice" onClick={() => onPick(id)}>
                      {cover ? (
                        <img src={cover} alt="" loading="lazy" decoding="async" />
                      ) : (
                        <span className="cd-cover" />
                      )}
                      <span className="cd-title">{number ? `${title} (CD ${number})` : title}</span>
                      <span className="cd-artist">{artist}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
    </Sheet>
  );
};
