/** Why a user's last sync did not finish, stored in `rewind_users.sync_error`. */
export const SyncError = {
  /** Spotify no longer accepts the sign-in: the user has to log in again. */
  Reauthorize: "reauthorize",
  /** Anything else; the next sync tries again. */
  Failed: "failed",
} as const;
export type SyncError = (typeof SyncError)[keyof typeof SyncError];
