import type {ReactNode} from 'react';
import {useSwipeDown} from './useSwipeDown';

type SheetProps = {title: string; detail?: string | null; isName?: boolean; onClose: () => void; children: ReactNode};

/**
 * A sheet that slides up over the app, like iOS's; Done, a swipe down or a tap outside closes it. A title that is a name
 * (an album) keeps its capitals.
 */
export const Sheet = ({title, detail, isName = false, onClose, children}: SheetProps) => {
  const sheetRef = useSwipeDown<HTMLDivElement>(onClose);

  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <div className="sheet" ref={sheetRef} role="dialog" aria-label={title} data-no-swipe>
        <header className="sheet-bar">
          <span className="grabber" aria-hidden="true" />
          <span />
          <div className="sheet-title">
            <h1 className={isName ? 'name' : undefined}>{title}</h1>
            {detail && <p>{detail}</p>}
          </div>
          <button type="button" className="key main sheet-action" onClick={onClose}>
            Done
          </button>
        </header>
        {children}
      </div>
    </>
  );
};
