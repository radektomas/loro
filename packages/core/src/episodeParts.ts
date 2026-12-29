import type { Video } from './types.ts';

/**
 * A LONG EPISODE, WATCHED IN PARTS (Radek, 2026-12-28: "split each into 5
 * minute blocks, and the user gets offered either to continue or not").
 *
 * One YouTube video, several entries. Each part is a Video of its own, with
 * its own id, its own cues and its own length, so the blank budget, saved
 * words, progress and review all work per part without knowing that parts
 * exist. What they share is the youtubeId and the clock: cue times stay the
 * SOURCE video's, and `clip` says which stretch of it this part plays.
 *
 * The cut points are chosen by hand, at a cliffhanger. A part's id carries its
 * number and saved words carry cue indexes inside it, so once a build has
 * shipped, moving a cut point moves words people saved.
 */
export type PartCut = {
  /** Source second this part ends at; it snaps to the line being spoken. */
  end: number;
  /** What the next part answers, for the card between them. */
  next?: string;
};

/** The player gets this much run-up before a part's first word. */
const LEAD_IN_S = 0.3;
/** ...and the last word this much air. */
const TAIL_S = 0.25;

export function splitEpisode(video: Video, cuts: readonly PartCut[], startAt = 0): Video[] {
  const parts: Video[] = [];
  let from = startAt;
  for (const cut of cuts) {
    const cues = video.cues.filter((c) => c.start >= from && c.start < cut.end);
    from = cut.end;
    if (cues.length === 0) continue;
    parts.push({ ...video, cues, clip: { episodeId: video.id, part: 0, of: 0, start: 0, end: 0, next: cut.next } });
  }
  return parts.map((p, i) => {
    const nextStart = parts[i + 1]?.cues[0].start ?? Infinity;
    const start = Math.max(0, p.cues[0].start - LEAD_IN_S);
    const end = Math.min(p.cues[p.cues.length - 1].end + TAIL_S, nextStart);
    return {
      ...p,
      id: `${video.id}_p${i + 1}`,
      durationSeconds: Math.round(end - start),
      clip: { ...p.clip!, part: i + 1, of: parts.length, start, end },
    };
  });
}

export type Episode<V extends Video = Video> = {
  id: string;
  title: string;
  titleEs?: string;
  youtubeId?: string;
  /** One entry for an episode that is watched whole. */
  parts: V[];
};

/** The episode a video is, or is a part of. */
export function episodeIdOf(video: Pick<Video, 'id' | 'clip'>): string {
  return video.clip?.episodeId ?? video.id;
}

/** A shelf's list back into episodes, in order. */
export function groupEpisodes<V extends Video>(videos: readonly V[]): Episode<V>[] {
  const out: Episode<V>[] = [];
  for (const v of videos) {
    const id = episodeIdOf(v);
    const last = out[out.length - 1];
    if (last?.id === id) last.parts.push(v);
    else out.push({ id, title: v.title ?? v.creator, titleEs: v.titleEs, youtubeId: v.youtubeId, parts: [v] });
  }
  return out;
}

/** What plays after this one on its shelf: the next part, else the next episode. */
export function nextOnShelf<V extends Video>(videos: readonly V[], id: string): V | null {
  const i = videos.findIndex((v) => v.id === id);
  return i >= 0 ? (videos[i + 1] ?? null) : null;
}
