import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Episode } from '@loro/core/episodeParts';
import type { Video } from '@loro/core/types';
import { episodeProgress } from './episodeProgress';
import { PlayGlyph } from './PlayButton';

/**
 * THE PARTS OF ONE EPISODE, by name (Radek, 2026-12-28, of the row of
 * numbered boxes that stood under every case: "now it's super cheap").
 * The card itself says how many there are; this is where one is chosen.
 *
 * Nothing navigates while the window is still on screen (ReviewPicker's
 * rule): a tap parks its part, and it plays once the window has gone.
 */
const DISMISS_FALLBACK_MS = 600;

export function PartsSheet<V extends Video>({
  episode,
  current,
  onPlay,
  onClose,
}: {
  episode: Episode<V>;
  /** The part the card itself would open. */
  current: V;
  onPlay: (video: V) => void;
  /** The window is gone, with or without a choice. */
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(true);
  const picked = useRef<V | null>(null);
  const finished = useRef(false);

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    onClose();
    if (picked.current) onPlay(picked.current);
  };
  // onDismiss is iOS-only, and not certain even there.
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => {
    if (visible) return;
    const timer = setTimeout(() => finishRef.current(), DISMISS_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [visible]);

  const close = (video: V | null) => {
    if (!visible) return;
    picked.current = video;
    setVisible(false);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => close(null)} onDismiss={finish}>
      <View style={styles.backdrop}>
        <Pressable
          style={styles.dismissArea}
          onPress={() => close(null)}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 10 }]}>
          <View style={styles.grabber} />
          <Text style={styles.title} numberOfLines={2} accessibilityRole="header">
            {episode.title}
          </Text>
          {episode.titleEs && (
            <Text style={styles.titleEs} numberOfLines={2}>
              {episode.titleEs}
            </Text>
          )}
          <ScrollView style={styles.list} bounces={false}>
            {episode.parts.map((part, i) => (
              <PartRow
                key={part.id}
                part={part}
                // What a part is about is written as the teaser of the one before.
                name={episode.parts[i - 1]?.clip?.next ?? (i === 0 ? 'How it starts' : `Part ${i + 1}`)}
                current={part.id === current.id}
                onPress={() => close(part)}
              />
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function PartRow({ part, name, current, onPress }: {
  part: Video;
  name: string;
  current: boolean;
  onPress: () => void;
}) {
  const progress = episodeProgress(part.id);
  const done = progress?.done ?? false;
  const length = part.durationSeconds ?? 0;
  const time = done
    ? 'Watched'
    : progress
      ? `${minutes(length - progress.atSeconds)} left`
      : minutes(length);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Part ${part.clip?.part}, ${name}, ${time}`}
      style={({ pressed }) => [styles.row, current && styles.rowCurrent, pressed && styles.pressed]}
    >
      <Text style={[styles.number, (current || done) && styles.mint]} allowFontScaling={false}>
        {done ? '✓' : part.clip?.part}
      </Text>
      <View style={styles.flex}>
        <Text style={[styles.name, done && !current && styles.nameDone]} numberOfLines={2}>
          {name}
        </Text>
        <Text style={styles.time}>{time}</Text>
        {progress && !done && (
          <View style={styles.track}>
            <View style={[styles.trackFill, { width: `${Math.round(progress.share * 100)}%` }]} />
          </View>
        )}
      </View>
      {current && (
        <View style={styles.disc}>
          <PlayGlyph size={14} color="#06130d" />
        </View>
      )}
    </Pressable>
  );
}

function minutes(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

const MINT = '#5ee6a8';
const INK = '#f2f5f3';
const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  mint: { color: MINT },
  backdrop: { backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'flex-end' },
  dismissArea: { flex: 1 },
  sheet: {
    backgroundColor: '#141a17',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    maxHeight: '82%',
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  grabber: {
    alignSelf: 'center',
    backgroundColor: 'rgba(242,245,243,0.25)',
    borderRadius: 3,
    height: 5,
    marginBottom: 16,
    width: 38,
  },
  title: {
    color: INK,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.4,
    lineHeight: 25,
    marginBottom: 10,
    paddingHorizontal: 12,
  },
  titleEs: { color: 'rgba(242,245,243,0.55)', fontSize: 15, lineHeight: 20, marginBottom: 10, marginTop: -8, paddingHorizontal: 12 },
  list: { flexGrow: 0 },
  row: {
    alignItems: 'center',
    borderRadius: 16,
    flexDirection: 'row',
    gap: 14,
    minHeight: 66,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  rowCurrent: { backgroundColor: 'rgba(94,230,168,0.1)' },
  number: {
    color: 'rgba(242,245,243,0.5)',
    fontSize: 20,
    fontVariant: ['tabular-nums'],
    fontWeight: '800',
    textAlign: 'center',
    width: 22,
  },
  name: { color: INK, fontSize: 16, fontWeight: '700', letterSpacing: -0.1, lineHeight: 21 },
  nameDone: { color: 'rgba(242,245,243,0.6)' },
  time: { color: 'rgba(242,245,243,0.6)', fontSize: 14, fontVariant: ['tabular-nums'], marginTop: 1 },
  track: {
    backgroundColor: 'rgba(242,245,243,0.18)',
    borderRadius: 2,
    height: 4,
    marginTop: 7,
    overflow: 'hidden',
  },
  trackFill: { backgroundColor: MINT, borderRadius: 2, height: 4 },
  disc: {
    alignItems: 'center',
    backgroundColor: MINT,
    borderRadius: 18,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
});
