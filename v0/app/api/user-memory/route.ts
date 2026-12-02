import { createHash } from 'node:crypto'

import { NextResponse } from 'next/server'

import { requireApiUser } from '@/lib/api-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { USER_MEMORY_KEY_HEADER, USER_MEMORY_KEY_PATTERN } from '@/lib/userMemoryKey'

const TABLE_NAME = 'user_memory_snapshots'

// Who owns a backup is decided here, never by an id the client picks:
//   - Signed in: the Supabase user from the session (cookie or bearer token).
//   - Signed out: a 256-bit secret the browser generates for this route only
//     (lib/userMemory.ts). It travels in a header, never in the URL, and only
//     its SHA-256 hash is stored, so reading the table does not reveal it.
// The row key lives in the `device_id` column under a `user_memory:` prefix.
// Rows keyed by a raw device id (the old scheme) and Garmin export rows
// (`garmin_export:...`) in the same table are unreachable from this route.
const NO_STORE = { 'Cache-Control': 'no-store' }

type Owner = { rowKey: string }

async function resolveOwner(request: Request): Promise<Owner | null> {
  const auth = await requireApiUser(request)
  if (auth.user) {
    return { rowKey: `user_memory:auth:${auth.user.id}` }
  }

  const memoryKey = request.headers.get(USER_MEMORY_KEY_HEADER)?.trim().toLowerCase() ?? ''
  if (!USER_MEMORY_KEY_PATTERN.test(memoryKey)) return null

  const digest = createHash('sha256').update(memoryKey).digest('hex')
  return { rowKey: `user_memory:cap:${digest}` }
}

function ownerRequired(): NextResponse {
  return NextResponse.json(
    { error: 'Sign in or send a valid backup key.', code: 'BACKUP_OWNER_REQUIRED' },
    { status: 401, headers: NO_STORE }
  )
}

const isMissingTableError = (error: { message?: string; code?: string } | null): boolean => {
  if (!error) return false
  if (error.code === '42P01') return true
  const message = error.message?.toLowerCase() ?? ''
  return message.includes('could not find the table') || message.includes('schema cache')
}

export async function GET(request: Request) {
  const owner = await resolveOwner(request)
  if (!owner) return ownerRequired()

  let supabase
  try {
    supabase = createAdminClient()
  } catch {
    return NextResponse.json({ error: 'Supabase admin client unavailable' }, { status: 503 })
  }

  const { data, error } = await supabase
    .from(TABLE_NAME)
    .select('snapshot')
    .eq('device_id', owner.rowKey)
    .maybeSingle()

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json({ snapshot: null, disabled: true }, { headers: NO_STORE })
    }
    return NextResponse.json({ error: 'Failed to read backup' }, { status: 500 })
  }

  return NextResponse.json({ snapshot: data?.snapshot ?? null }, { headers: NO_STORE })
}

export async function PUT(request: Request) {
  const owner = await resolveOwner(request)
  if (!owner) return ownerRequired()

  // The client may also send `deviceId` and `userId`. Both are client-chosen, so they are ignored.
  let payload: { snapshot?: unknown } = {}
  try {
    payload = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 })
  }

  const snapshot = payload?.snapshot
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return NextResponse.json({ error: 'Missing or invalid snapshot' }, { status: 400 })
  }

  let supabase
  try {
    supabase = createAdminClient()
  } catch {
    return NextResponse.json({ error: 'Supabase admin client unavailable' }, { status: 503 })
  }

  const now = new Date().toISOString()
  const { error } = await supabase.from(TABLE_NAME).upsert(
    {
      device_id: owner.rowKey,
      snapshot,
      summary: (snapshot as Record<string, unknown>).summary ?? null,
      last_seen_at: now,
      updated_at: now,
    },
    { onConflict: 'device_id' }
  )

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json({ ok: false, disabled: true })
    }
    return NextResponse.json({ error: 'Failed to save backup' }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}
