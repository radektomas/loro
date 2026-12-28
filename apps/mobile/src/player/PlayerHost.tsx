import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { PLAYER_EMBED_ORIGIN } from '../platform/config';
import { buildPlayerPage } from './page';
import { getStoredRate } from './rate';

/**
 * The one persistent player. ONE WebView for the whole session, mounted here,
 * never unmounted, never re-parented.
 *
 * WHY IT LIVES OUTSIDE THE LIST. A FlashList RECYCLES its cells. A WebView
 * inside a cell would be destroyed and rebuilt on every swipe, and each rebuild
 * is a fresh iframe boot — 256–1403ms measured (§5e) — plus, on the web side,
 * the reason for this whole architecture: a re-created player is a new
 * unblessed player. So the WebView is a sibling of the list, absolutely
 * positioned over whichever slide is active.
 *
 * pointerEvents="none" IS MANDATORY AND PERMANENT. The WebView is the topmost
 * native view over the player region; without this it swallows every touch and
 * a swipe that starts on a playing video cannot scroll the feed. That is the
 * exact dead zone the web app fixed by making its player layer permanently
 * `pointer-events: none` and putting the gesture surface underneath. Input
 * lands on the slide beneath instead. Do not make this interactive.
 *
 * WHAT IS DELIBERATELY ABSENT: bless(), the priming video, hasUserActivation,
 * awaitingActivation. §5e measured gesture-free autoplay working in
 * react-native-webview with mediaPlaybackRequiresUserAction={false}, and the
 * grant surviving both a swap and a pause. The web's blessing machinery exists
 * for mobile Safari and buys nothing here.
 *
 * THE TWO ON-SCREEN READOUTS THAT RE-CONFIRMED THAT ON SDK 57 ARE GONE, with
 * the feed row that displayed them. So is the 3s `cmd:'sample'` interval that
 * fed the drift half: it ran for the whole session to compute a number with no
 * consumer. page.ts still measures and posts both; to read them again, restore
 * the fields on PlayerStatus and their cases in onMessage.
 */

// ---------------------------------------------------------------- the clock

/**
 * The RN half of the optimistic clock. The WebView owns the model and posts
 * ANCHORS; these three values are that anchor, and everything on this side
 * extrapolates from them rather than asking across the bridge.
 *
 * SharedValues rather than state because the karaoke loop reads them on the UI
 * thread at 60fps — React state would mean a JS round trip per frame.
 *
 * `anchorAt` is Date.now() at the moment the message ARRIVED, not the
 * WebView's performance.now(). The two clocks have different origins, so the
 * bridge latency is absorbed as a small constant offset — which is exactly what
 * the spike measured as bounded ±30ms drift, not something to correct for.
 */
export type PlayerClock = {
  anchorTime: SharedValue<number>;
  anchorAt: SharedValue<number>;
  isPlaying: SharedValue<boolean>;
  /**
   * The PLAYER's confirmed playback rate, and part of the clock rather than of
   * status because the karaoke worklet needs it on the UI thread every frame.
   *
   * EVERY EXTRAPOLATION MUST MULTIPLY BY THIS. Wall-clock elapsed is only media
   * elapsed at 1x; at 0.5x an unscaled model runs twice as fast and highlights
   * words before they are spoken. It arrives inside the anchor message, so a
   * base and its multiplier can never be applied out of order.
   */
  rate: SharedValue<number>;
};

export type PlayerApi = {
  /**
   * Swap the video on the persistent instance and start it.
   *
   * `startSeconds` opens the video AT a moment rather than at its beginning —
   * loadVideoById takes a start time, so a targeted review lands on its word
   * instead of playing the first minute and then jumping. Passing it also
   * defeats the same-id early return, because "the same video, from a
   * different second" is a real request.
   */
  loadAndPlay(youtubeId: string, startSeconds?: number): void;
  /**
   * Buffer a video, silent and paused, while another tab is on screen. The
   * next loadAndPlay for it starts at once; status and clock do not move
   * until then. Pass the same start the load will use.
   */
  warm(youtubeId: string, startSeconds: number): void;
  /** The warmed video is not wanted: put the one before it back. */
  cancelWarm(): void;
  play(): void;
  pause(): void;
  togglePlay(): void;
  seek(seconds: number): void;
  /**
   * MUST BE CALLED SYNCHRONOUSLY INSIDE A REAL TOUCH HANDLER.
   *
   * That is the shape §5e card 6 measured (PASS by state — unmuted and still
   * PLAYING), and the same contract the web's SharedPlayer.unmute() carries.
   * Calling it from an effect or a timer is untested here and is exactly the
   * gesture-free unmute phones are entitled to refuse.
   */
  unmute(): void;
  /** A deliberate user mute. Persists as a standing choice via the caller. */
  mute(): void;
  /**
   * Ask for a playback rate. ASKING IS NOT GETTING — YouTube ignores a rate the
   * video does not offer, silently and without an event, so the caller must
   * read status.rate to learn what actually happened rather than assuming.
   */
  setRate(rate: number): void;
};

