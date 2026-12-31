import { describe, expect, it } from "vitest";
import { createKnownPlayFilter } from "./known-plays";

const play = (trackId: string, endedAt: string, msPlayed: number) => ({
  trackId,
  playedAt: new Date(new Date(endedAt).getTime() - msPlayed),
  msPlayed,
});

describe("createKnownPlayFilter", () => {
  it("matches the same listen by its end, even when the lengths differ", () => {
    const isKnown = createKnownPlayFilter([play("a", "2024-03-01T12:04:00Z", 240_000)]);
    expect(isKnown(play("a", "2024-03-01T12:04:02Z", 90_000))).toBe(true);
  });

  it("keeps plays in a gap between known plays", () => {
    const isKnown = createKnownPlayFilter([
      play("a", "2024-03-01T12:00:00Z", 200_000),
      play("a", "2024-03-20T12:00:00Z", 200_000),
    ]);
    expect(isKnown(play("a", "2024-03-10T12:00:00Z", 200_000))).toBe(false);
  });

  it("keeps another track that ended at the same time", () => {
    const isKnown = createKnownPlayFilter([play("a", "2024-03-01T12:00:00Z", 200_000)]);
    expect(isKnown(play("b", "2024-03-01T12:00:00Z", 200_000))).toBe(false);
  });

  it("uses each known play once, so a quick repeat is kept", () => {
    const isKnown = createKnownPlayFilter([play("a", "2024-03-01T12:00:00Z", 40_000)]);
    expect(isKnown(play("a", "2024-03-01T12:00:00Z", 40_000))).toBe(true);
    expect(isKnown(play("a", "2024-03-01T12:00:40Z", 40_000))).toBe(false);
  });
});
