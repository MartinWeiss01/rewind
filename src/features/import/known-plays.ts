type TimedPlay = { trackId: string; playedAt: Date; msPlayed: number };

/**
 * How far apart the two sources may put the end of the same listen. The end is compared
 * because synced plays don't say how long they really lasted, so their start is a guess.
 */
export const sameListenToleranceMs = 60_000;

const endOf = (play: TimedPlay) => play.playedAt.getTime() + play.msPlayed;

/**
 * Splits off plays the other source already recorded: same track, ending at about the
 * same time. Each known play accounts for one candidate, so repeats are kept.
 */
export function createKnownPlayFilter(known: readonly TimedPlay[]) {
  const endsByTrack = new Map<string, number[]>();
  for (const play of known) {
    const ends = endsByTrack.get(play.trackId);
    if (ends) ends.push(endOf(play));
    else endsByTrack.set(play.trackId, [endOf(play)]);
  }
  /** True when the play is already known; that known play is then used up. */
  return (candidate: TimedPlay): boolean => {
    const ends = endsByTrack.get(candidate.trackId) ?? [];
    const end = endOf(candidate);
    let nearest = -1;
    let distance = sameListenToleranceMs;
    ends.forEach((knownEnd, index) => {
      const gap = Math.abs(knownEnd - end);
      if (gap <= distance) {
        nearest = index;
        distance = gap;
      }
    });
    if (nearest === -1) return false;
    ends.splice(nearest, 1);
    return true;
  };
}
