import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { COLLECTIONS, REELS, collectionOf, findCollection } from '@loro/core/collections';
import { episodeIdOf, groupEpisodes, nextOnShelf, type Episode } from '@loro/core/episodeParts';
import type { Video } from '@loro/core/types';
import { track } from '../platform/analytics';
import { subscribeToHomeTab } from '../shell/tabBar';
import { episodeProgress, lastEpisodeOf, latestWatched } from './episodeProgress';
import { Art } from './EpisodeArt';
import { HomeHello } from './HomeHello';
import { clearHello, subscribeToHelloPreview, waitingHello } from './helloBus';
import { PartsSheet } from './PartsSheet';
import { PlayGlyph } from './PlayButton';

/**
 * HOME: what Loro opens on and what the Home tab always shows (Radek,
 * 2026-12-28: "I don't want reels to be the center of Loro anymore", then
 * "this is super good, the hub, that's where it should be the home button").
 *
 * "Continue watching" first: one card per show they have begun, where they
 * stopped in it, with its progress (Radek, same day, in place of one picture
 * filling the top). One row per show under it, the reels last. The easier show leads for a beginner, the faster one for someone
 * who said they understand more.
 *
 * It covers the feed, player included. FeedBody hides and pauses the player
 * while it is up (nothing of Loro's may sit over a visible player) and loads
 * no video behind it.
 */
type ShowVideo = Video & { youtubeId: string };

/** What was tapped to open a show. 'next' is the end card's. */
export type OpenedFrom = 'shelf' | 'continue' | 'parts' | 'loro' | 'next';

export function ShowsHome({
  shows,
  topInset,
  onPlay: open,
  onReels: openReels,
}: {
  /** Every show's videos, in shelf order. */
  shows: readonly ShowVideo[];
  topInset: number;
  onPlay: (video: ShowVideo, from: OpenedFrom) => void;
  onReels: () => void;
}) {
  const shelves = useMemo(() => {
    return COLLECTIONS.filter((c) => c.episodes)
      .map((c) => ({ ...c, videos: shows.filter((v) => collectionOf(v) === c.id) }))
      .filter((c) => c.videos.length > 0);
  }, [shows]);
  const going = goingOn(shelves.map((s) => s.videos));
  const first = going[0]?.video ?? shelves[0]?.videos[0];
  const mood = first && episodeIdOf(first);

  /** The episode whose list of parts is up. */
  const [choosing, setChoosing] = useState<Episode<ShowVideo> | null>(null);

  /** The show Loro offers, for someone who has not begun one yet. */
  const [hello, setHello] = useState<string | null>(() => (going.length === 0 ? waitingHello() : null));
  useEffect(() => subscribeToHelloPreview(setHello), []);
  const offered = hello ? shelves.find((s) => s.id === hello)?.videos[0] : undefined;
  /** Anything they open themselves answers him too. */
  const answer = (said: 'watch' | 'later' | 'other') => {
    if (hello && offered) track('home_offer_answered', { show: hello, answer: said });
    clearHello();
    setHello(null);
  };
  const play = (from: OpenedFrom) => (video: ShowVideo) => {
    answer(from === 'loro' ? 'watch' : 'other');
    open(video, from);
  };
  const onReels = () => {
    answer('other');
    openReels();
  };

  const scrollY = useRef(new Animated.Value(0)).current;
  const scrollRef = useRef<ScrollView>(null);
  // Home tapped while on Home: back to the top, as everywhere on iOS.
  useEffect(() => subscribeToHomeTab(() => scrollRef.current?.scrollTo({ y: 0, animated: true })), []);

  return (
    <View style={styles.root}>
      <Animated.ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true })}
      >
        {/* The first card's own colours, out of focus, behind the heading. */}
        {mood && (
          <View style={styles.mood} pointerEvents="none">
            <Art key={mood} episodeId={mood} size="sddefault" blur={40} />
            <Fade id="mood" from={0.45} to={1} />
          </View>
        )}
        <Text style={[styles.heading, { marginTop: topInset + 12 }]} accessibilityRole="header">
          What are we watching?
        </Text>

        {going.length > 0 && <ContinueRow going={going} shows={shows} onPlay={play('continue')} />}

        {shelves.map((shelf) => (
          <Shelf key={shelf.id} shelf={shelf} onPlay={play('shelf')} onParts={setChoosing} />
        ))}

        <Pressable
          onPress={onReels}
          accessibilityRole="button"
          accessibilityLabel={`Reels. ${findCollection(REELS).about}`}
          style={({ pressed }) => [styles.reels, pressed && styles.pressed]}
        >
          <View style={styles.reelsMark}>
            <PlayGlyph size={15} color={MINT} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.reelsTitle}>{findCollection(REELS).label}</Text>
            <Text style={styles.reelsAbout}>{findCollection(REELS).about}</Text>
          </View>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
      </Animated.ScrollView>

      {/* Once the picture has scrolled away, the clock still needs a ground. */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.statusShade,
          {
            height: topInset + 18,
            opacity: scrollY.interpolate({ inputRange: [40, 160], outputRange: [0, 1], extrapolate: 'clamp' }),
          },
        ]}
      >
        <Fade id="status" from={1} to={0} />
      </Animated.View>

      {hello && offered && (
        <HomeHello
          key={hello}
          show={hello}
          video={offered}
          onWatch={() => play('loro')(offered)}
          onLater={() => answer('later')}
        />
      )}

      {choosing && (
        <PartsSheet
          key={choosing.id}
          episode={choosing}
          current={openAt(choosing)}
          onPlay={play('parts')}
          onClose={() => setChoosing(null)}
        />
      )}
    </View>
  );
}

