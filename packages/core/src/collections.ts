import type { Video } from './types.ts';

/**
 * THE COLLECTIONS — what the feed's chip row offers (2026-09-11).
 *
 * Radek: "give an option to switch between reels, Peppa Pig, some
 * telenovelas and Masha and the Bear". Everything under the chips is the
 * same feed — the same swipe, band, saved words, blanks, level words,
 * review and goal — only the list of videos and the shape of the box
 * change. Reels are vertical and shuffled; every other collection is
 * landscape and in episode order.
 *
 * The id is what a catalog entry carries in `collection`; absent means
 * reels, so every video published before this existed is a reel without a
 * migration. The order here is the order of the chips.
 */
export type Collection = {
  id: string;
  /** The chip's label. */
  label: string;
  /** Landscape 16:9, in episode order — everything but reels. */
  episodes: boolean;
  /** One line under the name on the shows screen: what it is, who it suits. */
  about: string;
  /** What one entry is called when counted ("3 cases"). */
  unit: string;
  /** Spoken fast: shown after the easier shows to someone starting out. */
  fast?: boolean;
};

export const REELS = 'reels';

export const COLLECTIONS: readonly Collection[] = [
  { id: REELS, label: 'Reels', episodes: false, about: 'Real people, under a minute each', unit: 'clip' },
  { id: 'peppa', label: 'Peppa Pig', episodes: true, about: 'Slow and clear. Great for beginners', unit: 'episode' },
  // The official channel's whole episodes cut down to five minutes. Picked by
  // reading the captions: whole stories, Latin American dub only.
  { id: 'bob', label: 'SpongeBob', episodes: true, about: 'Silly, short and easy to follow', unit: 'episode' },
  // Radek, 2026-12-29: "i dont want shorts i want normal episodes, we can cut
  // them". The official channel's full episodes, each watched in two parts.
  { id: 'bluey', label: 'Bluey', episodes: true, about: 'A warm family, everyday words', unit: 'episode' },
  // Radek, 2026-12-28: "these longer shows are better for learning". Cases
  // are picked by hand (no abuse, no explicit scenes) and cut into parts.
  { id: 'caso', label: 'Caso Cerrado', episodes: true, about: 'TV court drama. Fast, natural Spanish', unit: 'case', fast: true },
  // Masha and the novelas were shelves here until 2026-09-21. Radek:
  // "in the next update I will just release Peppa Pig — we don't have them
  // yet". A shelf returns when it has episodes to show, not before.
];

export function collectionOf(video: Pick<Video, 'collection'>): string {
  return video.collection ?? REELS;
}

export function findCollection(id: string): Collection {
  return COLLECTIONS.find((c) => c.id === id) ?? COLLECTIONS[0];
}

/** Landscape box and episode order, or the vertical reel? */
export function isEpisodes(id: string): boolean {
  return findCollection(id).episodes;
}
