'use client'

import { createContext, useContext, useEffect, useRef, useState, ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { User } from '@supabase/supabase-js'
import { logger } from '@/lib/logger'
import { identifyUser, resetIdentity } from '@/lib/analytics-identity'

type AuthContextType = {
  user: User | null
  profileId: string | null
  loading: boolean
  sessionUnavailable: boolean
  signOut: () => Promise<boolean>
  refreshSession: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [profileId, setProfileId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [sessionUnavailable, setSessionUnavailable] = useState(false)
  const identifiedUserIdRef = useRef<string | null>(null)

  // Identify in PostHog whenever the signed-in user changes: initial session
  // restore, the server-cookie fallback, SIGNED_IN, and refreshSession all land
  // here. Without it a returning user has no person profile and retention is
  // not computable. Reset only when a signed-in user signs out.
  useEffect(() => {
    const userId = user?.id ?? null
    if (userId === identifiedUserIdRef.current) return

    if (userId) {
      identifyUser(userId)
    } else {
      resetIdentity()
    }
    identifiedUserIdRef.current = userId
  }, [user?.id])

  useEffect(() => {
    const supabase = createClient()

    let generation = 0
    // A failed session lookup is not an authoritative sign-out.
    // Ignore a slow initial lookup after a newer auth event.

    const initializeAuth = async () => {
      const attempt = ++generation
      try {
        const { data: { session }, error } = await supabase.auth.getSession()

        if (attempt !== generation) return
        if (error) {
          setSessionUnavailable(true)
          logger.error('[Auth] Error getting session:', error)
          setUser(null)
          setProfileId(null)
          setLoading(false)
          return
        }

        if (session?.user) {
          setSessionUnavailable(false)
          setUser(session.user)
        } else {
          // Fallback: check server session cookie (httpOnly) via API
          try {
            const response = await fetch('/api/auth/session', { credentials: 'include' })
            if (attempt !== generation) return
            if (response.ok) {
              const data = await response.json()
              if (attempt !== generation) return
              if (data?.user !== null && !data?.user?.id) throw new Error('Invalid auth response')
              setSessionUnavailable(false)
              if (data?.user) {
                setUser(data.user as User)
                setProfileId(data.profileId ?? null)
              } else {
                setUser(null)
                setProfileId(null)
              }
            } else {
              setSessionUnavailable(true)
              setUser(null)
              setProfileId(null)
            }
          } catch (fallbackError) {
            if (attempt !== generation) return
            setSessionUnavailable(true)
            logger.warn('[Auth] Fallback session check failed:', fallbackError)
            setUser(null)
            setProfileId(null)
          }

          setLoading(false)
          return
        }

        // Fetch profile_id if user is authenticated
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('id')
          .eq('auth_user_id', session.user.id)
          .single()

        if (attempt !== generation) return
        if (profileError) {
          logger.error('[Auth] Error fetching profile:', profileError)
        } else {
          setProfileId(profile?.id ?? null)
          logger.info('[Auth] User authenticated, profile_id:', profile?.id)
        }

        setLoading(false)
      } catch (error) {
        if (attempt !== generation) return
        setSessionUnavailable(true)
        logger.error('[Auth] Error initializing auth:', error)
        setLoading(false)
      }
    }

    initializeAuth()

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        logger.info('[Auth] Auth state changed:', event)

        if (!session?.user && event !== 'SIGNED_OUT') return
        const attempt = ++generation
        setSessionUnavailable(false)
        setLoading(false)
        setProfileId(null)
        setUser(session?.user ?? null)

        if (session?.user) {
          // Fetch profile_id for authenticated user
          const { data: profile, error: profileError } = await supabase
            .from('profiles')
            .select('id')
            .eq('auth_user_id', session.user.id)
            .single()

          if (attempt !== generation) return
          if (profileError) {
            logger.error('[Auth] Error fetching profile after auth change:', profileError)
            setProfileId(null)
          } else {
            setProfileId(profile?.id ?? null)
          }
        } else {
          setProfileId(null)
        }
      }
    )

    return () => {
      generation++
      subscription.unsubscribe()
    }
  }, [])

  const signOut = async () => {
    if (!window.confirm(
      'Sign out? This clears CoachRunner data from this browser. Data outside your account backup, including wellness check-ins, inactive plans and chat history, may be lost.'
    )) return false

    const supabase = createClient()

    try {
      const { error } = await supabase.auth.signOut()

      if (error) {
        logger.error('[Auth] Error signing out:', error)
        throw error
      }

      try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' })
      } catch (logoutError) {
        logger.warn('[Auth] Logout cookie clear failed:', logoutError)
      }

      try {
        localStorage.removeItem('runsmart_auth_user_id')
        localStorage.removeItem('runsmart_auth_email')
        localStorage.removeItem('runsmart_auth_at')
      } catch {
        // ignore
      }

      setUser(null)
      setProfileId(null)
      logger.info('[Auth] User signed out successfully')
      return true
    } catch (error) {
      logger.error('[Auth] Sign out failed:', error)
      throw error
    }
  }

  const refreshSession = async () => {
    const supabase = createClient()

    try {
      const { data, error } = await supabase.auth.refreshSession()

      if (error) {
        logger.error('[Auth] Error refreshing session:', error)
        throw error
      }

      setSessionUnavailable(false)
      setUser(data.session?.user ?? null)

      if (data.session?.user) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('id')
          .eq('auth_user_id', data.session.user.id)
          .single()

        setProfileId(profile?.id ?? null)
      } else {
        setProfileId(null)
      }

      logger.info('[Auth] Session refreshed successfully')
    } catch (error) {
      logger.error('[Auth] Refresh session failed:', error)
      throw error
    }
  }

  const value = {
    user,
    profileId,
    loading,
    sessionUnavailable,
    signOut,
    refreshSession,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
