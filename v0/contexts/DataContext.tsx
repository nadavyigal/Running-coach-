"use client"

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef, useSyncExternalStore } from "react"
import type { User, Plan, Goal, Run, Workout } from "@/lib/db"
import { dbUtils } from "@/lib/dbUtils"
import { syncUserRunData } from "@/lib/run-recording"
import {
  bindLocalDataToAccount,
  canUploadLocalData,
  captureLocalDataGuard,
  getLocalDataOwner,
  onAccountChangedInAnotherTab,
  resumeLastLocalData,
  suspendLocalData,
  syncUserMemory,
} from "@/lib/userMemory"
import { registerOldDatabase } from "@/lib/localDatabases"
import { isRunInProgress, onRunInProgressChange } from "@/lib/runInProgress"
import { SIGNED_OUT_OWNER } from "@/lib/userMemoryOwner"
import { useAuth } from "@/lib/auth-context"
import { useGarminRealtime } from "@/lib/hooks/useGarminRealtime"

// ============================================================================
// TYPES
// ============================================================================

export type WeeklyStats = {
  runsCompleted: number
  totalDistanceKm: number
  totalDurationSeconds: number
  plannedWorkouts: number
  completedWorkouts: number
  consistencyRate: number
}

export type AllTimeStats = {
  totalRuns: number
  totalDistanceKm: number
  totalDurationSeconds: number
}

export type DataContextValue = {
  // Core entities
  user: User | null
  userId: number | null
  plan: Plan | null
  primaryGoal: Goal | null
  activeGoals: Goal[]

  // Weekly data (for TodayScreen, ChatScreen)
  weeklyRuns: Run[]
  weeklyStats: WeeklyStats
  weeklyWorkouts: Workout[]

  // All-time data (for ProfileScreen)
  recentRuns: Run[]
  allTimeStats: AllTimeStats

  // Loading/error states
  isLoading: boolean
  isInitialized: boolean
  error: string | null

  // Actions
  refresh: () => Promise<void>
  refreshGoals: () => Promise<void>
  refreshRuns: () => Promise<void>
  refreshPlan: () => Promise<void>
  triggerGarminSyncRefresh: () => Promise<void>
  syncData: () => Promise<{ linkedRuns: number; updatedGoals: number; updatedWorkouts: number }>
}

const DataContext = createContext<DataContextValue | null>(null)

const BIND_RETRY_MS = 30_000
// How long the session check may take before the data used last is shown.
const SESSION_WAIT_MS = 4_000

// Another tab changed the account: start again under the new one. At most once per
// 10 seconds, so two tabs that disagree about the session do not reload each other all the time.
const RELOADED_AT_KEY = 'runsmart_account_reload_at'
function reloadForNewAccount() {
  suspendLocalData(null)
  const last = Number(window.sessionStorage.getItem(RELOADED_AT_KEY) ?? 0)
  setTimeout(() => {
    window.sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now()))
    window.location.reload()
  }, Math.max(0, last + 10_000 - Date.now()))
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

function getWeekBoundaries(): { start: Date; end: Date } {
  const today = new Date()
  const start = new Date(today)
  start.setDate(today.getDate() - today.getDay()) // Sunday
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setDate(start.getDate() + 6) // Saturday
  end.setHours(23, 59, 59, 999)
  return { start, end }
}

function calculateWeeklyStats(runs: Run[], workouts: Workout[]): WeeklyStats {
  const runsCompleted = runs.length
  const totalDistanceKm = runs.reduce((sum, r) => sum + (r.distance || 0), 0)
  const totalDurationSeconds = runs.reduce((sum, r) => sum + (r.duration || 0), 0)

  const plannedWorkouts = workouts.filter(w => w.type !== "rest").length
  const completedWorkouts = workouts.filter(w => w.completed && w.type !== "rest").length
  const consistencyRate = plannedWorkouts > 0
    ? Math.round((completedWorkouts / plannedWorkouts) * 100)
    : 0

  return {
    runsCompleted,
    totalDistanceKm,
    totalDurationSeconds,
    plannedWorkouts,
    completedWorkouts,
    consistencyRate,
  }
}

