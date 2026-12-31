import { describe, expect, it, vi } from "vitest";
import { readRecentlyPlayed, syncedPlayStart } from "./sync";

describe("syncedPlayStart", () => {
  it("subtracts the track length from Spotify's end time", () => {
    expect(syncedPlayStart("2024-03-01T12:04:00.000Z", 240_000)).toBe("2024-03-01T12:00:00.000Z");
  });

  it("truncates to the second like imported plays", () => {
    expect(syncedPlayStart("2024-03-01T12:04:00.950Z", 200)).toBe("2024-03-01T12:04:00.000Z");
  });
});

describe("readRecentlyPlayed", () => {
  const item = (id: string | null, extra: object = {}) => ({
    played_at: "2024-03-01T12:04:00.000Z",
    context: null,
    track: { id, name: "Paper Lanterns", duration_ms: 240_000, ...extra },
  });

  it("reads plays whose context is null", () => {
    expect(readRecentlyPlayed([item("abc")])).toMatchObject([
      { track: { id: "abc" }, playedAt: "2024-03-01T12:04:00.000Z" },
    ]);
  });

  it("skips an unreadable item and keeps the rest", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(readRecentlyPlayed([{ track: null }, item("abc")])).toHaveLength(1);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("leaves out local files without failing", () => {
    expect(readRecentlyPlayed([item(null, { is_local: true })])).toEqual([]);
    expect(readRecentlyPlayed([])).toEqual([]);
  });

  it("fails when no item can be read", () => {
    expect(() => readRecentlyPlayed([{ track: null }])).toThrow("could not be read");
  });
});