// ------------------------------------------------------------- what to press

type Going = {
  video: ShowVideo;
  /** Stopped inside it; otherwise it is the next one, not begun. */
  resume: boolean;
};

/** One per show they have begun, the last one watched first: where they
    stopped, or what comes after what they finished. */
function goingOn(shelves: readonly (readonly ShowVideo[])[]): Going[] {
  const out: Going[] = [];
  let left = shelves;
  for (;;) {
    const last = latestWatched(left.flat());
    if (!last) return out;
    const shelf = left.find((videos) => videos.includes(last)) ?? [];
    left = left.filter((videos) => videos !== shelf);
    const progress = episodeProgress(last.id);
    if (!progress?.done) {
      out.push({ video: last, resume: progress !== null });
      continue;
    }
    const next = nextOnShelf(shelf, last.id);
    if (next) out.push({ video: next, resume: false });
  }
}

/** The part to open for an episode: the first unfinished one, or the top. */
function openAt(episode: Episode<ShowVideo>): ShowVideo {
  return episode.parts.find((p) => !episodeProgress(p.id)?.done) ?? episode.parts[0];
}

// ----------------------------------------------------------- continue watching

function ContinueRow({
  going,
  shows,
  onPlay,
}: {
  going: readonly Going[];
  shows: readonly ShowVideo[];
  onPlay: (video: ShowVideo) => void;
}) {
  const { width } = useWindowDimensions();
  // Alone it fills the row; with others, the next one looks in from the side.
  const cardW = going.length === 1 ? width - EDGE * 2 : Math.min(Math.round(width * 0.74), 340);
  return (
    <View>
      <Text style={[styles.shelfTitle, styles.edge]}>Continue watching</Text>
      <ScrollView
        horizontal
        scrollEnabled={going.length > 1}
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToInterval={cardW + CARD_GAP}
        contentContainerStyle={styles.row}
      >
        {going.map((g) => (
          <ContinueCard key={g.video.id} {...g} width={cardW} shows={shows} onPlay={onPlay} />
        ))}
      </ScrollView>
    </View>
  );
}

