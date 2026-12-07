import { createHash } from 'node:crypto'

import { NextResponse } from 'next/server'

import { requireApiUser } from '@/lib/api-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  LEGACY_DEVICE_ID_PATTERN,
  LEGACY_PROOF_PATTERN,
  NO_BACKUP_BASE,
  SIGNED_OUT_OWNER,
  USER_MEMORY_BASE_HEADER,
  USER_MEMORY_KEY_HEADER,
  USER_MEMORY_KEY_PATTERN,
  USER_MEMORY_OWNER_HEADER,
  legacyProofInput,
} from '@/lib/userMemoryKey'

const TABLE_NAME = 'user_memory_snapshots'
const UNIQUE_VIOLATION = '23505'

// Who owns a backup is decided here, never by an id the client picks:
//   - Signed in: the Supabase user from the session (cookie or bearer token).
//   - Signed out: a 256-bit secret the browser generates for this route only
//     (lib/userMemory.ts). It travels in a header, never in the URL, and only
//     its SHA-256 hash is stored, so reading the table does not reveal it.
// The row key lives in the `device_id` column under a `user_memory:` prefix.
// Rows keyed by a raw device id (the old scheme) are reachable only through the
// one-time sign-in claim in POST. Garmin export rows (`garmin_export:...`) never are.
const NO_STORE = { 'Cache-Control': 'no-store' }

type Owner = { rowKey: string; accountId: string | null }

const accountRowKey = (accountId: string) => `user_memory:auth:${accountId}`

function signedOutRowKey(request: Request): string | null {
  const memoryKey = request.headers.get(USER_MEMORY_KEY_HEADER)?.trim().toLowerCase() ?? ''
  if (!USER_MEMORY_KEY_PATTERN.test(memoryKey)) return null
  return `user_memory:cap:${createHash('sha256').update(memoryKey).digest('hex')}`
}

async function resolveOwner(request: Request): Promise<Owner | null> {
  const auth = await requireApiUser(request)
  if (auth.user) {
    return { rowKey: accountRowKey(auth.user.id), accountId: auth.user.id }
  }

  const rowKey = signedOutRowKey(request)
  return rowKey ? { rowKey, accountId: null } : null
}

function ownerRequired(): NextResponse {
  return NextResponse.json(
    { error: 'Sign in or send a valid backup key.', code: 'BACKUP_OWNER_REQUIRED' },
    { status: 401, headers: NO_STORE }
  )
}

// The browser names the account it is acting for. If the session changed since,
// the request belongs to someone else and is refused.
const ownerHeaderMatches = (request: Request, accountId: string | null): boolean =>
  (request.headers.get(USER_MEMORY_OWNER_HEADER)?.trim() ?? '') === (accountId ?? SIGNED_OUT_OWNER)

function conflict(code: 'BACKUP_OWNER_MISMATCH' | 'BACKUP_NOT_RESTORED', error: string): NextResponse {
  return NextResponse.json({ error, code }, { status: 409, headers: NO_STORE })
}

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

export async function GET(request: Request) {
  const owner = await resolveOwner(request)
  if (!owner) return ownerRequired()
  if (request.headers.has(USER_MEMORY_OWNER_HEADER) && !ownerHeaderMatches(request, owner.accountId)) {
    return conflict('BACKUP_OWNER_MISMATCH', 'The session no longer belongs to this account.')
  }

  const supabase = adminClient()
  if (!supabase) return NextResponse.json({ error: 'Supabase admin client unavailable' }, { status: 503 })

  const { data, error } = await supabase
    .from(TABLE_NAME)
    .select('snapshot, updated_at')
    .eq('device_id', owner.rowKey)
    .maybeSingle()

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json({ snapshot: null, updatedAt: null, disabled: true }, { headers: NO_STORE })
    }
    return NextResponse.json({ error: 'Failed to read backup' }, { status: 500 })
  }

  return NextResponse.json(
    { snapshot: data?.snapshot ?? null, updatedAt: data?.updated_at ?? null },
    { headers: NO_STORE }
  )
}

