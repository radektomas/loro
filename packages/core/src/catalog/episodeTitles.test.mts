import assert from 'node:assert/strict';
import { test } from 'node:test';
import collectionData from '../../../../data/collections.json' with { type: 'json' };
import { groupEpisodes } from '../episodeParts.ts';
import { collectionVideos } from './collectionVideos.ts';
import { EPISODE_TITLES_EN } from './episodeTitles.ts';

test('every episode has an English name, and every name an episode', () => {
  const ids = (collectionData as { id: string }[]).map((e) => e.id);
  assert.deepEqual(ids.filter((id) => !EPISODE_TITLES_EN[id]), []);
  assert.deepEqual(Object.keys(EPISODE_TITLES_EN).filter((id) => !ids.includes(id)), []);
});

test('the English name leads, the Spanish one follows when it differs', () => {
  const episodes = groupEpisodes(collectionVideos);
  const beach = episodes.find((e) => e.id === 'x-JbBCTsp6w');
  assert.equal(beach?.title, 'The beach');
  assert.equal(beach?.titleEs, 'La playa');
  assert.equal(episodes.find((e) => e.id === 'XH_bZC8d6dg')?.titleEs, undefined);
});
