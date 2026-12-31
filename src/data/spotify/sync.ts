import { z } from "zod";
import type { Db } from "@/data/supabase/client";
import { PlaySource } from "@/domain/listening";
import type { Track } from "@/domain/music";
import { createKnownPlayFilter, sameListenToleranceMs } from "@/features/import/known-plays";
import { spotifyRequest } from "./api";
import { GetTrackResponse } from "./generated/spotify.zod";
import { mapTrack } from "./mapping";
import { SyncError } from "./sync-error";
import { saveTracks } from "./track-store";

type SyncUser = { id: string; last_sync_cursor_ms: number | null };

/**
 * When a recently played item started, truncated to the second. Spotify's `played_at` is
 * when playback ended (consecutive items are one track length apart), while plays are
 * stored by their start, as imports from the streaming history export are.
 */
export function syncedPlayStart(playedAt: string, durationMs: number): string {
  const start = new Date(playedAt).getTime() - durationMs;
  return new Date(Math.floor(start / 1000) * 1000).toISOString();
}

/**
 * Only the fields a sync needs. Items are checked one by one in `readRecentlyPlayed`,
 * because Spotify sends nulls its schema doesn't allow (`context`, `next`, `cursors`)
 * and one such item would otherwise fail the whole sync.
 */
const recentlyPlayedPage = z.object({
  items: z.array(z.unknown()).nullish(),
  cursors: z.object({ after: z.string().nullish() }).nullish(),
});
const recentItem = z.object({
  played_at: z.iso.datetime({ offset: true }),
  track: GetTrackResponse,
});
/** Local files have no catalog ID, so they are left out on purpose. */
const localItem = z.object({ track: z.object({ is_local: z.literal(true) }) });

/**
 * The plays in a recently played response. Throws when there are items but none can be
 * read, so a changed response format shows up as a failed sync, not as "no new plays".
 */
export function readRecentlyPlayed(
  items: readonly unknown[],
): { track: Track; playedAt: string }[] {
  const plays: { track: Track; playedAt: string }[] = [];
  const problems: string[] = [];
  for (const item of items) {
    if (localItem.safeParse(item).success) continue;
    const parsed = recentItem.safeParse(item);
    const track = parsed.success ? mapTrack(parsed.data.track) : null;
    if (parsed.success && track) plays.push({ track, playedAt: parsed.data.played_at });
    else {
      const issue = parsed.error?.issues[0];
      problems.push(issue ? `${issue.path.join(".")} ${issue.message}` : "track without an ID");
    }
  }
  if (problems.length > 0) {
    const summary = `${problems.length} recently played items could not be read: ${problems[0]}`;
    if (plays.length === 0) throw new Error(summary);
    console.warn(summary);
  }
  return plays;
}

/**
 * Saves the user's recently played tracks. Spotify only exposes the last 50 plays, so
 * this runs whenever the user opens the app. A failure is recorded on the user, for the
 * app to show, and rethrown.
 */
export async function syncRecentlyPlayed(
  db: Db,
  user: SyncUser,
  accessToken: () => Promise<string>,
): Promise<{ added: number }> {
  try {
    return await saveRecentlyPlayed(db, user, await accessToken());
  } catch (error) {
    // An expired sign-in is already recorded as such and must not be overwritten.
    const { error: updateError } = await db
      .from("rewind_users")
      .update({ sync_error: SyncError.Failed, updated_at: new Date().toISOString() })
      .eq("id", user.id)
      .is("sync_error", null);
    if (updateError) console.error("Could not record a failed sync", updateError.message);
    throw error;
  }
}

async function saveRecentlyPlayed(
  db: Db,
  user: SyncUser,
  accessToken: string,
): Promise<{ added: number }> {
  const response = await spotifyRequest(
    accessToken,
    "/me/player/recently-played",
    recentlyPlayedPage,
    { query: { limit: 50, after: user.last_sync_cursor_ms ?? undefined } },
  );
  const recent = readRecentlyPlayed(response.items ?? []).map(({ track, playedAt }) => ({
    track,
    trackId: track.id,
    playedAt: new Date(syncedPlayStart(playedAt, track.durationMs)),
    msPlayed: track.durationMs,
  }));
  await saveTracks(
    db,
    recent.map((play) => play.track),
  );
  const isImported = createKnownPlayFilter(await importedAround(db, user.id, recent));
  const plays = recent
    .filter((play) => !isImported(play))
    .map((play) => ({
      user_id: user.id,
      track_id: play.trackId,
      played_at: play.playedAt.toISOString(),
      ms_played: play.msPlayed,
      source: PlaySource.Synced,
    }));
  let added = 0;
  if (plays.length > 0) {
    const { data, error } = await db
      .from("rewind_plays")
      .upsert(plays, { onConflict: "user_id,track_id,played_at", ignoreDuplicates: true })
      .select("played_at");
    if (error) throw new Error(`Could not save synced plays: ${error.message}`);
    added = data?.length ?? 0;
  }
  const cursor = Number(response.cursors?.after);
  const now = new Date().toISOString();
  const { error: userError } = await db
    .from("rewind_users")
    .update({
      last_sync_at: now,
      sync_error: null,
      updated_at: now,
      ...(Number.isFinite(cursor) && cursor > 0 ? { last_sync_cursor_ms: cursor } : {}),
    })
    .eq("id", user.id);
  if (userError) throw new Error(`Could not save the sync state: ${userError.message}`);
  return { added };
}

/** Imported plays from around the time of the given ones, which may be the same listens. */
async function importedAround(
  db: Db,
  userId: string,
  plays: readonly { playedAt: Date; msPlayed: number }[],
) {
  if (plays.length === 0) return [];
  const starts = plays.map((play) => play.playedAt.getTime());
  const ends = plays.map((play) => play.playedAt.getTime() + play.msPlayed);
  const { data, error } = await db
    .from("rewind_plays")
    .select("track_id, played_at, ms_played")
    .eq("user_id", userId)
    .eq("source", PlaySource.Imported)
    .gte("played_at", new Date(Math.min(...starts) - sameListenToleranceMs).toISOString())
    .lte("played_at", new Date(Math.max(...ends) + sameListenToleranceMs).toISOString())
    .order("played_at", { ascending: false })
    .limit(1000);
  if (error) throw new Error(`Could not load imported plays: ${error.message}`);
  return (data ?? []).map((row) => ({
    trackId: row.track_id,
    playedAt: new Date(row.played_at),
    msPlayed: row.ms_played,
  }));
}

/**
 * Replaces names-only tracks from imports with full data (covers, real artist IDs).
 * Spotify removed batch track lookups, so this fetches one track per request and only
 * a small batch per run to stay well within the rate limit.
 */
export async function enrichImportedTracks(
  db: Db,
  accessToken: string,
  limit = 40,
): Promise<number> {
  const { data } = await db
    .from("rewind_tracks")
    .select("id")
    .is("enriched_at", null)
    .order("updated_at", { ascending: true })
    .limit(limit);
  const tracks: Track[] = [];
  for (const row of data ?? []) {
    const track = mapTrack(
      await spotifyRequest(accessToken, `/tracks/${encodeURIComponent(row.id)}`, GetTrackResponse),
    );
    if (track) tracks.push(track);
  }
  await saveTracks(db, tracks);
  return tracks.length;
}
