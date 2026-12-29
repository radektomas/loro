import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { collectionOf, findCollection } from '@loro/core/collections';
import type { Video } from '@loro/core/types';
import { episodeIdOf } from '@loro/core/episodeParts';
import { usePlayerApi, usePlayerClock, usePlayerStatus } from '../player/PlayerHost';
import { noteEpisodePosition } from './episodeProgress';
import { Art } from './EpisodeArt';
import { PlayButton } from './PlayButton';

/**
 * THE END OF A PART, OR OF AN EPISODE (Radek, 2026-12-28: "the user finishes
 * the 5 minutes and gets offered either to continue or not").
 *
 * EpisodeEndWatcher renders nothing: it reads the clock, stops the video at
 * the end and says so once. A part ends where core/episodeParts cut it; a whole
 * episode a moment before the file does, ahead of YouTube's own end screen.
 */
type ShowVideo = Video & { youtubeId: string };

const TICK_MS = 150;
/** Before a whole video's end: its listed length is rounded to the second. */
const FILE_END_PAD_S = 1.2;
/** A clock further past the end than this belongs to another part. */
const OVERRUN_S = 4;

export function EpisodeEndWatcher({
  video,
  active,
  onEnd,
}: {
  video: ShowVideo | null;
  active: boolean;
  onEnd: (video: ShowVideo) => void;
}) {
  const api = usePlayerApi();
  const status = usePlayerStatus();
  const { anchorTime, anchorAt, isPlaying, rate } = usePlayerClock();
  const loadedRef = useRef(status.loadedVideoId);
  loadedRef.current = status.loadedVideoId;
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  useEffect(() => {
    if (!video || !active) return;
    const endAt = video.clip?.end ?? (video.durationSeconds ? video.durationSeconds - FILE_END_PAD_S : null);
    if (endAt === null) return;
    const timer = setInterval(() => {
      if (loadedRef.current !== video.youtubeId || !isPlaying.value) return;
      const t = anchorTime.value + ((Date.now() - anchorAt.value) / 1000) * rate.value;
      if (t < endAt || t > endAt + OVERRUN_S) return;
      clearInterval(timer);
      api.pause();
      noteEpisodePosition(collectionOf(video), video, endAt);
      onEndRef.current(video);
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [video, active, api, anchorTime, anchorAt, isPlaying, rate]);

  return null;
}

export type EpisodeScore = { right: number; asked: number };

export function EpisodeEndCard({
  video,
  next,
  score,
  onContinue,
  onLater,
}: {
  video: ShowVideo;
  next: ShowVideo | null;
  score: EpisodeScore;
  onContinue: () => void;
  onLater: () => void;
}) {
  const { clip } = video;
  const moreParts = clip !== undefined && next?.clip?.episodeId === clip.episodeId;
  const unit = findCollection(collectionOf(video)).unit;
  return (
    <View style={styles.backdrop}>
      <View style={styles.card}>
        <Text style={styles.title}>{moreParts ? `Part ${clip.part} of ${clip.of} done` : `You finished the ${unit}!`}</Text>
        {score.asked > 0 && (
          <Text style={styles.score}>
            You got {score.right} of {score.asked} {score.asked === 1 ? 'word' : 'words'}
          </Text>
        )}
        {next && (
          <Pressable
            onPress={onContinue}
            accessibilityRole="button"
            accessibilityLabel={`Next: ${next.title ?? ''}${next.clip ? `, part ${next.clip.part} of ${next.clip.of}` : ''}`}
            style={({ pressed }) => [styles.next, pressed && styles.pressed]}
          >
            <View style={styles.picture}>
              <Art episodeId={episodeIdOf(next)} size="hq720" />
              <View style={styles.tag}>
                <Text style={styles.tagText}>{Math.max(1, Math.round((next.durationSeconds ?? 0) / 60))} min</Text>
              </View>
            </View>
            <Text style={styles.nextLabel}>Next{next.clip ? ` · Part ${next.clip.part} of ${next.clip.of}` : ''}</Text>
            <Text style={styles.nextText} numberOfLines={2}>
              {next.title}
            </Text>
            {moreParts && clip.next && <Text style={styles.teaser}>{clip.next}</Text>}
          </Pressable>
        )}
        <View style={styles.cta}>
          <PlayButton
            icon={next !== null}
            label={!next ? 'Pick something else' : moreParts ? 'Continue' : `Next ${unit}`}
            onPress={next ? onContinue : onLater}
          />
        </View>
        {next && (
          <Pressable
            onPress={onLater}
            accessibilityRole="button"
            style={({ pressed }) => [styles.later, pressed && styles.pressed]}
          >
            <Text style={styles.laterText}>Not now</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  /** DayDoneCard's shell: the poster shows through, the player is hidden. */
  backdrop: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    alignItems: 'center',
    backgroundColor: 'rgba(10,13,11,0.86)',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    backgroundColor: '#141a17',
    borderColor: 'rgba(94,230,168,0.35)',
    borderRadius: 20,
    borderWidth: 1,
    padding: 22,
    width: '100%',
  },
  title: { color: '#5ee6a8', fontSize: 24, fontWeight: '800', letterSpacing: -0.4, textAlign: 'center' },
  score: { color: 'rgba(242,245,243,0.8)', fontSize: 16, marginTop: 6, textAlign: 'center' },
  next: { marginTop: 18 },
  picture: { aspectRatio: 16 / 9, backgroundColor: '#1d2420', borderRadius: 14, overflow: 'hidden' },
  tag: {
    backgroundColor: 'rgba(10,13,11,0.78)',
    borderRadius: 8,
    bottom: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    position: 'absolute',
    right: 10,
  },
  tagText: { color: '#f2f5f3', fontSize: 12, fontWeight: '700' },
  nextLabel: { color: 'rgba(242,245,243,0.6)', fontSize: 14, fontWeight: '700', marginTop: 12 },
  nextText: { color: '#f2f5f3', fontSize: 18, fontWeight: '800', letterSpacing: -0.2, lineHeight: 23, marginTop: 2 },
  teaser: { color: 'rgba(242,245,243,0.75)', fontSize: 15, lineHeight: 20, marginTop: 4 },
  cta: { marginTop: 20 },
  later: { alignItems: 'center', marginTop: 4, paddingVertical: 12 },
  laterText: { color: 'rgba(242,245,243,0.6)', fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.7 },
});