function calculateAllTimeStats(runs: Run[]): AllTimeStats {
  return {
    totalRuns: runs.length,
    totalDistanceKm: runs.reduce((sum, r) => sum + (r.distance || 0), 0),
    totalDurationSeconds: runs.reduce((sum, r) => sum + (r.duration || 0), 0),
  }
}

// ============================================================================
// PROVIDER COMPONENT
// ============================================================================

export function DataProvider({ children }: { children: React.ReactNode }) {
  const { user, loading, sessionUnavailable } = useAuth()
  const sessionOwner = loading || sessionUnavailable ? null : user?.id ?? SIGNED_OUT_OWNER
  const runInProgress = useSyncExternalStore(onRunInProgressChange, isRunInProgress, () => false)

  // Note what this browser said about old data before anyone can sign in on this page.
  useEffect(() => {
    registerOldDatabase().catch((err) => console.warn("[DataContext] Could not look up old local data:", err))
  }, [])

  // While the session cannot be checked, the data used last is shown. `undefined`: not
  // tried yet, null: nothing could be opened safely.
  const [resumedOwner, setResumedOwner] = useState<string | null | undefined>(undefined)
  const checked = sessionOwner !== null
  useEffect(() => {
    if (checked) return
    let cancelled = false
    const resume = () =>
      resumeLastLocalData()
        .catch((err) => {
          console.error("[DataContext] Failed to open local data:", err)
          return false
        })
        .then((opened) => { if (!cancelled) setResumedOwner(opened ? getLocalDataOwner() : null) })
    // A session check can retry for half a minute on a bad connection.
    const wait = sessionUnavailable || !navigator.onLine ? 0 : SESSION_WAIT_MS
    const timer = setTimeout(resume, wait)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [checked, sessionUnavailable])

  // Whose data the screens show. A run being recorded keeps its account until it is
  // saved. `start` changes only when the data under the screens is replaced: a keyed
  // provider then drops the previous state at once, and old refresh promises can only
  // update their unmounted instance. Confirming the same account changes nothing.
  const [shown, setShown] = useState<{ owner: string | null; start: number }>({ owner: null, start: 0 })
  const nextOwner = sessionOwner ?? shown.owner ?? resumedOwner ?? null
  if (nextOwner !== shown.owner && !(runInProgress && shown.owner)) {
    setShown({ owner: nextOwner, start: shown.owner ? shown.start + 1 : shown.start })
  }
  const restart = useCallback(() => setShown((now) => ({ ...now, start: now.start + 1 })), [])

  return (
    <AccountDataProvider
      key={shown.start}
      owner={shown.owner}
      verified={shown.owner !== null && shown.owner === sessionOwner}
      unavailable={!!sessionUnavailable && resumedOwner === null}
      onDataReplaced={restart}
    >
      {children}
    </AccountDataProvider>
  )
}

function AccountDataProvider({ children, owner, verified, unavailable, onDataReplaced }: {
  children: React.ReactNode
  /** Whose data this shows, or null while that is not known. */
  owner: string | null
  /** The session check confirmed `owner`. Until then the data is open but nothing uploads. */
  verified: boolean
  /** The session cannot be checked, and no local data could be opened safely. */
  unavailable: boolean
  onDataReplaced: () => void
}) {
  // Before any child renders: close local data that is not this account's, so no
  // startup code can read it or create a user until its own data is open.
  useState(() => suspendLocalData(owner))

  // Core state
  const [user, setUser] = useState<User | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [primaryGoal, setPrimaryGoal] = useState<Goal | null>(null)
  const [activeGoals, setActiveGoals] = useState<Goal[]>([])

  // Weekly data
  const [weeklyRuns, setWeeklyRuns] = useState<Run[]>([])
  const [weeklyWorkouts, setWeeklyWorkouts] = useState<Workout[]>([])

  // All-time data
  const [recentRuns, setRecentRuns] = useState<Run[]>([])
  const [allRuns, setAllRuns] = useState<Run[]>([])

  // Loading state
  const [isLoading, setIsLoading] = useState(true)
  const [isInitialized, setIsInitialized] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const memorySyncTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Set once `owner`'s local data is open. Nothing reads local data before.
  const [openOwner, setOpenOwner] = useState<string | null>(null)
  // Turns false when the data on the screen was closed or replaced.
  const shownData = useRef<(() => boolean) | null>(null)
  // Backups upload only for a confirmed account whose own backup is merged.
  const [canUpload, setCanUpload] = useState(false)
  // Bumped to bind again after a failed bind or an unread backup (offline).
  const [bindAttempt, setBindAttempt] = useState(0)

  const userId = user?.id ?? null
  useGarminRealtime(userId)

  // Calculate derived stats
  const weeklyStats = useMemo(
    () => calculateWeeklyStats(weeklyRuns, weeklyWorkouts),
    [weeklyRuns, weeklyWorkouts]
  )

  const allTimeStats = useMemo(
    () => calculateAllTimeStats(allRuns),
    [allRuns]
  )

  // Refresh goals
  const refreshGoals = useCallback(async () => {
    if (!userId || !openOwner) return
    const current = captureLocalDataGuard(openOwner)
    if (!current()) return

    try {
      const [primary, active] = await Promise.all([
        dbUtils.getPrimaryGoal(userId),
        dbUtils.getUserGoals(userId, "active"),
      ])
      if (!current()) return
      setPrimaryGoal(primary)
      setActiveGoals(active)
    } catch (err) {
      console.error("[DataContext] Failed to refresh goals:", err)
    }
  }, [userId, openOwner])

  // Refresh runs
  const refreshRuns = useCallback(async () => {
    if (!userId || !openOwner) return
    const current = captureLocalDataGuard(openOwner)
    if (!current()) return

    try {
      const { start, end } = getWeekBoundaries()

      const [weekly, recent, all] = await Promise.all([
        dbUtils.getRunsInTimeRange(userId, start, end),
        dbUtils.getUserRuns(userId, 30),
        dbUtils.getRunsByUser(userId),
      ])

      if (!current()) return
      setWeeklyRuns(weekly)
      setRecentRuns(recent)
      setAllRuns(all)
    } catch (err) {
      console.error("[DataContext] Failed to refresh runs:", err)
    }
  }, [userId, openOwner])

  // Refresh plan and workouts
  const refreshPlan = useCallback(async () => {
    if (!userId || !openOwner) return
    const current = captureLocalDataGuard(openOwner)
    if (!current()) return

    try {
      const activePlan = await dbUtils.getActivePlan(userId)
      if (!current()) return
      setPlan(activePlan)

      // Also refresh workouts for the new plan
      if (activePlan?.id) {
        const { start, end } = getWeekBoundaries()
        const workouts = await dbUtils.getWorkoutsForDateRange(userId, start, end, { planScope: "active" })
        if (current()) setWeeklyWorkouts(workouts)
      } else {
        setWeeklyWorkouts([])
      }
    } catch (err) {
      console.error("[DataContext] Failed to refresh plan:", err)
    }
  }, [userId, openOwner])

  // Full refresh
  const refresh = useCallback(async () => {
    if (!openOwner || openOwner !== owner) return
    const current = captureLocalDataGuard(openOwner)
    if (!current()) return
    setIsLoading(true)
    setError(null)

    try {
      const resolvedUser = userId ? await dbUtils.getUser(userId) : await dbUtils.getCurrentUser()
      if (!current()) return
      const resolvedUserId = resolvedUser?.id ?? null

      if (!resolvedUserId) {
        setUser(null)
        setPlan(null)
        setPrimaryGoal(null)
        setActiveGoals([])
        setWeeklyRuns([])
        setRecentRuns([])
        setAllRuns([])
        setWeeklyWorkouts([])
        return
      }

      const { start, end } = getWeekBoundaries()

      // Fetch all data in parallel
      const [
        refreshedUser,
        activePlan,
        primary,
        active,
        weekly,
        recent,
        all,
        workouts,
      ] = await Promise.all([
        dbUtils.getUser(resolvedUserId),
        dbUtils.getActivePlan(resolvedUserId),
        dbUtils.getPrimaryGoal(resolvedUserId),
        dbUtils.getUserGoals(resolvedUserId, "active"),
        dbUtils.getRunsInTimeRange(resolvedUserId, start, end),
        dbUtils.getUserRuns(resolvedUserId, 30),
        dbUtils.getRunsByUser(resolvedUserId),
        dbUtils.getWorkoutsForDateRange(resolvedUserId, start, end, { planScope: "active" }),
      ])

      if (!current()) return
      if (refreshedUser) {
        setUser(refreshedUser)
      } else if (resolvedUser) {
        setUser(resolvedUser)
      }
      setPlan(activePlan)
      setPrimaryGoal(primary)
      setActiveGoals(active)
      setWeeklyRuns(weekly)
      setRecentRuns(recent)
      setAllRuns(all)
      setWeeklyWorkouts(workouts)
    } catch (err) {
      console.error("[DataContext] Failed to refresh data:", err)
      setError("Failed to load data")
    } finally {
      setIsLoading(false)
    }
  }, [userId, owner, openOwner])

  // Sync data - recalculates goal progress from runs
  const syncData = useCallback(async () => {
    if (!userId || !openOwner) {
      return { linkedRuns: 0, updatedGoals: 0, updatedWorkouts: 0 }
    }

    try {
      const result = await syncUserRunData(userId, captureLocalDataGuard(openOwner))
      // Refresh all data after sync
      await refresh()
      return result
    } catch (err) {
      console.error("[DataContext] Failed to sync data:", err)
      return { linkedRuns: 0, updatedGoals: 0, updatedWorkouts: 0 }
    }
  }, [userId, refresh, openOwner])

  const triggerGarminSyncRefresh = useCallback(async () => {
    if (!userId) return
    await Promise.all([refreshRuns(), refreshPlan()])
  }, [refreshPlan, refreshRuns, userId])

  useEffect(() => onAccountChangedInAnotherTab(reloadForNewAccount), [])

  // Opens the account's own local data before it is read, and again for each later
  // step: the session is confirmed, or the backup can be read after all. Data that is
  // already on the screen stays there during such a step.
  useEffect(() => {
    if (!owner) return
    let cancelled = false
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    const retryBind = () => {
      if (!cancelled) setBindAttempt((attempt) => attempt + 1)
    }
    let stopRunListener = () => {}
    const retryLater = () => {
      retryTimer = setTimeout(retryBind, BIND_RETRY_MS)
      window.addEventListener("online", retryBind, { once: true })
      stopRunListener = onRunInProgressChange(retryBind)
    }
    const handleBindFailure = () => {
      shownData.current = null
      setOpenOwner(null)
      setIsLoading(false)
      setIsInitialized(true)
      setError('Could not load account data. Retrying.')
      retryLater()
    }
    const initialize = async () => {
      const onScreen = shownData.current
      setCanUpload(false)
      if (!onScreen) {
        setOpenOwner(null)
        setIsLoading(true)
        setError(null)
      }

      try {
        // Without a confirmed session the data is open already (resumeLastLocalData).
        const bound = verified ? await bindLocalDataToAccount(owner) : captureLocalDataGuard(owner)()
        if (cancelled) return
        if (!bound) {
          handleBindFailure()
          return
        }
        if (onScreen && !onScreen()) {
          // The backup was merged: rows can have new ids, so every screen starts again.
          onDataReplaced()
          return
        }
        if (!onScreen) {
          const current = captureLocalDataGuard(owner)
          if (!current()) return handleBindFailure()
          const currentUser = await dbUtils.getCurrentUser()
          if (cancelled) return
          if (!current()) return handleBindFailure()

          setUser(currentUser)
          if (!currentUser) {
            // The load effect skips a null user, so the previous account's data is dropped here.
            setPlan(null)
            setPrimaryGoal(null)
            setActiveGoals([])
            setWeeklyRuns([])
            setRecentRuns([])
            setAllRuns([])
            setWeeklyWorkouts([])
            setIsLoading(false)
            setIsInitialized(true)
          }
          shownData.current = current
          setOpenOwner(owner)
        }
        if (!verified) return
        setCanUpload(canUploadLocalData(owner))
        if (owner !== SIGNED_OUT_OWNER && !canUploadLocalData(owner)) retryLater()
      } catch (err) {
        if (cancelled) return
        console.error("[DataContext] Failed to initialize:", err)
        handleBindFailure()
      }
    }

    initialize()
    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
      window.removeEventListener("online", retryBind)
      stopRunListener()
    }
  }, [owner, verified, bindAttempt, onDataReplaced])

  // Load data when user is set, and sync on first load to fix stale goal progress
  useEffect(() => {
    if (!user?.id || !openOwner) return
    let cancelled = false
    const localDataUnchanged = captureLocalDataGuard(openOwner)

    // First, sync to recalculate goal progress from runs (fixes stale data)
    syncUserRunData(user.id, () => !cancelled && localDataUnchanged())
      .then((result) => {
        if (result.updatedGoals > 0) {
          console.log(`[DataContext] Synced ${result.updatedGoals} goals on startup`)
        }
      })
      .catch((err) => {
        console.warn("[DataContext] Sync on startup failed:", err)
      })
      .finally(() => {
        if (cancelled || !localDataUnchanged()) return
        refresh().then(() => {
          if (!cancelled && localDataUnchanged()) setIsInitialized(true)
        })
      })
    return () => {
      cancelled = true
    }
  }, [user?.id, openOwner, refresh])

  useEffect(() => {
    if (!user?.id || !openOwner || !canUpload) return

    if (memorySyncTimeout.current) {
      clearTimeout(memorySyncTimeout.current)
    }

    memorySyncTimeout.current = setTimeout(() => {
      syncUserMemory(user.id, openOwner).catch((syncError) => {
        console.warn("[DataContext] User memory sync failed:", syncError)
      })
    }, 2000)

    return () => {
      if (memorySyncTimeout.current) {
        clearTimeout(memorySyncTimeout.current)
        memorySyncTimeout.current = null
      }
    }
  }, [
    user?.id,
    openOwner,
    canUpload,
    user?.updatedAt ? new Date(user.updatedAt).getTime() : 0,
    plan?.id,
    plan?.updatedAt ? new Date(plan.updatedAt).getTime() : 0,
    weeklyWorkouts.length,
    weeklyRuns.length,
    activeGoals.length,
    allRuns.length,
  ])

  // Listen for run-saved events to refresh data
  useEffect(() => {
    const handleRunSaved = () => {
      refreshRuns()
      refreshGoals()
      refreshPlan()
    }

    const handleGarminRunSynced = () => {
      refreshRuns()
      refreshPlan()
    }

    window.addEventListener("run-saved", handleRunSaved)
    window.addEventListener("garmin-run-synced", handleGarminRunSynced)
    return () => {
      window.removeEventListener("run-saved", handleRunSaved)
      window.removeEventListener("garmin-run-synced", handleGarminRunSynced)
    }
  }, [refreshRuns, refreshGoals, refreshPlan])

  // Listen for goal updates - also sync to recalculate progress from runs
  useEffect(() => {
    const handleGoalUpdated = async () => {
      if (userId && openOwner) {
        // Sync to fix any stale goal data and recalculate progress
        await syncUserRunData(userId, captureLocalDataGuard(openOwner))
      }
      refreshGoals()
    }

    window.addEventListener("goal-updated", handleGoalUpdated)
    return () => window.removeEventListener("goal-updated", handleGoalUpdated)
  }, [refreshGoals, userId, openOwner])

  const value: DataContextValue = {
    user,
    userId,
    plan,
    primaryGoal,
    activeGoals,
    weeklyRuns,
    weeklyStats,
    weeklyWorkouts,
    recentRuns,
    allTimeStats,
    isLoading: unavailable ? false : isLoading,
    isInitialized: unavailable || isInitialized,
    error: unavailable ? "Could not verify the account. Please reconnect and reload." : error,
    refresh,
    refreshGoals,
    refreshRuns,
    refreshPlan,
    triggerGarminSyncRefresh,
    syncData,
  }

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}