/**
 * What the player is currently doing — reactive, drives posters and controls.
 *
 * DIAGNOSTICS USED TO LIVE HERE AND NO LONGER DO. lastPlayMs, lastPlayError,
 * driftMs, nonFinite, spuriousPause and started were read by exactly one
 * consumer, the feed's on-screen readouts row, and died with it. page.ts still
 * POSTS all of them; the messages simply go unhandled now, which is the
 * cheapest way to keep the instrumentation available without paying for it on
 * every frame. Re-adding a field means re-adding its case below.
 */
export type PlayerStatus = {
  ready: boolean;
  loadedVideoId: string | null;
  playing: boolean;
  /**
   * The PLAYER's own isMuted(), reported by the page — not what RN last asked
   * for. Starts true because the player is created muted, which is what makes
   * gesture-free autoplay legal. The sound indicator reads this, so an unmute
   * the platform refuses shows as still-muted rather than as a lying pill.
   */
  muted: boolean;
  /** The player's CONFIRMED rate, reported by the page. Never what RN asked. */
  rate: number;
  /**
   * getAvailablePlaybackRates() for the loaded video, or null before the player
   * has reported. Per-video and re-read on every rate change and swap, because
   * the API's list is not a constant — see the note in page.ts postRates.
   */
  availableRates: number[] | null;
};

const NOOP_API: PlayerApi = {
  loadAndPlay: () => {},
  warm: () => {},
  cancelWarm: () => {},
  play: () => {},
  pause: () => {},
  togglePlay: () => {},
  seek: () => {},
  unmute: () => {},
  mute: () => {},
  setRate: () => {},
};

const ApiContext = createContext<PlayerApi>(NOOP_API);
const ClockContext = createContext<PlayerClock | null>(null);
const StatusContext = createContext<PlayerStatus>({
  ready: false,
  loadedVideoId: null,
  playing: false,
  muted: true,
  rate: 1,
  availableRates: null,
});

export const usePlayerApi = () => useContext(ApiContext);
export const usePlayerStatus = () => useContext(StatusContext);
export function usePlayerClock(): PlayerClock {
  const clock = useContext(ClockContext);
  if (!clock) throw new Error('[loro] usePlayerClock outside PlayerHost');
  return clock;
}

/** Where the player sits on screen. All slides share one geometry, so this
    changes only when the active slide changes — never per frame. */
export type PlayerBox = {
  top: number;
  left: number;
  width: number;
  height: number;
  /** Hidden during a swipe and until playback starts; the slide's poster shows
      through, which is what covers the black frame during a swap. */
  visible: boolean;
  /**
   * Points to slide the layer UP from its measured box — how the player
   * yields to the recall answer bar without being hidden or resized
   * (recall.ts LIFT_PLAYER_WHILE_TYPING). 0 or absent: in place.
   */
  lift?: number;
};

/**
 * Where the player sits before anything has measured it — off-screen and
 * invisible. The host now mounts ABOVE the feed, so it renders for a while
 * before any slide has reported a layout, and must not flash a black box in
 * the corner meanwhile.
 */
const HIDDEN_BOX: PlayerBox = {
  top: 0,
  left: 0,
  width: 0,
  height: 0,
  visible: false,
};

const BoxContext = createContext<(box: PlayerBox) => void>(() => {});

