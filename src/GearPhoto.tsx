import {useEffect, useState} from 'react';
import {gearHeaders} from './useGear';

/** A photo from the private server: fetched with the key, then shown from memory. */
export const GearPhoto = ({id, token}: {id: string; token: string}) => {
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

  return source ? <img src={source} alt="" /> : null;
};
