// Shared by the browser (lib/userMemory.ts) and app/api/user-memory/route.ts.
// The header carries the signed-out backup secret; it is never put in a URL.
export const USER_MEMORY_KEY_HEADER = 'x-runsmart-memory-key'

// 32 random bytes as lowercase hex.
export const USER_MEMORY_KEY_PATTERN = /^[0-9a-f]{64}$/

// The account the browser built the snapshot for: a Supabase user id, or SIGNED_OUT_OWNER.
// The route refuses an upload whose owner is not the session's.
export const USER_MEMORY_OWNER_HEADER = 'x-runsmart-memory-owner'
export const SIGNED_OUT_OWNER = 'signed-out'

// updated_at of the account backup this browser last restored or wrote, or
// NO_BACKUP_BASE when it saw that the account had none. An account backup is
// replaced only when this matches, so a browser that has not restored cannot overwrite it.
export const USER_MEMORY_BASE_HEADER = 'x-runsmart-memory-base'
export const NO_BACKUP_BASE = 'none'

// Raw device ids from the old scheme (lib/userMemory.ts getDeviceId): a UUID, or
// `${Date.now()}-${hex}` where crypto.randomUUID was missing.
export const LEGACY_DEVICE_ID_PATTERN =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{13}-[0-9a-f]{6,16})$/
