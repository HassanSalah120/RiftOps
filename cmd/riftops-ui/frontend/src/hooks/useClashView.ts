import { useEffect, useState } from 'react';
import { fetchClashView, type ClashView } from '../api';
import { useLCUConnection } from '../context/lcuConnectionContext';

export function useClashView(): ClashView | null {
  const [view, setView] = useState<ClashView | null>(null);
  const { connected, pageVisible } = useLCUConnection();

  useEffect(() => {
    if (!connected || !pageVisible) {
      if (!connected) setView(null);
      return undefined;
    }
    let stopped = false;
    const load = () => {
      fetchClashView()
        .then((next) => {
          if (!stopped) setView(next);
        })
        .catch(() => {
          if (!stopped) setView(null);
        });
    };
    load();
    const timer = window.setInterval(load, 4000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [connected, pageVisible]);

  return view;
}