// ============================================================================
// HOOK
// ============================================================================

export function useData(): DataContextValue {
  const context = useContext(DataContext)
  if (!context) {
    if (process.env.NODE_ENV === "test") {
      return {
        user: null,
        userId: 1,
        plan: null,
        primaryGoal: null,
        activeGoals: [],
        weeklyRuns: [],
        weeklyStats: {
          runsCompleted: 0,
          totalDistanceKm: 0,
          totalDurationSeconds: 0,
          plannedWorkouts: 0,
          completedWorkouts: 0,
          consistencyRate: 0,
        },
        weeklyWorkouts: [],
        recentRuns: [],
        allTimeStats: {
          totalRuns: 0,
          totalDistanceKm: 0,
          totalDurationSeconds: 0,
        },
        isLoading: false,
        isInitialized: true,
        error: null,
        refresh: async () => {},
        refreshGoals: async () => {},
        refreshRuns: async () => {},
        refreshPlan: async () => {},
        triggerGarminSyncRefresh: async () => {},
        syncData: async () => ({ linkedRuns: 0, updatedGoals: 0, updatedWorkouts: 0 }),
      }
    }
    throw new Error("useData must be used within a DataProvider")
  }
  return context
}

// ============================================================================
// UTILITY HOOK FOR GOAL PROGRESS
// ============================================================================

