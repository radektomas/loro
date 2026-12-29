import type { ShowId } from './layout';

/**
 * THE LESSON'S REAL MOMENTS (Radek, 2026-12-29: "I would be happier if there
 * is real footage from ... whatever they choose, or at least the same show").
 *
 * Two lines per show, from two different episodes, sharing one everyday word.
 * The first plays through and the word is tapped; in the second the word
 * is heard into its gap and the video stops for it to be typed, as with every
 * blank in the feed (Radek, 2026-12-29: "hear the word first and then type it
 * like it actually happens inside loro").
 *
 * The lines are the shelves' own subtitles, word for word, and the times are
 * the source video's (scripts/onboarding-scene.test.mts holds them to
 * collectionVideos, so an edit there cannot leave a wrong line here).
 */
export type Spoken = {
  /** As shown, with its punctuation. */
  text: string;
  gloss: string;
  /** When it is said, in the source video's seconds. */
  at: number;
};

export type Moment = {
  /** The catalog entry, and the video YouTube plays. */
  entry: string;
  youtubeId: string;
  /** Starts a little before the line, so there is a scene to walk into. */
  from: number;
  to: number;
  words: readonly Spoken[];
  /** Which word is the lesson's. */
  target: number;
  en: string;
};

export type Lesson = {
  word: string;
  gloss: string;
  tap: Moment;
  back: Moment;
  /**
   * Where the second line stops: once its word has been HEARD, exactly where
   * the feed holds a blank (feed/recall.ts: the word's end, kept a little
   * inside the line).
   */
  heard: number;
};

const w = (text: string, gloss: string, at: number): Spoken => ({ text, gloss, at });

export const LESSONS: Record<ShowId, Lesson> = {
  peppa: {
    heard: 87.32,
    word: 'jugar',
    gloss: 'to play',
    tap: {
      entry: 'wknTDXPpcE0', youtubeId: 'wknTDXPpcE0', from: 33.6, to: 37.6, target: 3,
      words: [w('¿Podemos', 'can we', 36), w('salir', 'go out', 36.36), w('a', 'to', 36.68), w('jugar?', 'to play', 36.84)],
      en: 'Can we go out to play?',
    },
    back: {
      entry: 'UFV7XljO82s', youtubeId: 'UFV7XljO82s', from: 83.2, to: 88.6, target: 2,
      words: [w('Vete', 'go', 86.52), w('a', 'to', 86.88), w('jugar', 'to play', 87), w('con', 'with', 87.32), w('tus', 'your', 87.48), w('juguetes.', 'toys', 87.76)],
      en: 'Go play with your toys.',
    },
  },
  caso: {
    heard: 445.24,
    word: 'dinero',
    gloss: 'money',
    tap: {
      entry: 'L41nc2p5_LM_p2', youtubeId: 'L41nc2p5_LM', from: 374.3, to: 376.2, target: 5,
      words: [w('Yo', 'I', 374.4), w('agarré,', 'went and', 374.52), w('le', 'to him', 374.96), w('di', 'gave', 375.08), w('el', 'the', 375.24), w('dinero,', 'money', 375.4)],
      en: 'So I gave him the money.',
    },
    back: {
      entry: 'mTxcazYEuaU_p2', youtubeId: 'mTxcazYEuaU', from: 443.4, to: 446, target: 1,
      words: [w('¿cuánto', 'how much', 444.4), w('dinero', 'money', 444.76), w('representan?', 'do they come to', 445.24)],
      en: 'How much money is that?',
    },
  },
  bob: {
    heard: 294.474,
    word: 'espera',
    gloss: 'wait',
    tap: {
      entry: 'FkCfBz4O38g', youtubeId: 'FkCfBz4O38g', from: 180.8, to: 184.75, target: 0,
      words: [w('Espera', 'wait', 183.45), w('un', 'a', 183.85), w('segundo.', 'second', 183.93)],
      en: 'Hold on a second.',
    },
    back: {
      entry: '0LLdoglIFcI', youtubeId: '0LLdoglIFcI', from: 291.9, to: 294.65, target: 2,
      words: [w('¡Oye,', 'hey', 293.41), w('chico,', 'kid', 293.73), w('espera!', 'wait', 294.09)],
      en: 'Hey, kid, wait!',
    },
  },
  bluey: {
    heard: 2302.536,
    word: 'jugar',
    gloss: 'to play',
    tap: {
      entry: 'jc508Y76xb8_p1', youtubeId: 'c7QvC3fGNo0', from: 820.4, to: 822.6, target: 1,
      words: [w('¿Quieres', 'do you want', 820.66), w('jugar', 'to play', 821.22), w('con', 'with', 821.62), w('nosotras?', 'us', 821.82)],
      en: 'Wanna play with us?',
    },
    back: {
      entry: 'NsRXkUs06mM_p2', youtubeId: 'c7QvC3fGNo0', from: 2299.3, to: 2302.9, target: 3,
      words: [w('Ya', 'anymore', 2301.1), w('no', 'don’t', 2301.38), w('quiero', 'I want', 2301.62), w('jugar.', 'to play', 2302.06)],
      en: 'I don’t wanna play anymore.',
    },
  },
};
