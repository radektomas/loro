import { getCatalog } from '@loro/core/catalog';
import { collectionVideos } from '@loro/core/catalog/collectionVideos';
import type { Video } from '@loro/core/types';

/**
 * EVERYTHING A WORD CAN COME BACK IN: the reels catalog, then the shows.
 *
 * Review used to search the reels alone, so a word saved from Peppa and said
 * in no reel could never be reviewed. The shows are the centre now
 * (Radek, 2026-12-28), so they count.
 *
 * One array per catalog, because core remembers what a catalog speaks by the
 * array itself (occurrences.spokenSurfacesCached).
 */
let from: readonly Video[] | null = null;
let all: Video[] = [];

export function allVideos(): Video[] {
  const catalog = getCatalog();
  if (catalog !== from) {
    from = catalog;
    const have = new Set(catalog.map((v) => v.id));
    all = [...catalog, ...collectionVideos.filter((v) => !have.has(v.id))];
  }
  return all;
}
