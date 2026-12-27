import { useEffect, useMemo, useState } from 'react';
import {
  fetchCurrentProfileBackground,
  fetchDDChampions,
  type CurrentProfileBackground,
} from '../api';
import { resolveBackgroundSplashSources } from '../lib/skinAssets';

const DEFAULT_FALLBACK_SPLASH = '/ambient/citadel.webp';

/**
 * Full-viewport OLED Black glass backdrop canvas. Uses the connected player's
 * profile splash art when available, falling back to local RiftOps ambient art.
 */
export default function AmbientCanvas({
  reducedMotion = false,
  lcuConnected = false,
}: {
  reducedMotion?: boolean;
  lcuConnected?: boolean;
}) {
  const [backgroundSkin, setBackgroundSkin] = useState<CurrentProfileBackground | null>(null);
  const [championNames, setChampionNames] = useState<Record<number, string>>({});
  const [splashIdx, setSplashIdx] = useState(0);

  useEffect(() => {
    if (!lcuConnected) return;
    let active = true;
    fetchDDChampions()
      .then((res) => {
        if (!active || !res?.data) return;
        const map: Record<number, string> = {};
        for (const champ of Object.values(res.data)) {
          const idNum = Number(champ.key);
          if (idNum > 0) map[idNum] = champ.name;
        }
        setChampionNames(map);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [lcuConnected]);

  useEffect(() => {
    if (!lcuConnected) {
      setBackgroundSkin(null);
      return;
    }
    let active = true;
    fetchCurrentProfileBackground()
      .then((bg) => {
        if (active && bg) setBackgroundSkin(bg);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [lcuConnected]);

  const splashSources = useMemo(
    () => resolveBackgroundSplashSources(backgroundSkin, championNames, DEFAULT_FALLBACK_SPLASH),
    [backgroundSkin, championNames],
  );

  useEffect(() => {
    setSplashIdx(0);
  }, [backgroundSkin?.backgroundSkinId, lcuConnected]);

  const activeSplashSrc = splashSources[splashIdx] || DEFAULT_FALLBACK_SPLASH;

  return (
    <div
      className={`ro-ambient-canvas ${reducedMotion ? 'is-reduced-motion' : ''}`}
      aria-hidden="true"
    >
      <img
        src={activeSplashSrc}
        alt=""
        onError={() => {
          setSplashIdx((prev) => (prev + 1 < splashSources.length ? prev + 1 : prev));
        }}
        className="ro-ambient-splash"
      />
      <div className="ro-ambient-vignette" />
    </div>
  );
}
