import type {ReactNode} from 'react';
import {useSwipeDown} from './useSwipeDown';

type SheetProps = {title: string; onClose: () => void; children: ReactNode};

/** A sheet that slides up over the app, like iOS's; Done, a swipe down or a tap outside closes it. */
export const Sheet = ({title, onClose, children}: SheetProps) => {
  const sheetRef = useSwipeDown<HTMLDivElement>(onClose);

  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <div className="sheet" ref={sheetRef} role="dialog" aria-label={title} data-no-swipe>
        <header className="sheet-bar">
          <span className="grabber" aria-hidden="true" />
          <span />
          <h1>{title}</h1>
          <button type="button" className="key main sheet-action" onClick={onClose}>
            Done
          </button>
        </header>
        {children}
      </div>
    </>
  );
};
