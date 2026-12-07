import { useEffect, useMemo, useState } from 'react';
import {
  Dimensions,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SavedWord, Video } from '@loro/core/types';
import { getCatalog } from '@loro/core/catalog';
import { collectionVideos } from '@loro/core/catalog/collectionVideos';
import { cleanWord, normalizeSurface } from '@loro/core/dictionary';
import {
  EXPLANATION_LANGS,
  type ExplanationLang,
  type WordExplanation,
} from '@loro/core/explanations';
import { normalizeAnswer } from '@loro/core/srs';
import { isLocked, learnStep, type LearnStep } from '@loro/core/roadmap';
import { spokenSurfacesCached } from '@loro/core/occurrences';
import { whereItIs } from './whereItIs';
import { storage } from '@loro/core/storage';
import { getExplanations } from '../platform/explanations';
import { track } from '../platform/analytics';
import { SentenceWithHit, TranslationWithHit } from '../feed/SentenceWithHit';
import { STEP_COLOR, StepPips, stepLine } from './learnColors';

/**
 * THE WORD CARD — a flashcard (Radek, 2026-12-07: instead of "watch it in
 * the video" and the three practice exercises, "just a flashcard where you
 * tap the word and see the explanation on it and it takes just a tap").
 *
 *   front   the word, big, in its step colour (learnColors), its pips and
 *           "Written right 1 of 3", and the rule in one line: write it right
 *           3 times in your videos and it is learned
 *   back    one tap: the meaning, the sentence it was saved from (Spanish
 *           and English), the pregenerated explanation when the blob has
 *           one, and where it is on its way back
 *
 * A LOOK, NOT A REVIEW. Flipping writes nothing: only writing the word right
 * in a video moves it (Radek picked "A, just a look"). That keeps "learned"
 * meaning written right three times. ▶ Hear it in a video, Practise now and
 * the three-exercise set (PracticeDrill) are gone: 11 of 210 store installs
 * ever ran the set, and the feed has brought saves back on its own since
 * 1.9.8.
 *
 * THE LOOK IS feed/WordSheet.tsx's ModalShell — a panel hugging its content
 * with a max-height cap, only the text scrolling, over a tappable dimmed
 * backdrop.
 *
 * ⚠️ THE <Modal> ITSELF LIVES IN VocabScreen, not here, and must stay there.
 * The Words screen presents exactly one native window; when each sheet owned
 * its own <Modal>, one could outlive the other and an orphaned window
 * swallowed every touch. This renders panel content, nothing more.
 *
 * EXPLANATIONS ARE A NICETY, STRUCTURALLY. getExplanations() resolves null on
 * anything short of a validated blob and the section simply does not render.
 * The saved sentence is always there, so the back is never empty.
 */

const WINDOW_HEIGHT = Dimensions.get('window').height;
const MAX_PANEL_HEIGHT = Math.round(WINDOW_HEIGHT * 0.8);
/** Half a flip: the card narrows to an edge, the face swaps, it opens again. */
const HALF_FLIP_MS = 130;

/** The user's gloss language if the explanations carry it, else English. */
function explanationLang(): ExplanationLang {
  const lang = storage.getLanguage();
  return (EXPLANATION_LANGS as readonly string[]).includes(lang)
    ? (lang as ExplanationLang)
    : 'en';
}

/** The spoken words of a cue — cues carry words, not a text field. */
function cueWords(video: Video, cueIndex: number): readonly { text: string }[] | null {
  const cue = video.cues[cueIndex];
  if (!cue || cue.words.length === 0) return null;
  return cue.words;
}

const REGISTER_LABEL: Record<string, string> = {
  informal: 'informal',
  formal: 'formal',
  slang: 'slang',
};

