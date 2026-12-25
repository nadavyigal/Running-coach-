import { NextResponse, type NextRequest } from 'next/server'

export async function POST(request: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? ''
  const projectRef = supabaseUrl?.match(/https:\/\/([^.]+)/)?.[1] ?? null
  const cookieName = projectRef ? `sb-${projectRef}-auth-token` : null

  const response = NextResponse.json({ success: true })

  if (cookieName) {
    // A refreshed session is split into "<name>.0", "<name>.1". Clear those too,
    // or the user stays signed in.
    const names = request.cookies
      .getAll()
      .map((cookie) => cookie.name)
      .filter((name) => name.startsWith(`${cookieName}.`) && /^\d+$/.test(name.slice(cookieName.length + 1)))
    for (const name of [cookieName, ...names]) {
      response.cookies.set(name, '', {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 0,
      })
    }
  }

  return response
}
