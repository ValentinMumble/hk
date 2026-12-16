import {useState} from 'react';
import './Setup.css';

/**
 * Where Spotify's answer lands when it opens outside the app that asked: on iOS, a home-screen app keeps its own storage,
 * and Spotify's page comes back in a browser instead. The answer is carried over by hand. It works once, and only in the
 * app that asked, which holds the other half.
 */
export const HandOver = ({answer}: {answer: string}) => {
  const [isCopied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(answer);
      setCopied(true);
    } catch {
      // The code below can be selected and copied by hand
    }
  };

  return (
    <div className="setup">
      <h1 className="name">HK</h1>
      <p className="note">
        Almost done. Copy this code, go back to <span className="name">HK</span> on your home screen, and tap "Paste the
        code" in its settings.
      </p>
      <button type="button" className="key main" onClick={copy}>
        {isCopied ? 'Copied, now go back to HK' : 'Copy the code'}
      </button>
      <p className="note code">{answer}</p>
    </div>
  );
};