export async function PUT(request: Request) {
  const owner = await resolveOwner(request)
  if (!owner) return ownerRequired()

  if (!ownerHeaderMatches(request, owner.accountId)) {
    return conflict('BACKUP_OWNER_MISMATCH', 'This backup was built for a different account.')
  }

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
  const row = {
    device_id: owner.rowKey,
    snapshot,
    summary: (snapshot as Record<string, unknown>).summary ?? null,
    last_seen_at: now,
    updated_at: now,
  }

  // A signed-out row belongs to one browser's key, so it is simply replaced.
  if (!owner.accountId) {
    const { error } = await supabase.from(TABLE_NAME).upsert(row, { onConflict: 'device_id' })
    if (error) {
      if (isMissingTableError(error)) return NextResponse.json({ ok: false, disabled: true })
      return NextResponse.json({ error: 'Failed to save backup' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  }

  // An account row is shared by every browser of the account. It is created only
  // by a browser that saw no backup, and replaced only by one whose base matches
  // the stored updated_at, i.e. that restored (or wrote) the current backup.
  const base = request.headers.get(USER_MEMORY_BASE_HEADER)?.trim() ?? ''
  if (!base) return conflict('BACKUP_NOT_RESTORED', 'Restore the account backup before replacing it.')

  const result =
    base === NO_BACKUP_BASE
      ? await supabase.from(TABLE_NAME).insert(row).select('updated_at').single()
      : await supabase
          .from(TABLE_NAME)
          .update(row)
          .eq('device_id', owner.rowKey)
          .eq('updated_at', base)
          .select('updated_at')

  if (result.error) {
    if (result.error.code === UNIQUE_VIOLATION) {
      return conflict('BACKUP_NOT_RESTORED', 'Restore the account backup before replacing it.')
    }
    if (isMissingTableError(result.error)) return NextResponse.json({ ok: false, disabled: true })
    return NextResponse.json({ error: 'Failed to save backup' }, { status: 500 })
  }

  const written = (Array.isArray(result.data) ? result.data[0] : result.data) as { updated_at?: string } | undefined
  if (!written?.updated_at) {
    return conflict('BACKUP_NOT_RESTORED', 'Restore the account backup before replacing it.')
  }

  return NextResponse.json({ ok: true, updatedAt: written.updated_at })
}

// POST: sign-in claim. Moves one backup this browser can prove it holds into the
// signed-in account, only while the account has no backup:
//   1. the signed-out backup (proof: the backup key header);
//   2. a legacy raw device-id backup (proof: the device id this browser kept in
//      localStorage, plus a hash of the local user the backup was built from,
//      since old builds exposed device ids in URLs and logs; the browser sends
//      them once, on its first sign-in).
// The move renames the row's key to the account's key in one UPDATE. The unique
// device_id refuses it when the account already has a backup, and the old key no
// longer exists afterwards, so the same backup cannot be claimed twice.
export async function POST(request: Request) {
  const auth = await requireApiUser(request)
  if (auth.response) return auth.response
  if (!ownerHeaderMatches(request, auth.user.id)) {
    return conflict('BACKUP_OWNER_MISMATCH', 'The session no longer belongs to this account.')
  }

  let payload: { legacyDeviceId?: unknown; legacyProofs?: unknown } = {}
  try {
    payload = await request.json()
  } catch {
    payload = {}
  }

  const sources: Array<{ kind: 'signed_out' | 'legacy'; rowKey: string }> = []
  const signedOutKey = signedOutRowKey(request)
  if (signedOutKey) sources.push({ kind: 'signed_out', rowKey: signedOutKey })
  const legacyDeviceId = typeof payload.legacyDeviceId === 'string' ? payload.legacyDeviceId.trim().toLowerCase() : ''
  const proofs = Array.isArray(payload.legacyProofs)
    ? payload.legacyProofs.slice(0, 10).filter((proof): proof is string => typeof proof === 'string' && LEGACY_PROOF_PATTERN.test(proof))
    : []
  if (LEGACY_DEVICE_ID_PATTERN.test(legacyDeviceId) && proofs.length > 0) {
    sources.push({ kind: 'legacy', rowKey: legacyDeviceId })
  }

  if (sources.length === 0) return NextResponse.json({ claimed: null }, { headers: NO_STORE })

  const supabase = adminClient()
  if (!supabase) return NextResponse.json({ error: 'Supabase admin client unavailable' }, { status: 503 })

  for (const source of sources) {
    if (source.kind === 'legacy') {
      const { data: legacyRow, error: readError } = await supabase
        .from(TABLE_NAME)
        .select('snapshot')
        .eq('device_id', source.rowKey)
        .maybeSingle()
      if (readError) {
        if (isMissingTableError(readError)) return NextResponse.json({ claimed: null, disabled: true })
        return NextResponse.json({ error: 'Failed to claim backup' }, { status: 500 })
      }
      const proofInput = legacyProofInput((legacyRow?.snapshot as { user?: { id?: unknown; createdAt?: unknown } } | null)?.user)
      if (!proofInput || !proofs.includes(createHash('sha256').update(proofInput).digest('hex'))) continue
    }

    const { data, error } = await supabase
      .from(TABLE_NAME)
      .update({ device_id: accountRowKey(auth.user.id) })
      .eq('device_id', source.rowKey)
      .select('updated_at')

    if (error) {
      if (error.code === UNIQUE_VIOLATION) break
      if (isMissingTableError(error)) return NextResponse.json({ claimed: null, disabled: true })
      return NextResponse.json({ error: 'Failed to claim backup' }, { status: 500 })
    }

    const claimedRow = (data as Array<{ updated_at: string }> | null)?.[0]
    if (claimedRow) {
      return NextResponse.json({ claimed: source.kind, updatedAt: claimedRow.updated_at }, { headers: NO_STORE })
    }
  }

  return NextResponse.json({ claimed: null }, { headers: NO_STORE })
}