function ContinueCard({
  video,
  resume,
  width,
  shows,
  onPlay,
}: Going & { width: number; shows: readonly ShowVideo[]; onPlay: (video: ShowVideo) => void }) {
  const { clip } = video;
  const show = findCollection(collectionOf(video)).label;
  const parts = clip ? shows.filter((v) => v.clip?.episodeId === clip.episodeId) : [video];
  const at = episodeProgress(video.id);
  const length = video.durationSeconds ?? 0;
  const time = resume && at ? `${minutes(length - at.atSeconds)} left` : minutes(length);
  const where = [clip ? `Part ${clip.part} of ${clip.of}` : resume ? null : 'Next episode', time]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      onPress={() => onPlay(video)}
      accessibilityRole="button"
      accessibilityLabel={`Continue ${show}: ${video.title ?? ''}, ${where}`}
      style={({ pressed }) => [{ width }, pressed && styles.pressed]}
    >
      <View style={[styles.thumb, { width }]}>
        <Art episodeId={episodeIdOf(video)} size="hq720" />
        <View style={styles.thumbShade}>
          <Fade id={`go-${video.id}`} from={0} to={0.8} />
        </View>
        <Segments parts={parts} />
      </View>
      <View style={styles.continueFoot}>
        <View style={styles.flex}>
          <Text style={styles.kicker}>{show}</Text>
          <Text style={styles.continueTitle} numberOfLines={1}>
            {video.title}
          </Text>
          <Text style={styles.where}>{where}</Text>
        </View>
        <View style={styles.playDisc}>
          <PlayGlyph size={18} color="#06130d" />
        </View>
      </View>
    </Pressable>
  );
}

/** One bar per part along the foot of the picture, filled as far as watched. */
function Segments({ parts }: { parts: readonly ShowVideo[] }) {
  return (
    <View style={styles.segments}>
      {parts.map((p) => (
        <View key={p.id} style={styles.segment}>
          <View style={[styles.segmentFill, { width: `${Math.round((episodeProgress(p.id)?.share ?? 0) * 100)}%` }]} />
        </View>
      ))}
    </View>
  );
}

// ------------------------------------------------------------------- the shows

type ShelfData = (typeof COLLECTIONS)[number] & { videos: ShowVideo[] };

type EpisodeActions = {
  onPlay: (video: ShowVideo) => void;
  /** Show the list of an episode's parts. */
  onParts: (episode: Episode<ShowVideo>) => void;
};

function Shelf({ shelf, onPlay, onParts }: { shelf: ShelfData } & EpisodeActions) {
  const episodes = useMemo(() => groupEpisodes(shelf.videos), [shelf.videos]);
  // The row opens where they are in the show, not on episode 1 of 25.
  const [start] = useState(() => {
    const last = lastEpisodeOf(shelf.id);
    return Math.max(0, episodes.findIndex((e) => e.parts.some((p) => p.id === last)));
  });
  return (
    <View>
      <View style={styles.shelfHead}>
        <Text style={styles.shelfTitle}>{shelf.label}</Text>
        <Text style={styles.count}>
          {episodes.length} {shelf.unit}
          {episodes.length === 1 ? '' : 's'}
        </Text>
      </View>
      <Text style={styles.about}>{shelf.about}</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToInterval={CARD_W + CARD_GAP}
        contentOffset={{ x: start * (CARD_W + CARD_GAP), y: 0 }}
        contentContainerStyle={styles.row}
      >
        {episodes.map((e) => (
          <EpisodeCard key={e.id} episode={e} onPlay={onPlay} onParts={onParts} />
        ))}
      </ScrollView>
    </View>
  );
}

