import { NextResponse } from 'next/server'

import { requireApiUser } from '@/lib/api-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { USER_MEMORY_OWNER_HEADER } from '@/lib/userMemoryOwner'

const TABLE_NAME = 'user_memory_snapshots'

// Backups exist only for a signed-in account. The row is keyed by the Supabase
// user from the session (cookie or bearer token), stored in the `device_id`
// column under a `user_memory:auth:` prefix. No client-chosen id is used, so rows
// keyed by a raw device id (old backups) and Garmin export rows are never read or
// written here.
const NO_STORE = { 'Cache-Control': 'no-store' }

const accountRowKey = (accountId: string) => `user_memory:auth:${accountId}`

const isMissingTableError = (error: { message?: string; code?: string } | null): boolean => {
  if (!error) return false
  if (error.code === '42P01') return true
  const message = error.message?.toLowerCase() ?? ''
  return message.includes('could not find the table') || message.includes('schema cache')
}

function adminClient() {
  try {
    return createAdminClient()
  } catch {
    return null
  }
}

// The signed-in account, or the response to send. The browser names the account
// its local data belongs to; if the session changed since, the request is refused.
async function sessionAccount(request: Request): Promise<{ accountId: string } | { response: NextResponse }> {
  const auth = await requireApiUser(request)
  if (auth.response) return { response: auth.response }

  const claimedOwner = request.headers.get(USER_MEMORY_OWNER_HEADER)?.trim() ?? ''
  if (claimedOwner !== auth.user.id) {
    return {
      response: NextResponse.json(
        { error: 'This request was made for a different account.', code: 'BACKUP_OWNER_MISMATCH' },
        { status: 409, headers: NO_STORE }
      ),
    }
  }
  return { accountId: auth.user.id }
}

export async function GET(request: Request) {
  const session = await sessionAccount(request)
  if ('response' in session) return session.response

  const supabase = adminClient()
  if (!supabase) return NextResponse.json({ error: 'Supabase admin client unavailable' }, { status: 503 })

  const { data, error } = await supabase
    .from(TABLE_NAME)
    .select('snapshot')
    .eq('device_id', accountRowKey(session.accountId))
    .maybeSingle()

  if (error && !isMissingTableError(error)) {
    return NextResponse.json({ error: 'Failed to read backup' }, { status: 500 })
  }

  // Older versions stored only the profile id next to the local data. The browser
  // needs the session account's own profile id to prove that data is its own.
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id')
    .eq('auth_user_id', session.accountId)
    .maybeSingle()
  if (profileError) return NextResponse.json({ error: 'Failed to read profile' }, { status: 500 })

  return NextResponse.json(
    { snapshot: data?.snapshot ?? null, profileId: profile?.id ?? null, ...(error ? { disabled: true } : {}) },
    { headers: NO_STORE }
  )
}

export async function PUT(request: Request) {
  const session = await sessionAccount(request)
  if ('response' in session) return session.response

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

  const supabase = adminClient()
  if (!supabase) return NextResponse.json({ error: 'Supabase admin client unavailable' }, { status: 503 })

  const now = new Date().toISOString()
  const { error } = await supabase.from(TABLE_NAME).upsert(
    {
      device_id: accountRowKey(session.accountId),
      snapshot,
      summary: (snapshot as Record<string, unknown>).summary ?? null,
      last_seen_at: now,
      updated_at: now,
    },
    { onConflict: 'device_id' }
  )

  if (error) {
    if (isMissingTableError(error)) return NextResponse.json({ ok: false, disabled: true })
    return NextResponse.json({ error: 'Failed to save backup' }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}