export function WordDetailSheet({
  word,
  onClose,
  onRemove,
}: {
  word: SavedWord;
  onClose: () => void;
  /** Called after the user confirms removal; the caller owns the storage call. */
  onRemove: (word: SavedWord) => void;
}) {
  const insets = useSafeAreaInsets();

  const [explanations, setExplanations] =
    useState<ReadonlyMap<string, WordExplanation> | null>(null);
  const [back, setBack] = useState(false);
  const turn = useSharedValue(1);

  // Lazy-load on first open of ANY word — one fetch/parse per process.
  useEffect(() => {
    if (explanations !== null) return;
    let live = true;
    void getExplanations().then((map) => {
      if (live && map) setExplanations(map);
    });
    return () => {
      live = false;
    };
  }, [word, explanations]);

  // A new word opens on its front.
  useEffect(() => {
    setBack(false);
    turn.value = 1;
  }, [word, turn]);

  /** The word's catalog record, for the saved sentence and the explanation. */
  const derived = useMemo(() => {
    // Reels AND the shelves: a word saved from Peppa is said in Peppa.
    const catalog = [...getCatalog(), ...collectionVideos];
    const sourceVideo = catalog.find((v) => v.id === word.videoId) ?? null;
    return { catalog, sourceVideo };
  }, [word]);

  /** Surface → lemma through the dictionaries, as WordSheet does. */
  const explanation = useMemo(() => {
    if (!explanations) return null;
    const key = normalizeSurface(word.text);
    if (!key) return null;
    const videos = derived.sourceVideo
      ? [derived.sourceVideo, ...derived.catalog]
      : derived.catalog;
    for (const video of videos) {
      const gloss = video.dictionary?.[key];
      if (gloss) return explanations.get(gloss.lemma) ?? null;
    }
    return null;
  }, [word, explanations, derived]);

  const lang = explanationLang();

  /**
   * WHERE IT IS: the step (learnStep, the same one the road and the feed's
   * chip draw), plus the two cases with no step — a blue word known from a
   * video but never saved, and a word waiting behind the open window.
   */
  const status = useMemo(() => {
    const all = storage.getSavedWords();
    const key = normalizeAnswer(word.text);
    const saved = all.some((w) => normalizeAnswer(w.text) === key);
    if (!saved) return { saved, step: null as LearnStep | null, line: 'You knew it in a video ✓', locked: false };
    const step = learnStep(word.text, all) ?? 0;
    const locked = step !== 'learned' && isLocked(word, all);
    const where = whereItIs(word, Date.now(), spokenSurfacesCached(getCatalog()));
    const line = locked
      ? 'Waiting on your road. It opens as you learn the words before it.'
      : step === 'learned'
        ? `Learned ✓ · ${where.charAt(0).toLowerCase()}${where.slice(1)}`
        : where;
    return { saved, step, line, locked };
  }, [word]);

  /** A blue word (never saved) keeps the feed's level blue. */
  const colour = status.step === null ? '#57b3f2' : STEP_COLOR[status.step];

  /** The saved sentence: the cue the word was saved from, and its translation. */
  const sentence = useMemo(() => {
    const video = derived.sourceVideo;
    if (!video) return null;
    const words = cueWords(video, word.cueIndex);
    if (!words) return null;
    const cue = video.cues[word.cueIndex];
    const translation = cue?.translations[lang] ?? cue?.translations.en ?? null;
    return { words, translation };
  }, [derived, word, lang]);

  const flip = () => {
    const next = !back;
    if (next) track('word_card_flipped', { step: status.step === null ? 'blue' : String(status.step) });
    turn.value = withTiming(0, { duration: HALF_FLIP_MS, easing: Easing.in(Easing.quad) }, (done) => {
      if (!done) return;
      runOnJS(setBack)(next);
      turn.value = withTiming(1, { duration: HALF_FLIP_MS, easing: Easing.out(Easing.quad) });
    });
  };
  const flipStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: Math.max(turn.value, 0.02) }],
  }));

  const hitKey = normalizeSurface(word.text);

  return (
    <>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.panel, { paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.handleRow}>
          <View style={styles.handle} />
        </View>

        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          <Pressable
            onPress={flip}
            accessibilityRole="button"
            accessibilityLabel={back ? `${cleanWord(word.text)}: ${word.translation}` : cleanWord(word.text)}
            accessibilityHint={back ? 'Flips back to the word' : 'Shows what it means'}
          >
            <Animated.View style={[styles.card, back && styles.cardBack, flipStyle]}>
              {!back ? (
                <View style={styles.front}>
                  {status.step !== null && (
                    <View style={styles.stepRow}>
                      <StepPips step={status.step} size={11} />
                      <Text style={[styles.stepText, { color: colour }]}>{stepLine(status.step)}</Text>
                    </View>
                  )}
                  <Text style={[styles.bigWord, { color: colour }]} adjustsFontSizeToFit numberOfLines={2}>
                    {cleanWord(word.text)}
                  </Text>
                  {/* The rule, where the word is: the answer to "I don't
                      understand how I'm going to learn" (day-0 feedback,
                      2026-12-02). */}
                  {status.step !== null && status.step !== 'learned' && !status.locked && (
                    <Text style={styles.rule}>Write it right 3 times in your videos and it’s learned.</Text>
                  )}
                  <Text style={styles.tapHint}>Tap to see what it means</Text>
                </View>
              ) : (
                <View style={styles.backFace}>
                  {/* THE BACK IS THE OTHER SIDE OF A CARD (Radek, 2026-12-07:
                      "needs to be nicer, more recognizable the translation
                      meanings"): a light face with dark ink, so the flip is
                      unmistakable, and the meaning is the headline. */}
                  <View style={styles.backTop}>
                    <Text style={styles.backWord} numberOfLines={1}>{cleanWord(word.text)}</Text>
                    {status.step !== null && <StepPips step={status.step} size={8} dim="rgba(6,19,13,0.14)" />}
                  </View>

                  <Text style={styles.eyebrow}>MEANS</Text>
                  <Text style={styles.meaning} adjustsFontSizeToFit numberOfLines={3}>
                    {word.translation}
                  </Text>
                  {explanation && (
                    <View style={styles.chipRow}>
                      <Text style={styles.posChip}>{explanation.pos}</Text>
                      {explanation.register && REGISTER_LABEL[explanation.register] && (
                        <Text style={styles.registerChip}>{REGISTER_LABEL[explanation.register]}</Text>
                      )}
                    </View>
                  )}

                  {sentence && (
                    <>
                      <Text style={[styles.eyebrow, styles.eyebrowGap]}>IN YOUR VIDEO</Text>
                      <View style={styles.quote}>
                        <SentenceWithHit
                          words={sentence.words}
                          isHit={(w) => normalizeSurface(w.text) === hitKey}
                          style={styles.quoteEs}
                          hitStyle={styles.quoteHit}
                        />
                        {sentence.translation && (
                          <TranslationWithHit
                            text={sentence.translation}
                            gloss={word.translation}
                            style={styles.quoteEn}
                            hitStyle={styles.quoteEnHit}
                          />
                        )}
                      </View>
                    </>
                  )}

                  {explanation && (
                    <>
                      <Text style={[styles.eyebrow, styles.eyebrowGap]}>HOW IT’S USED</Text>
                      <Text style={styles.explainUsage}>{explanation.usage[lang]}</Text>
                      {explanation.grammar && (
                        <Text style={styles.explainGrammar}>{explanation.grammar[lang]}</Text>
                      )}
                    </>
                  )}
                  <Text style={styles.backHint}>Tap to flip back</Text>
                </View>
              )}
            </Animated.View>
          </Pressable>

          <Text style={[styles.where, status.line.startsWith('In your videos') && styles.whereNow]}>
            {status.line}
          </Text>
        </ScrollView>

        {status.saved && (
          <View style={styles.footer}>
            <Pressable
              onPress={() => {
                onRemove(word);
                onClose();
              }}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${cleanWord(word.text)}`}
              style={({ pressed }) => [styles.removeButton, pressed && styles.pressed]}
            >
              <Text style={styles.removeLabel}>Remove from my words</Text>
            </Pressable>
          </View>
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: MAX_PANEL_HEIGHT,
    backgroundColor: '#121814',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  handleRow: { alignItems: 'center', paddingTop: 10, paddingBottom: 2 },
  handle: {
    backgroundColor: 'rgba(242,245,243,0.3)',
    borderRadius: 2,
    height: 4,
    width: 36,
  },
  scroll: { flexShrink: 1 },
  scrollContent: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 4 },
  footer: { paddingHorizontal: 24 },
  card: {
    backgroundColor: '#1a241f',
    borderColor: 'rgba(242,245,243,0.08)',
    borderRadius: 22,
    borderWidth: 1,
    minHeight: 250,
    paddingHorizontal: 22,
    paddingVertical: 20,
  },
  front: { alignItems: 'center', flex: 1, justifyContent: 'center', minHeight: 210 },
  stepRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  stepText: { fontSize: 13, fontWeight: '800' },
  bigWord: { fontSize: 44, fontWeight: '900', letterSpacing: -0.8, marginTop: 18, textAlign: 'center' },
  rule: {
    color: 'rgba(242,245,243,0.6)',
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
    marginTop: 14,
    textAlign: 'center',
  },
  tapHint: {
    color: 'rgba(242,245,243,0.35)',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 18,
    textAlign: 'center',
  },
  /** The back: paper, not the panel's dark green. */
  cardBack: { backgroundColor: '#f4f6f2', borderColor: 'rgba(6,19,13,0.06)' },
  backFace: { minHeight: 210 },
  backTop: { alignItems: 'center', flexDirection: 'row', gap: 10, justifyContent: 'space-between' },
  backWord: { color: 'rgba(6,19,13,0.55)', flexShrink: 1, fontSize: 16, fontWeight: '800' },
  eyebrow: { color: '#1d9a63', fontSize: 11, fontWeight: '900', letterSpacing: 1.2, marginTop: 16 },
  eyebrowGap: { marginTop: 20 },
  meaning: { color: '#06130d', fontSize: 34, fontWeight: '900', letterSpacing: -0.6, lineHeight: 39, marginTop: 4 },
  quote: {
    backgroundColor: 'rgba(29,154,99,0.08)',
    borderLeftColor: '#1d9a63',
    borderLeftWidth: 3,
    borderRadius: 12,
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  quoteEs: { color: '#06130d', fontSize: 17, fontWeight: '600', lineHeight: 24 },
  quoteHit: { backgroundColor: 'rgba(94,230,168,0.45)', color: '#06130d', fontWeight: '900' },
  quoteEn: { color: 'rgba(6,19,13,0.55)', fontSize: 14, lineHeight: 20, marginTop: 6 },
  quoteEnHit: { color: '#06130d', fontWeight: '800' },
  backHint: {
    color: 'rgba(6,19,13,0.35)',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 20,
    textAlign: 'center',
  },
  where: {
    color: 'rgba(242,245,243,0.55)',
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
    marginTop: 12,
    textAlign: 'center',
  },
  whereNow: { color: '#5ee6a8' },
  explainUsage: { color: 'rgba(6,19,13,0.85)', fontSize: 15, lineHeight: 22, marginTop: 6 },
  explainGrammar: {
    color: 'rgba(6,19,13,0.55)',
    fontSize: 13,
    fontStyle: 'italic',
    lineHeight: 19,
    marginTop: 8,
  },
  chipRow: { flexDirection: 'row', gap: 6, marginTop: 10 },
  posChip: {
    backgroundColor: 'rgba(6,19,13,0.07)',
    borderRadius: 6,
    color: 'rgba(6,19,13,0.6)',
    fontSize: 11,
    fontWeight: '700',
    overflow: 'hidden',
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  registerChip: {
    backgroundColor: 'rgba(242,193,78,0.25)',
    borderRadius: 6,
    color: '#8a5a00',
    fontSize: 11,
    fontWeight: '700',
    overflow: 'hidden',
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  removeButton: { alignItems: 'center', marginTop: 6, paddingVertical: 12 },
  removeLabel: { color: 'rgba(248,113,113,0.85)', fontSize: 13, fontWeight: '600' },
  pressed: { opacity: 0.7 },
});
