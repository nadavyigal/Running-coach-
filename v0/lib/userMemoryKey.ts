// Shared by the browser (lib/userMemory.ts) and app/api/user-memory/route.ts.
// The header carries the signed-out backup secret; it is never put in a URL.
export const USER_MEMORY_KEY_HEADER = 'x-runsmart-memory-key'

// 32 random bytes as lowercase hex.
export const USER_MEMORY_KEY_PATTERN = /^[0-9a-f]{64}$/