export function useGoalProgress(goal?: Goal | null): number {
  return useMemo(() => {
    if (!goal) return 0

    const baseline = typeof goal.baselineValue === "number" ? goal.baselineValue : 0
    const target = typeof goal.targetValue === "number" ? goal.targetValue : 0
    const current = typeof goal.currentValue === "number" ? goal.currentValue : baseline

    // Use stored progressPercentage if available and valid
    if (typeof goal.progressPercentage === "number" && goal.progressPercentage >= 0) {
      return Math.min(100, Math.max(0, goal.progressPercentage))
    }

    // Calculate from values
    const denominator = target - baseline
    if (denominator === 0) return current === target ? 100 : 0

    // For time improvement goals, lower is better
    if (goal.goalType === "time_improvement") {
      const raw = ((baseline - current) / (baseline - target)) * 100
      return Math.min(100, Math.max(0, raw))
    }

    // For other goals, higher is better
    const raw = ((current - baseline) / denominator) * 100
    return Math.min(100, Math.max(0, raw))
  }, [goal])
}

export function useDaysRemaining(goal?: Goal | null): number | null {
  return useMemo(() => {
    if (!goal?.timeBound?.deadline) return null
    const deadline = new Date(goal.timeBound.deadline)
    const deadlineTime = deadline.getTime()
    if (Number.isNaN(deadlineTime)) return null
    const diff = Math.ceil((deadlineTime - Date.now()) / (1000 * 60 * 60 * 24))
    return diff < 0 ? 0 : diff
  }, [goal])
}
