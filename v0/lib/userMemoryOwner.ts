// Shared by lib/userMemory.ts (browser) and app/api/user-memory/route.ts.
// The browser names the account its local data belongs to in this header; the
// route refuses a request made for any account but the session's.
export const USER_MEMORY_OWNER_HEADER = 'x-runsmart-memory-owner'

// Owner recorded for local data used while signed out. It has no backup.
export const SIGNED_OUT_OWNER = 'signed-out'
