import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { WatchClock } from '@loro/core/watchClock';
import { flush, track } from '../platform/analytics';
import { usePlayerStatus } from '../player/PlayerHost';

/**
 * Sends `video_time` for the video on screen: once when they leave it, and
 * when the app goes to the background, which is how most last sessions end.
 * One video can therefore send several rows; add them up.
 */
export function WatchTime({ videoId, youtubeId, active }: { videoId: string; youtubeId: string; active: boolean }) {
  const { playing, loadedVideoId } = usePlayerStatus();
  const on = active && playing && loadedVideoId === youtubeId;
  const onRef = useRef(on);
  onRef.current = on;
  const clock = useRef(new WatchClock()).current;

  useEffect(() => {
    if (!on) return;
    clock.play(Date.now());
    return () => clock.pause(Date.now());
  }, [on, clock]);

  useEffect(() => {
    const send = () => {
      const seconds = clock.take(Date.now());
      if (seconds > 0) track('video_time', { videoId, seconds });
    };
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        if (onRef.current) clock.play(Date.now());
        return;
      }
      clock.pause(Date.now());
      send();
      void flush();
    });
    return () => {
      sub.remove();
      send();
    };
  }, [videoId, clock]);

  return null;
}