function EpisodeCard({ episode, onPlay, onParts }: { episode: Episode<ShowVideo> } & EpisodeActions) {
  const { parts } = episode;
  const single = parts.length === 1;
  const length = minutes(parts.reduce((n, p) => n + (p.durationSeconds ?? 0), 0));
  const at = single ? episodeProgress(parts[0].id) : null;
  const done = parts.every((p) => episodeProgress(p.id)?.done);
  const begun = !done && parts.some((p) => episodeProgress(p.id));
  const summary =
    begun && !single ? `Part ${openAt(episode).clip?.part} of ${parts.length}` : `${parts.length} parts · ${length}`;
  const play = () => onPlay(openAt(episode));
  return (
    <View style={styles.card}>
      <Pressable
        onPress={play}
        accessibilityRole="button"
        accessibilityLabel={`${episode.title}, ${single ? length : summary}${done ? ', watched' : ''}`}
        style={({ pressed }) => pressed && styles.pressed}
      >
        <View style={styles.thumb}>
          {episode.youtubeId && <Art episodeId={episode.id} size="sddefault" />}
          {!single && (
            <>
              <View style={styles.thumbShade}>
                <Fade id={`ep-${episode.id}`} from={0} to={0.8} />
              </View>
              <Segments parts={parts} />
            </>
          )}
          {(single || done) && (
            <View style={[styles.tag, !single && styles.tagOverSegments, done && styles.tagDone]}>
              <Text style={[styles.tagText, done && styles.tagTextDone]}>{done ? '✓ Watched' : length}</Text>
            </View>
          )}
          {at && !at.done && (
            <View style={styles.track}>
              <View style={[styles.trackFill, { width: `${Math.round(at.share * 100)}%` }]} />
            </View>
          )}
        </View>
      </Pressable>
      {/* Over the title, so it sits on one line across the row whatever the
          titles' lengths. */}
      {!single && (
        <Pressable
          onPress={() => onParts(episode)}
          hitSlop={{ top: 4, bottom: 4, right: 16 }}
          accessibilityRole="button"
          accessibilityLabel={`${summary}. Choose a part`}
          style={({ pressed }) => [styles.summary, pressed && styles.pressed]}
        >
          <Text style={styles.summaryText}>{summary}</Text>
          <Svg width={11} height={11} viewBox="0 0 12 12">
            <Path d="M2 4.2 6 8.2l4-4" fill="none" stroke={MINT} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </Pressable>
      )}
      <Pressable onPress={play} accessible={false} style={({ pressed }) => pressed && styles.pressed}>
        <Text style={[styles.cardTitle, single && styles.cardTitleAlone]} numberOfLines={2}>
          {episode.title}
        </Text>
        {episode.titleEs && (
          <Text style={styles.cardTitleEs} numberOfLines={1}>
            {episode.titleEs}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

// ------------------------------------------------------------------ the pieces

/** The screen's own black, from one strength to another, top to bottom. */
function Fade({ id, from, to }: { id: string; from: number; to: number }) {
  return (
    <Svg width="100%" height="100%" preserveAspectRatio="none">
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={GROUND} stopOpacity={from} />
          <Stop offset="0.5" stopColor={GROUND} stopOpacity={from + (to - from) * 0.62} />
          <Stop offset="1" stopColor={GROUND} stopOpacity={to} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

function minutes(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

const GROUND = '#0a0d0b';
const MINT = '#5ee6a8';
const INK = '#f2f5f3';
const EDGE = 20;
const CARD_W = 252;
const CARD_GAP = 14;

const styles = StyleSheet.create({
  /** Above the pill's strip (zIndex 5). */
  root: { backgroundColor: GROUND, bottom: 0, left: 0, position: 'absolute', right: 0, top: 0, zIndex: 7 },
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  body: { gap: 34, paddingBottom: 36 },
  statusShade: { left: 0, position: 'absolute', right: 0, top: 0 },

  mood: { height: 380, left: 0, opacity: 0.75, position: 'absolute', right: 0, top: 0 },
  heading: {
    color: INK,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.8,
    lineHeight: 36,
    marginBottom: -10,
    paddingHorizontal: EDGE,
  },
  edge: { paddingHorizontal: EDGE },
  thumbShade: { bottom: 0, height: '45%', left: 0, position: 'absolute', right: 0 },
  segments: { bottom: 12, flexDirection: 'row', gap: 4, left: 12, position: 'absolute', right: 12 },
  segment: { backgroundColor: 'rgba(242,245,243,0.35)', borderRadius: 3, flex: 1, height: 5, overflow: 'hidden' },
  segmentFill: { backgroundColor: MINT, borderRadius: 3, height: 5 },
  continueFoot: { alignItems: 'center', flexDirection: 'row', gap: 12, marginTop: 11 },
  kicker: { color: MINT, fontSize: 14, fontWeight: '800' },
  continueTitle: { color: INK, fontSize: 18, fontWeight: '800', letterSpacing: -0.3, lineHeight: 23, marginTop: 1 },
  where: { color: 'rgba(242,245,243,0.65)', fontSize: 14, fontVariant: ['tabular-nums'], marginTop: 1 },
  playDisc: {
    alignItems: 'center',
    backgroundColor: MINT,
    borderRadius: 24,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },

  shelfHead: { alignItems: 'baseline', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: EDGE },
  shelfTitle: { color: INK, fontSize: 22, fontWeight: '800', letterSpacing: -0.4 },
  count: { color: 'rgba(242,245,243,0.55)', fontSize: 14, fontWeight: '600' },
  about: { color: 'rgba(242,245,243,0.62)', fontSize: 15, marginTop: 2, paddingHorizontal: EDGE },
  row: { gap: CARD_GAP, paddingHorizontal: EDGE, paddingTop: 14 },
  card: { width: CARD_W },
  thumb: { aspectRatio: 16 / 9, backgroundColor: '#161c19', borderRadius: 16, overflow: 'hidden', width: CARD_W },
  tag: {
    backgroundColor: 'rgba(10,13,11,0.78)',
    borderRadius: 8,
    bottom: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    position: 'absolute',
    right: 10,
  },
  tagOverSegments: { bottom: 26 },
  tagDone: { backgroundColor: MINT },
  tagText: { color: INK, fontSize: 12, fontVariant: ['tabular-nums'], fontWeight: '700' },
  tagTextDone: { color: '#06130d' },
  track: { backgroundColor: 'rgba(10,13,11,0.7)', bottom: 0, height: 4, left: 0, position: 'absolute', right: 0 },
  trackFill: { backgroundColor: MINT, height: 4 },
  cardTitle: { color: INK, fontSize: 16, fontWeight: '700', letterSpacing: -0.1, lineHeight: 21 },
  cardTitleAlone: { marginTop: 10 },
  cardTitleEs: { color: 'rgba(242,245,243,0.55)', fontSize: 14, lineHeight: 19, marginTop: 2 },

  summary: { alignItems: 'center', alignSelf: 'flex-start', flexDirection: 'row', gap: 6, minHeight: 38, paddingTop: 4 },
  summaryText: { color: MINT, fontSize: 14, fontVariant: ['tabular-nums'], fontWeight: '700' },

  reels: {
    alignItems: 'center',
    backgroundColor: '#141a17',
    borderRadius: 18,
    flexDirection: 'row',
    gap: 14,
    marginHorizontal: EDGE,
    padding: 14,
  },
  reelsMark: {
    alignItems: 'center',
    backgroundColor: 'rgba(94,230,168,0.14)',
    borderRadius: 11,
    height: 54,
    justifyContent: 'center',
    width: 38,
  },
  reelsTitle: { color: INK, fontSize: 17, fontWeight: '800' },
  reelsAbout: { color: 'rgba(242,245,243,0.62)', fontSize: 14, marginTop: 2 },
  chevron: { color: 'rgba(242,245,243,0.5)', fontSize: 24, fontWeight: '600' },
});