/**
 * Report where the player should sit, and whether it should be seen.
 *
 * THE BOX IS PUSHED UP RATHER THAN PASSED DOWN, and that inverted because the
 * host moved. PlayerHost used to be rendered BY the feed, so the feed could
 * hand it a measured box as a prop. Now the host wraps the whole app (the
 * WebView must outlive a tab switch — see the note on the component), so the
 * only component that can measure the box sits INSIDE the host. A context
 * setter is how the measurement gets back up.
 *
 * Whoever calls this owns visibility too: the feed hides the player while a
 * finger is down, while the recall answer bar covers the player area, and
 * whenever the feed is not the visible tab.
 */
export const usePlayerBox = () => useContext(BoxContext);

/** How long the player takes to appear. Hiding is instant — see layerStyle. */
const PLAYER_FADE_IN_MS = 200;
/** How long the lift takes, both ways — paced to the keyboard. */
const PLAYER_LIFT_MS = 240;

export function PlayerHost({ children }: { children: ReactNode }) {
  /**
   * MOUNTED ABOVE THE TAB BAR, so switching tabs cannot unmount the WebView.
   *
   * The contract at the top of this file — one player for the whole session,
   * never unmounted, never re-parented — was safe while the feed was the only
   * screen. With tabs it stops being automatic: a host rendered inside the
   * feed tab would be torn down on every switch to Vocab and rebuilt on the
   * way back, and each rebuild is a fresh iframe boot (256-1403ms, §5e).
   *
   * Keeping it here also keeps the page's own state alive for free. The sound
   * choice and the standing playback rate are `var`s INSIDE the page
   * (page.ts desiredMuted / desiredRate) — they survive a tab round trip
   * because the document is never reloaded, so no RN-side re-assert exists or
   * is needed. Move this back inside a tab and both silently reset.
   */
  const [box, setBox] = useState<PlayerBox>(HIDDEN_BOX);
  const webRef = useRef<WebView>(null);
  const seqRef = useRef(0);

  const anchorTime = useSharedValue(0);
  const anchorAt = useSharedValue(Date.now());
  const isPlaying = useSharedValue(false);
  // Seeded at 1 rather than from the stored preference: this mirrors the
  // PLAYER, and the player starts at 1 until it tells us otherwise. Seeding it
  // from the preference would make the clock believe a rate the page has not
  // confirmed — the exact assumption this design exists to avoid.
  const rate = useSharedValue(1);

  const [status, setStatus] = useState<PlayerStatus>({
    ready: false,
    loadedVideoId: null,
    playing: false,
    muted: true,
    rate: 1,
    availableRates: null,
  });

  /** The id the current play request belongs to. Guards loadAndPlay against
      re-issuing a load for the video already on the player. */
  const requestedIdRef = useRef<string | null>(null);
  /** A video is warming; where the one it replaced had got to. */
  const warmRef = useRef<{ prevId: string; prevTime: number } | null>(null);
  /** When the current load was sent — read once by the playResult log. */
  const loadAtRef = useRef<{ id: string; at: number } | null>(null);

  const send = useCallback((cmd: Record<string, unknown>) => {
    const id = `c${++seqRef.current}`;
    webRef.current?.injectJavaScript(
      // A command's own id wins: a load is matched by it (see playResult).
      `window.__cmd(${JSON.stringify({ id, ...cmd })}); true;`
    );
  }, []);

  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.nativeEvent.data);
      } catch {
        return;
      }

      switch (msg.type) {
        case 'anchor': {
          anchorTime.value = msg.time as number;
          anchorAt.value = Date.now();
          isPlaying.value = msg.playing as boolean;
          // The base and its multiplier land together, in this order, from one
          // message — the page banks the elapsed media time before switching
          // rate, so applying both here is the whole re-base.
          if (typeof msg.rate === 'number' && msg.rate > 0) rate.value = msg.rate;
          setStatus((s) =>
            s.playing === (msg.playing as boolean) ? s : { ...s, playing: msg.playing as boolean }
          );
          break;
        }
        case 'ready': {
          setStatus((s) => ({ ...s, ready: true }));
          // Hand the page the standing preference ONCE, as intent. From here on
          // the page owns re-assertion — it re-applies on every PLAYING, beside
          // the player, rather than RN chasing each swap with an effect.
          send({ cmd: 'rate', rate: getStoredRate() });
          break;
        }
        case 'rate': {
          const next = msg.rate as number;
          if (typeof next === 'number' && next > 0) {
            // The clock's multiplier is set from the anchor that accompanies a
            // real change; this is the status copy the chip renders.
            setStatus((s) => (s.rate === next ? s : { ...s, rate: next }));
          }
          break;
        }
        case 'rates': {
          const list = Array.isArray(msg.rates)
            ? (msg.rates as unknown[]).filter(
                (value): value is number => typeof value === 'number' && value > 0
              )
            : null;
          setStatus((s) => ({ ...s, availableRates: list && list.length ? list : null }));
          break;
        }
        case 'muted': {
          const next = msg.muted as boolean;
          setStatus((s) => (s.muted === next ? s : { ...s, muted: next }));
          break;
        }
        /**
         * The page's own diagnostics, which until now went nowhere: page.ts
         * has always posted these (boot origin, "FAILED to load iframe_api",
         * and now the rate re-assert trail) and this switch had no case for
         * them, so they fell through to default and were dropped. A silent
         * iframe_api failure is not a thing worth hiding.
         */
        case 'log': {
          console.log(`[loro:player] ${String(msg.msg ?? '')}`);
          break;
        }
        /**
         * How long a load took to reach PLAYING — the black between slides,
         * measured. The page always posted this; nothing read it. Only the
         * first result per load is logged (a later play's result is not the
         * swap's).
         */
        case 'playResult': {
          const load = loadAtRef.current;
          // Matched by id: a play issued before this load (a blank's resume)
          // can settle just after it, and is not this video's result.
          if (!load || msg.id !== `load:${load.id}`) break;
          loadAtRef.current = null;
          console.log(
            `[loro:player] ${load.id} ${msg.ok ? 'PLAYING' : `FAILED (${String(msg.error)})`} ` +
              `${Date.now() - load.at}ms after load (page: ${String(msg.elapsedMs)}ms)`
          );
          break;
        }
        default:
          break;
      }
    },
    // All five are stable identities (four shared values, one useCallback with
    // no deps), so this list never re-subscribes. `rate` and `send` are named
    // explicitly now that extrapolate() is gone: it used to close over `rate`
    // and carry it into these deps by proxy.
    [anchorTime, anchorAt, isPlaying, rate, send]
  );

  const api = useMemo<PlayerApi>(
    () => ({
      loadAndPlay(youtubeId: string, startSeconds?: number) {
        // While another video is warming, the one we think is loaded is not.
        if (!warmRef.current && requestedIdRef.current === youtubeId && startSeconds === undefined) return;
        warmRef.current = null;
        requestedIdRef.current = youtubeId;
        loadAtRef.current = { id: youtubeId, at: Date.now() };
        const start = startSeconds !== undefined && startSeconds > 0 ? startSeconds : 0;
        // Reset the RN model too: the outgoing video's anchor must not drive
        // the incoming slide's karaoke for the moments before the first new
        // anchor arrives. Seeded with the start time rather than 0, so the
        // karaoke opens on the right line instead of the video's first.
        anchorTime.value = start;
        anchorAt.value = Date.now();
        isPlaying.value = false;
        setStatus((s) => ({
          ...s,
          loadedVideoId: youtubeId,
          playing: false,
          // THE RATE LIST IS PER-VIDEO AND THE OUTGOING VIDEO'S IS NOT
          // EVIDENCE ABOUT THIS ONE. Leaving it in place let the speed chip
          // offer rates the new video does not support, and setPlaybackRate
          // ignores those silently — a chip that looks live and does nothing,
          // which is exactly the failure this field exists to prevent (see
          // SpeedPill: "offering a rate the video does not offer means
          // setPlaybackRate is silently ignored"). Null disables the chip for
          // the moment it takes the page to report the new list from PLAYING.
          availableRates: null,
        }));
        send({ cmd: 'load', id: `load:${youtubeId}`, videoId: youtubeId, andPlay: true, start });
      },
      warm(youtubeId: string, startSeconds: number) {
        const prevId = requestedIdRef.current;
        if (!prevId || prevId === youtubeId || warmRef.current) return;
        warmRef.current = { prevId, prevTime: anchorTime.value };
        send({ cmd: 'load', warm: true, videoId: youtubeId, start: startSeconds });
      },
      cancelWarm() {
        const back = warmRef.current;
        if (back) api.loadAndPlay(back.prevId, back.prevTime);
      },
      play() {
        send({ cmd: 'play' });
      },
      pause() {
        send({ cmd: 'pause' });
      },
      togglePlay() {
        if (isPlaying.value) send({ cmd: 'pause' });
        else send({ cmd: 'play' });
      },
      seek(seconds: number) {
        send({ cmd: 'seek', time: seconds });
      },
      unmute() {
        send({ cmd: 'unmute' });
      },
      mute() {
        send({ cmd: 'mute' });
      },
      setRate(next: number) {
        // Intent only. status.rate does not move until the page reports that
        // the PLAYER changed — a rate this video does not offer is ignored by
        // YouTube with no error, and the chip must show that rather than lie.
        send({ cmd: 'rate', rate: next });
      },
    }),
    [send, anchorTime, anchorAt, isPlaying]
  );

  const clock = useMemo<PlayerClock>(
    () => ({ anchorTime, anchorAt, isPlaying, rate }),
    [anchorTime, anchorAt, isPlaying, rate]
  );

  /**
   * ASYMMETRIC, AND THE ASYMMETRY IS THE POINT.
   *
   * Hiding is a CUT; showing is a fade. The old style timed both at 180ms,
   * which read as jank on a swipe for a reason that is about geometry rather
   * than taste: this layer does not scroll with the list. It is pinned to a
   * measured screen box, so during those 180ms of fade-out the outgoing
   * video sits still at a fixed position while the slide it belongs to slides
   * out from under it — the frame visibly detaches from its own content. The
   * poster underneath is a pixel-identical still of that same frame, so
   * cutting to it costs the viewer nothing and removes the detachment
   * entirely.
   *
   * The fade IN is kept, and slightly longer than it was. That direction has
   * no such problem — the list is settled by then — and it is what softens the
   * poster-to-live-video hand-off once the player has something real to show.
   */
  const lift = box.lift ?? 0;
  const layerStyle = useAnimatedStyle(() => ({
    opacity: box.visible ? withTiming(1, { duration: PLAYER_FADE_IN_MS }) : 0,
    // The lift rides the keyboard's own animation (~250ms on iOS).
    transform: [{ translateY: withTiming(-lift, { duration: PLAYER_LIFT_MS }) }],
  }));

  const page = useMemo(
    () =>
      buildPlayerPage({
        // Any embeddable id: the player is created once and every real video
        // arrives later via loadVideoById. This one is only ever on screen
        // before the first slide loads, behind the poster.
        initialVideoId: 'guIID3CEwuM',
        embedOrigin: PLAYER_EMBED_ORIGIN,
      }),
    []
  );

  return (
    <ApiContext.Provider value={api}>
      <ClockContext.Provider value={clock}>
        <StatusContext.Provider value={status}>
          <BoxContext.Provider value={setBox}>{children}</BoxContext.Provider>
          <Animated.View
            pointerEvents="none"
            style={[
              styles.layer,
              { top: box.top, left: box.left, width: box.width, height: box.height },
              layerStyle,
            ]}
          >
            <WebView
              ref={webRef}
              source={{ html: page, baseUrl: PLAYER_EMBED_ORIGIN }}
              originWhitelist={['*']}
              onMessage={onMessage}
              // The two props that make gesture-free playback legal here, and
              // the reason the web's blessing machinery is not ported.
              allowsInlineMediaPlayback
              mediaPlaybackRequiresUserAction={false}
              javaScriptEnabled
              domStorageEnabled
              allowsFullscreenVideo={false}
              scrollEnabled={false}
              setSupportMultipleWindows={false}
              // The page is a black box behind the poster until it plays; a
              // white flash on boot would be visible through the fade.
              style={styles.web}
            />
          </Animated.View>
        </StatusContext.Provider>
      </ClockContext.Provider>
    </ApiContext.Provider>
  );
}

const styles = StyleSheet.create({
  layer: {
    position: 'absolute',
    overflow: 'hidden',
    borderRadius: 12,
    backgroundColor: '#000',
  },
  web: { flex: 1, backgroundColor: '#000' },
});
