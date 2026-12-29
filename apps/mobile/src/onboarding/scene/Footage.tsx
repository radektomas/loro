import { useCallback, useEffect, useRef, useState } from 'react';
import { usePlayerApi, usePlayerBox, usePlayerClock, usePlayerStatus, type PlayerApi } from '../../player/PlayerHost';
import type { Moment } from './moments';

/**
 * REAL FOOTAGE IN THE LESSON, on the app's one player (player/PlayerHost.tsx).
 *
 * The show's cover is always there first and the video fades in over it once
 * it is really running, so a slow or missing connection just leaves a lesson
 * with a picture: after WAIT_MS the line lights up on its own and everything
 * can still be tapped and typed. Nothing is ever drawn over the video.
 */

/** A first load took 0.8 to 1.1 s on a phone; this is for the bad ones. */
const WAIT_MS = 3500;
const TICK_MS = 40;
/** Less than this after the stop is not worth starting the video again for. */
const REST_S = 0.5;

/**
 * The first clip starts inside the tap on "¡Vamos!", so it is already loading
 * while the screens change and the phone lets it have sound. The screen that
 * shows it then must not load it a second time.
 */
let primed: { moment: Moment; at: number } | null = null;
export function prime(api: PlayerApi, moment: Moment) {
  primed = { moment, at: Date.now() };
  api.loadAndPlay(moment.youtubeId, moment.from);
  api.unmute();
}

export type Rect = { left: number; top: number; width: number; height: number };

export type Footage = {
  /** The video ran, so the line could be heard. */
  seen: boolean;
  /** How many of the line's words have been said. */
  said: number;
  /** The line has been heard as far as it goes (or will not be heard). */
  held: boolean;
  /** Stop here: they tapped a word before the line was over. */
  hold: () => void;
  /** From the top again, up to the same stop. */
  replay: () => void;
  /** Past the stop, to the end of the line. */
  finish: () => void;
};

export function useFootage({
  moment,
  play,
  stop,
  rect,
  leaving,
}: {
  moment: Moment;
  /** On stage and due to start. */
  play: boolean;
  /** Where it pauses. */
  stop: number;
  rect: Rect;
  /** The screen is not on stage: the video goes at once. */
  leaving: boolean;
}): Footage {
  const api = usePlayerApi();
  const clock = usePlayerClock();
  const { loadedVideoId } = usePlayerStatus();
  const setBox = usePlayerBox();

  const [said, setSaid] = useState(0);
  const [held, setHeld] = useState(false);
  const [seen, setSeen] = useState(false);
  /** Where this run ends; the win moves it to the end of the line. */
  const end = useRef(stop);
  const [run, setRun] = useState(0);
  /** This run seeks inside the loaded video instead of loading it. */
  const resume = useRef<'load' | 'replay' | 'finish'>('load');
  /** The poll of the run in progress. */
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopRun = useCallback(() => {
    // Only a run in progress is paused: by the time a finished one is cleaned
    // up, the player may already be warming the next clip.
    if (!poll.current) return;
    clearInterval(poll.current);
    poll.current = null;
    api.pause();
  }, [api]);

  // A new visit starts from nothing.
  useEffect(() => {
    if (!leaving) return;
    resume.current = 'load';
    end.current = stop;
    setSaid(0);
    setHeld(false);
    setSeen(false);
  }, [leaving, stop]);

  useEffect(() => {
    if (!play || leaving) return;
    const how = resume.current;
    if (how === 'load') {
      const ready = primed?.moment === moment && Date.now() - primed.at < 2000;
      primed = null;
      if (!ready) api.loadAndPlay(moment.youtubeId, moment.from);
    } else if (how === 'replay') {
      api.seek(moment.from);
      api.play();
    } else api.play();

    const began = Date.now();
    let running = false;
    /** The clock settles on the new place only after the first reports. */
    const now = () => clock.anchorTime.value + ((Date.now() - clock.anchorAt.value) / 1000) * clock.rate.value;
    poll.current = setInterval(() => {
      const t = now();
      const here = clock.isPlaying.value && t >= moment.from - 1 && t <= moment.to + 2;
      if (here && !running) {
        running = true;
        setSeen(true);
      }
      if (running && here) {
        setSaid(moment.words.filter((x) => t >= x.at - 0.05 && x.at < end.current).length);
        if (t >= end.current) {
          stopRun();
          setHeld(true);
        }
        return;
      }
      // Not coming, or it started and then stalled for good: the picture
      // stays and the line is simply there.
      if (Date.now() - began > (running ? WAIT_MS * 3 : WAIT_MS)) {
        stopRun();
        setHeld(true);
      }
    }, TICK_MS);
    return stopRun;
    // `run` restarts it on purpose; the clock and api never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play, leaving, run, moment]);

  const visible = seen && !leaving && loadedVideoId === moment.youtubeId;
  useEffect(() => {
    if (leaving) return;
    setBox({ ...rect, visible });
    return () => setBox({ ...rect, visible: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, leaving, rect.left, rect.top, rect.width, rect.height, setBox]);

  const hold = useCallback(() => {
    stopRun();
    setHeld(true);
  }, [stopRun]);
  const replay = useCallback(() => {
    resume.current = 'replay';
    setRun((n) => n + 1);
  }, []);
  const finish = useCallback(() => {
    // Nothing to finish when the video never came, or when the word was the
    // line's last: what is left is a breath, or the next line's first sound.
    if (!seen || moment.to - stop < REST_S) return;
    end.current = moment.to;
    resume.current = 'finish';
    setRun((n) => n + 1);
  }, [moment, seen, stop]);
  return { seen, said, held, hold, replay, finish };
}
