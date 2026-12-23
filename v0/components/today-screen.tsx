"use client";

import { useState, useEffect, useCallback, useMemo } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import {
  Plus,
  Play,
  Loader2,
  BarChart3,
  RefreshCw,
  LogIn,
  LogOut,
  UserPlus,
} from "lucide-react"
import { AddRunModal } from "@/components/add-run-modal"
import { AddActivityModal } from "@/components/add-activity-modal"
import { RouteSelectorModal } from "@/components/route-selector-modal"
import { RescheduleModal } from "@/components/reschedule-modal"
import { DateWorkoutModal } from "@/components/date-workout-modal"
import ModalErrorBoundary from "@/components/modal-error-boundary"
import { type Workout, type Route, type Goal, type RecoveryScore, type WearableDevice, resetDatabaseInstance, db } from "@/lib/db"
import { clearAccountItems } from "@/lib/userMemory"
import { dbUtils, getUserPaceZones } from "@/lib/dbUtils"
import { useData, useGoalProgress } from "@/contexts/DataContext"
import { generateStructuredWorkout, type StructuredWorkout } from "@/lib/workout-steps"
import { getDefaultPaceZones } from "@/lib/pace-zones"
import { GoalProgressEngine, type GoalProgress } from "@/lib/goalProgressEngine"
import { useToast } from "@/hooks/use-toast"
import { markRecapNotificationShown, shouldShowWeeklyRecapNotification } from "@/lib/weekly-recap-scheduler"
import { trackAnalyticsEvent } from "@/lib/analytics"
import { CommunityStatsWidget } from "@/components/community-stats-widget"
import { GoalRecommendations } from "@/components/goal-recommendations"
import { HabitAnalyticsWidget } from "@/components/habit-analytics-widget"
import { WeeklyRecapNotificationBanner } from "@/components/weekly-recap-notification-banner"
import { WeeklyRecapWidget } from "@/components/weekly-recap-widget"
import { AuthModal } from "@/components/auth/auth-modal"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { ENABLE_WEEKLY_RECAP } from "@/lib/featureFlags"
import { useAuth } from "@/lib/auth-context"
import { SyncStatusIndicator } from "@/components/sync-status-indicator"
import { useBetaSignupCount } from "@/lib/hooks/useBetaSignupCount"
import { RunSmartBrandMark } from "@/components/run-smart-brand-mark"
import { ChallengeProgressRing } from "@/components/challenge-progress-ring"
import { DailyChallengePrompt } from "@/components/daily-challenge-prompt"
import { getActiveChallenge } from "@/lib/challengeEngine"
import type { ChallengeProgress, ChallengeTemplate } from "@/lib/db"
import type { DailyChallengeData } from "@/lib/challengeEngine"
import { RecoveryEngine } from "@/lib/recoveryEngine"
import { calculateCoachConfidence, type CoachConfidenceResult } from "@/lib/coach-confidence"
import { InsightsPanelsDashboard } from "@/components/insights/panels/InsightsPanelsDashboard"
import { PlanAdjustmentNotice } from "@/components/plan/PlanAdjustmentNotice"
import { WeeklyGoalCard } from "@/components/goals/WeeklyGoalCard"
import { DailyFocusCard } from "@/components/today/DailyFocusCard"
import { KeyMetricsGrid, type KeyMetric } from "@/components/today/KeyMetricsGrid"
import { ProgressSummaryChart } from "@/components/today/ProgressSummaryChart"
import { CoachInsightsPanel, type CoachInsight } from "@/components/today/CoachInsightsPanel"
import { TodayWorkoutCard } from "@/components/today/TodayWorkoutCard"
import { AdvancedAnalyticsAccordion } from "@/components/today/AdvancedAnalyticsAccordion"
import { DataQualityBanner } from "@/components/today/DataQualityBanner"
import { MorningCheckInModal, type MorningCheckInData } from "@/components/morning-checkin-modal"
import { syncGarminEnabledData } from "@/lib/garminSync"
import { formatRelativeTime } from "@/lib/garminDashboardData"

function isActionableWorkout(workout: Workout | null): workout is Workout {
  return Boolean(workout && workout.type !== "rest" && !workout.completed)
}

interface GarminStatusResponse {
  success?: boolean
  connected?: boolean
  connectionStatus?: string
  syncState?: string
  needsReauth?: boolean
  error?: string | null
  detail?: unknown
}

function getGarminStatusMessage(status: GarminStatusResponse): string | null {
  if (typeof status.error === 'string' && status.error.trim()) return status.error
  const detail = status.detail
  if (detail && typeof detail === 'object' && 'message' in detail) {
    const message = (detail as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message
  }
  return null
}

export function TodayScreen() {
  // Get shared data from context
  const {
    user: localUser,
    userId,
    plan,
    primaryGoal,
    weeklyRuns,
    weeklyWorkouts,
    weeklyStats,
    recentRuns,
    refresh: refreshContext,
  } = useData()
  const { user: authUser, profileId, loading: authLoading, signOut } = useAuth()
  const betaSignups = useBetaSignupCount()

  // Use centralized goal progress calculation
  const goalProgress = useGoalProgress(primaryGoal)
  const [dailyTip, setDailyTip] = useState(
    "Focus on your breathing rhythm today. Try the 3:2 pattern - inhale for 3 steps, exhale for 2 steps. This will help you maintain a steady pace!",
  )

  const [recoverySnapshot, setRecoverySnapshot] = useState<RecoveryScore | null>(null)
  const [recoveryTrend, setRecoveryTrend] = useState<{ delta: number; direction: 'up' | 'down' | 'flat' } | null>(null)
  const [coachConfidence, setCoachConfidence] = useState<CoachConfidenceResult | null>(null)
  const [isLoadingRecovery, setIsLoadingRecovery] = useState(false)
  const [trainingLoad, setTrainingLoad] = useState<number | null>(null)

  const [showWorkoutBreakdown, setShowWorkoutBreakdown] = useState(false)
  const [todaysWorkout, setTodaysWorkout] = useState<Workout | null>(null)
  const [nextWorkout, setNextWorkout] = useState<Workout | null>(null)
  const [isLoadingWorkout, setIsLoadingWorkout] = useState(true)
  const [structuredWorkout, setStructuredWorkout] = useState<StructuredWorkout | null>(null)
  const [engineGoalProgress, setEngineGoalProgress] = useState<GoalProgress | null>(null)
  const [visibleWorkouts, setVisibleWorkouts] = useState<Workout[]>([])
  const [showResetConfirm, setShowResetConfirm] = useState(false)
  const [showAddRunModal, setShowAddRunModal] = useState(false)
  const [showAddActivityModal, setShowAddActivityModal] = useState(false)
  const [showRouteSelectorModal, setShowRouteSelectorModal] = useState(false)
  const [selectedRoute, setSelectedRoute] = useState<Route | null>(null)
  const [showRescheduleModal, setShowRescheduleModal] = useState(false)
  const [showDateWorkoutModal, setShowDateWorkoutModal] = useState(false)
  const [selectedDateWorkout, setSelectedDateWorkout] = useState<any>(null)
  const [showMorningCheckInModal, setShowMorningCheckInModal] = useState(false)
  const [isSavingMorningCheckIn, setIsSavingMorningCheckIn] = useState(false)
  const [activeChallenge, setActiveChallenge] = useState<{ progress: ChallengeProgress; template: ChallengeTemplate; dailyData: DailyChallengeData } | null>(null)
  const [workoutToDelete, setWorkoutToDelete] = useState<number | null>(null)
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<Date>(new Date())
  const { toast } = useToast()
  const [showWeeklyRecapNotification, setShowWeeklyRecapNotification] = useState(false)
  const [recapOpenSignal, setRecapOpenSignal] = useState(0)
  const [showAuthModal, setShowAuthModal] = useState(false)
  const [authModalTab, setAuthModalTab] = useState<'signup' | 'login'>('signup')
  const [isGarminFitSyncing, setIsGarminFitSyncing] = useState(false)
  const [garminSyncError, setGarminSyncError] = useState<string | null>(null)
  const [isGarminConnected, setIsGarminConnected] = useState(false)
  const [garminConnectionChecked, setGarminConnectionChecked] = useState(false)
  const [authStorageKey, setAuthStorageKey] = useState<string | null>(null)
  const [storedAuthEmail, setStoredAuthEmail] = useState<string | null>(null)
  const [storedAuthUserId, setStoredAuthUserId] = useState<string | null>(null)
  const [localAuthEmail, setLocalAuthEmail] = useState<string | null>(null)
  const [localAuthUserId, setLocalAuthUserId] = useState<string | null>(null)
  const [authSnapshotChecked, setAuthSnapshotChecked] = useState(false)
  const [recoveryReloadKey, setRecoveryReloadKey] = useState(0)

  const accountName = localUser?.name?.trim()
  const accountShortName = accountName ? accountName.split(' ')[0] : null
  const accountHeadline = accountShortName
    ? `${accountShortName}, be among the first!`
    : "Be Among the First!"
  const registeredHeadline = accountShortName
    ? `Welcome back, ${accountShortName}`
    : "CoachRunner account active"
  const registeredEmail = authUser?.email ?? storedAuthEmail ?? localAuthEmail
  const isRegistered = Boolean(
    authUser ||
      profileId ||
      storedAuthUserId ||
      storedAuthEmail ||
      localAuthUserId ||
      localAuthEmail
  )

  useEffect(() => {
    if (typeof window === 'undefined') return

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const projectRef = supabaseUrl?.match(/https:\/\/([^.]+)/)?.[1] ?? null
    const storageKey = projectRef ? `sb-${projectRef}-auth-token` : null

    setAuthStorageKey(storageKey)

    const loadLocalHint = () => {
      try {
        setLocalAuthEmail(localStorage.getItem('runsmart_auth_email'))
        setLocalAuthUserId(localStorage.getItem('runsmart_auth_user_id'))
      } catch {
        setLocalAuthEmail(null)
        setLocalAuthUserId(null)
      }
    }

    if (!storageKey) {
      setStoredAuthEmail(null)
      setStoredAuthUserId(null)
      loadLocalHint()
      setAuthSnapshotChecked(true)
      return
    }

    try {
      const raw = localStorage.getItem(storageKey)
      if (!raw) {
        setStoredAuthEmail(null)
        setStoredAuthUserId(null)
        loadLocalHint()
        setAuthSnapshotChecked(true)
        return
      }

      const parsed = JSON.parse(raw)
      setStoredAuthEmail(parsed?.user?.email ?? null)
      setStoredAuthUserId(parsed?.user?.id ?? null)
      loadLocalHint()
      setAuthSnapshotChecked(true)
    } catch {
      setStoredAuthEmail(null)
      setStoredAuthUserId(null)
      loadLocalHint()
      setAuthSnapshotChecked(true)
    }
  }, [authUser, authLoading])

  // Check Garmin connection status from both local Dexie and canonical server state.
  useEffect(() => {
    if (!userId) {
      setIsGarminConnected(false)
      setGarminConnectionChecked(true)
      return
    }
    let mounted = true
    setGarminConnectionChecked(false)

    const run = async () => {
      let localDevice: WearableDevice | undefined
      let serverStatus: GarminStatusResponse | null = null

      try {
        localDevice = await db.wearableDevices
          .where('[userId+type]' as any)
          .equals([userId, 'garmin'])
          .first()
      } catch {
        localDevice = undefined
      }

      try {
        const response = await fetch(`/api/devices/garmin/status?userId=${encodeURIComponent(String(userId))}`, {
          headers: { 'x-user-id': String(userId) },
        })
        serverStatus = (await response.json()) as GarminStatusResponse
      } catch {
        serverStatus = null
      }

      if (!mounted) return

      const localConnected = Boolean(localDevice && localDevice.connectionStatus !== 'disconnected')
      const serverConnected = Boolean(serverStatus?.connected && !serverStatus?.needsReauth)
      setIsGarminConnected(localConnected || serverConnected)
      setGarminConnectionChecked(true)

      if (serverStatus?.needsReauth) {
        setGarminSyncError(getGarminStatusMessage(serverStatus) ?? 'Garmin needs to be reconnected.')
        if (localDevice?.id) {
          await db.wearableDevices.update(localDevice.id, {
            connectionStatus: 'error',
            updatedAt: new Date(),
          })
        }
      } else if (serverConnected) {
        setGarminSyncError(null)
      }
    }

    void run()
    return () => { mounted = false }
  }, [userId])

  const tips = [
    "Focus on your breathing rhythm today. Try the 3:2 pattern - inhale for 3 steps, exhale for 2 steps.",
    "Remember to warm up with 5 minutes of walking before starting your run. This helps prevent injury.",
    "Stay hydrated! Drink water throughout the day, not just during your run.",
    "Listen to your body. If something feels wrong, it's okay to take a rest day. Recovery is part of training too.",
    "Consistency beats intensity. Show up regularly, even if it's just a short run.",
    "Track your progress! Celebrate small wins - every kilometer counts towards your goal.",
  ]

  const getLocalDateKey = (date = new Date()) => {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
  }

  const parseLocalCheckInDate = (dateValue: string | undefined) => {
    if (!dateValue) return new Date()
    const parts = dateValue.split('-').map((part) => Number.parseInt(part, 10))
    if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) {
      return new Date()
    }
    const [year, month, day] = parts
    return new Date(year ?? 0, (month ?? 1) - 1, day ?? 1, 12, 0, 0, 0)
  }

  const getLocalDayBounds = (date: Date) => {
    const start = new Date(date)
    start.setHours(0, 0, 0, 0)
    const end = new Date(date)
    end.setHours(23, 59, 59, 999)
    return { start, end }
  }

  const getDaysRemaining = (goal?: Goal | null) => {
    if (!goal?.timeBound?.deadline) return null
    const deadline = new Date(goal.timeBound.deadline)
    const diff = Math.ceil((deadline.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
    return diff < 0 ? 0 : diff
  }

  const refreshTip = () => {
    const currentIndex = tips.indexOf(dailyTip)
    const nextIndex = (currentIndex + 1) % tips.length
    setDailyTip(tips.at(nextIndex) ?? tips[0] ?? dailyTip)
  }

  const handleGarminFitSync = async () => {
    if (!userId) return
    setIsGarminFitSyncing(true)
    setGarminSyncError(null)
    try {
      const result = await syncGarminEnabledData(userId)

      if (result.needsReauth || result.errors.length > 0) {
        const errorMessage = result.errors[0] ?? 'Unknown error'
        setGarminSyncError(errorMessage)
        toast({
          title: result.needsReauth ? 'Reconnect Garmin' : 'Sync failed',
          description: errorMessage,
          variant: 'destructive',
        })
        return
      }

      const activitiesCount = result.activitiesImported
      const sleepCount = result.sleepImported
      const additionalCount = result.additionalSummaryImported
      const syncedCount = activitiesCount + sleepCount + additionalCount
      const fallbackNotices = result.notices.filter((notice) =>
        /webhook feeds were empty|directly from Garmin/i.test(notice)
      )

      toast({
        title: syncedCount > 0 ? 'Garmin sync complete' : 'No new Garmin data',
        description: syncedCount > 0
          ? `Imported ${activitiesCount} activities, ${sleepCount} sleep records, and ${additionalCount} wellness summaries.`
          : 'No new records were available from Garmin.',
      })

      if (fallbackNotices.length > 0) {
        toast({
          title: 'Fallback data used',
          description: fallbackNotices[0] ?? 'CoachRunner used direct Garmin pull for missing webhook datasets.',
        })
      }

      if (result.notices.length > 0) {
        toast({
          title: 'Sync notices',
          description: result.notices[0] ?? '',
          duration: 9000,
        })
      }

      setGarminSyncError(null)
      await refreshContext()
      setRecoveryReloadKey((value) => value + 1)
    } catch {
      setGarminSyncError('Could not reach server. Please try again.')
      toast({ title: 'Sync failed', description: 'Could not reach server. Please try again.', variant: 'destructive' })
    } finally {
      setIsGarminFitSyncing(false)
    }
  }

  const openRecoveryDataAction = () => {
    if (isGarminConnected) {
      void handleGarminFitSync()
      return
    }
    setShowMorningCheckInModal(true)
  }

  const _getRecoveryLabel = (score: number) => {
    if (score >= 80) return 'Excellent'
    if (score >= 65) return 'Good'
    if (score >= 50) return 'Fair'
    return 'Low'
  }

  const getRecoveryRecommendation = (score: number) => {
    if (score >= 80) return 'Ready for quality training'
    if (score >= 65) return 'Moderate training is OK'
    if (score >= 50) return 'Take it easy today'
    return 'Prioritize recovery'
  }

  const normalizeSleepEfficiency = (quality: number) =>
    Math.max(60, Math.min(95, Math.round(60 + quality * 3.5)))

  const handleMorningCheckInSubmit = async (data: MorningCheckInData) => {
    const resolvedUserId = userId ?? (await dbUtils.getCurrentUser())?.id ?? null
    if (!resolvedUserId) {
      toast({
        title: "Morning check-in failed",
        description: "No active user found. Please refresh and try again.",
        variant: "destructive",
      })
      return
    }

    setIsSavingMorningCheckIn(true)
    try {
      const normalizedDate = parseLocalCheckInDate(data.date)
      await dbUtils.saveSubjectiveWellness({
        userId: resolvedUserId,
        date: normalizedDate,
        assessmentDate: normalizedDate,
        energyLevel: data.energyLevel,
        moodScore: data.moodScore,
        sorenessLevel: data.sorenessLevel,
        stressLevel: data.stressLevel,
        motivationLevel: data.motivationLevel,
      })

      if (typeof data.sleepHours === "number" && data.sleepHours > 0) {
        await dbUtils.saveSleepData({
          userId: resolvedUserId,
          deviceId: "self_report",
          sleepDate: normalizedDate,
          totalSleepTime: Math.round(data.sleepHours * 60),
          sleepEfficiency: normalizeSleepEfficiency(data.sleepQuality),
          sleepScore: Math.round((data.sleepQuality / 10) * 100),
        })
      }

      await RecoveryEngine.calculateRecoveryScore(resolvedUserId, normalizedDate)
      setRecoveryReloadKey((value) => value + 1)
      setShowMorningCheckInModal(false)

      void trackAnalyticsEvent("morning_checkin_completed", {
        source: "today_screen",
        user_id: resolvedUserId,
        sleep_hours: data.sleepHours,
        sleep_quality: data.sleepQuality,
        energy_level: data.energyLevel,
        mood_score: data.moodScore,
        soreness_level: data.sorenessLevel,
        stress_level: data.stressLevel,
        motivation_level: data.motivationLevel,
      })

      toast({
        title: "Morning check-in saved",
        description: "Today's readiness guidance is now more accurate.",
      })

      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(`morning-checkin:auto-prompt:${resolvedUserId}:${getLocalDateKey(normalizedDate)}`, 'shown')
        } catch {
          // Ignore localStorage failures; core check-in persistence already succeeded.
        }
      }
    } catch {
      toast({
        title: "Morning check-in failed",
        description: "Could not save your check-in. Please try again.",
        variant: "destructive",
      })
    } finally {
      setIsSavingMorningCheckIn(false)
    }
  }

  useEffect(() => {
    if (!userId || !garminConnectionChecked || isGarminConnected) return
    if (typeof window === 'undefined') return

    let cancelled = false
    const run = async () => {
      const today = new Date()
      const dateKey = getLocalDateKey(today)
      const promptKey = `morning-checkin:auto-prompt:${userId}:${dateKey}`
      try {
        if (localStorage.getItem(promptKey)) return
      } catch {
        // Continue without localStorage gating if storage is unavailable.
      }

      const { start, end } = getLocalDayBounds(today)
      const existingCheckIn = await db.subjectiveWellness
        .where('userId')
        .equals(userId)
        .and((entry) => {
          const date = entry.assessmentDate ?? entry.date
          return date ? date >= start && date <= end : false
        })
        .first()

      if (existingCheckIn || cancelled) return

      try {
        localStorage.setItem(promptKey, 'shown')
      } catch {
        // Ignore localStorage failures and still show the prompt.
      }
      setShowMorningCheckInModal(true)
    }

    void run()
    return () => {
      cancelled = true
    }
  }, [userId, garminConnectionChecked, isGarminConnected])

  // Initialize local data (todaysWorkout and visibleWorkouts are screen-specific)
  useEffect(() => {
    const initializeLocalData = async () => {
      if (!userId) {
        setTodaysWorkout(null)
        setNextWorkout(null)
        setIsLoadingWorkout(false)
        return
      }

      try {
        const today = new Date()

        // Get workouts for the visible 7-day strip (today -3 ... today +3)
        const stripStart = new Date(today)
        stripStart.setDate(today.getDate() - 3)
        stripStart.setHours(0, 0, 0, 0)
        const stripEnd = new Date(today)
        stripEnd.setDate(today.getDate() + 3)
        stripEnd.setHours(23, 59, 59, 999)

        const activePlan = plan?.id ? plan : await dbUtils.getActivePlan(userId)
        const [stripWorkouts, todayWorkout] = await Promise.all([
          dbUtils.getWorkoutsForDateRange(userId, stripStart, stripEnd, { planScope: "active" }),
          dbUtils.getTodaysWorkout(userId),
        ])
        const endOfToday = new Date(today)
        endOfToday.setHours(23, 59, 59, 999)
        const upcomingWorkout =
          !isActionableWorkout(todayWorkout) && activePlan?.id
            ? await dbUtils.getNextWorkoutForPlan(activePlan.id, endOfToday)
            : null

        setVisibleWorkouts(stripWorkouts)
        setTodaysWorkout(todayWorkout)
        setNextWorkout(upcomingWorkout)
        setIsLoadingWorkout(false)
      } catch (error) {
        console.error("Error initializing local data:", error)
        setIsLoadingWorkout(false)
      }
    }

    initializeLocalData()
  }, [userId, recoveryReloadKey, plan])

  const loadChallengeData = useCallback(async () => {
    if (!userId) {
      setActiveChallenge(null)
      return
    }

    try {
      const challenge = await getActiveChallenge(userId)
      setActiveChallenge(challenge)
    } catch (error) {
      console.error("Error loading challenge data:", error)
      setActiveChallenge(null)
    }
  }, [userId, recoveryReloadKey])

  // Load active challenge data
  useEffect(() => {
    void loadChallengeData()
  }, [loadChallengeData])

  // Keep challenge tracker fresh after run completion or challenge updates
  useEffect(() => {
    const handleChallengeRefresh = () => {
      void loadChallengeData()
    }

    window.addEventListener("run-saved", handleChallengeRefresh)
    window.addEventListener("challenge-updated", handleChallengeRefresh)
    return () => {
      window.removeEventListener("run-saved", handleChallengeRefresh)
      window.removeEventListener("challenge-updated", handleChallengeRefresh)
    }
  }, [loadChallengeData])

  useEffect(() => {
    let cancelled = false

    const loadRecoverySummary = async () => {
      if (!userId) {
        setRecoverySnapshot(null)
        setCoachConfidence(null)
        setRecoveryTrend(null)
        return
      }

      try {
        setIsLoadingRecovery(true)
        const today = new Date()
        let score = await RecoveryEngine.getRecoveryScore(userId, today)
        if (!score) {
          score = await RecoveryEngine.calculateRecoveryScore(userId, today)
        }

        const trends = await RecoveryEngine.getRecoveryTrends(userId, 7)
        const sortedTrends = trends.slice().sort((a, b) => {
          const aDate = (a.scoreDate ?? a.date ?? a.createdAt) as Date
          const bDate = (b.scoreDate ?? b.date ?? b.createdAt) as Date
          return bDate.getTime() - aDate.getTime()
        })
        const current = sortedTrends.at(0)
        const previous = sortedTrends.at(1)
        const delta = current && previous ? current.overallScore - previous.overallScore : 0
        const direction = delta > 2 ? 'up' : delta < -2 ? 'down' : 'flat'

        const confidence = await calculateCoachConfidence(userId, today)

        if (!cancelled) {
          setRecoverySnapshot(score)
          setRecoveryTrend({ delta, direction })
          setCoachConfidence(confidence)
        }

        void trackAnalyticsEvent('recovery_checked', {
          recovery_score: score?.overallScore ?? null,
          coach_confidence: confidence.confidence,
        })
      } catch (error) {
        console.error('Failed to load recovery summary:', error)
      } finally {
        if (!cancelled) {
          setIsLoadingRecovery(false)
        }
      }
    }

    void loadRecoverySummary()

    return () => {
      cancelled = true
    }
  }, [userId])

  useEffect(() => {
    if (!userId) return
    RecoveryEngine.calculateTrainingLoad(userId, new Date())
      .then(load => setTrainingLoad(Math.round(load)))
      .catch(() => {})
  }, [userId, weeklyRuns.length])

  useEffect(() => {
    if (!ENABLE_WEEKLY_RECAP || !userId) return;
    if (shouldShowWeeklyRecapNotification()) {
      setShowWeeklyRecapNotification(true);
      markRecapNotificationShown();
      void trackAnalyticsEvent("weekly_recap_notification_shown", {
        notification_type: "monday_morning",
      });
    }
  }, [userId]);

  // Load structured workout with pace zones when todaysWorkout changes
  useEffect(() => {
    const loadStructuredWorkout = async () => {
      console.log("[TodayScreen] loadStructuredWorkout called:", { todaysWorkout, userId })

      if (!todaysWorkout || !userId) {
        console.log("[TodayScreen] No workout or userId, clearing structuredWorkout")
        setStructuredWorkout(null)
        return
      }

      try {
        // Get user's pace zones (from VDOT or defaults)
        let paceZones = await getUserPaceZones(userId)
        console.log("[TodayScreen] Got pace zones:", paceZones ? "yes" : "null")

        if (!paceZones) {
          // Use defaults if no pace zones available
          console.log("[TodayScreen] Using default pace zones")
          paceZones = getDefaultPaceZones('intermediate')
        }

        // Get user experience level for workout structure
        const user = await dbUtils.getCurrentUser()
        const experience = user?.experience || 'intermediate'

        console.log("[TodayScreen] Generating structured workout:", {
          type: todaysWorkout.type,
          distance: todaysWorkout.distance,
          experience
        })

        // Generate structured workout
        const structured = generateStructuredWorkout(
          todaysWorkout.type,
          paceZones,
          todaysWorkout.distance,
          experience
        )

        console.log("[TodayScreen] Generated structured workout:", structured?.name)
        setStructuredWorkout(structured)
      } catch (error) {
        console.error("[TodayScreen] Error loading structured workout:", error)
        setStructuredWorkout(null)
      }
    }

    loadStructuredWorkout()
  }, [todaysWorkout, userId])

  // Load goal progress using GoalProgressEngine for consistency with Profile/Overview
  useEffect(() => {
    const loadGoalProgress = async () => {
      if (!primaryGoal?.id) {
        setEngineGoalProgress(null)
        return
      }

      try {
        const engine = new GoalProgressEngine()
        const progress = await engine.calculateGoalProgress(primaryGoal.id)
        setEngineGoalProgress(progress)
      } catch (error) {
        console.error("Error loading goal progress:", error)
        setEngineGoalProgress(null)
      }
    }

    loadGoalProgress()
  }, [primaryGoal])

  // Helper to get consistent goal progress
  const getGoalProgressPercent = (): number => {
    if (engineGoalProgress) {
      return engineGoalProgress.progressPercentage
    }
    return goalProgress // Fallback to hook value
  }

  // Helper to get goal trajectory
  const getGoalTrajectory = (): string | null => {
    return engineGoalProgress?.trajectory ?? null
  }

  const refreshWorkouts = useCallback(async () => {
    try {
      const resolvedUserId = userId ?? (await dbUtils.getCurrentUser())?.id ?? null
      if (!resolvedUserId) {
        setTodaysWorkout(null)
        setNextWorkout(null)
        return
      }

      // Refresh context data (weeklyRuns, weeklyWorkouts, goals, etc.)
      await refreshContext()

      const today = new Date()

      const stripStart = new Date(today)
      stripStart.setDate(today.getDate() - 3)
      stripStart.setHours(0, 0, 0, 0)

      const stripEnd = new Date(today)
      stripEnd.setDate(today.getDate() + 3)
      stripEnd.setHours(23, 59, 59, 999)

      const activePlan = plan?.id ? plan : await dbUtils.getActivePlan(resolvedUserId)
      const [stripWorkouts, todayWorkout] = await Promise.all([
        dbUtils.getWorkoutsForDateRange(resolvedUserId, stripStart, stripEnd, { planScope: "active" }),
        dbUtils.getTodaysWorkout(resolvedUserId),
      ])
      const endOfToday = new Date(today)
      endOfToday.setHours(23, 59, 59, 999)
      const upcomingWorkout =
        !isActionableWorkout(todayWorkout) && activePlan?.id
          ? await dbUtils.getNextWorkoutForPlan(activePlan.id, endOfToday)
          : null

      setVisibleWorkouts(stripWorkouts)
      setTodaysWorkout(todayWorkout)
      setNextWorkout(upcomingWorkout)
    } catch (error) {
      console.error("Error refreshing workouts:", error)
    }
  }, [plan, refreshContext, userId])

  useEffect(() => {
    const refreshAfterSave = () => {
      void refreshWorkouts()
      void loadChallengeData()
    }

    window.addEventListener("run-saved", refreshAfterSave)
    window.addEventListener("plan-updated", refreshAfterSave)

    return () => {
      window.removeEventListener("run-saved", refreshAfterSave)
      window.removeEventListener("plan-updated", refreshAfterSave)
    }
  }, [loadChallengeData, refreshWorkouts])

  const startRecordFlow = () => {
    try {
      window.dispatchEvent(new CustomEvent("navigate-to-record"))
    } catch {
      window.location.hash = "#record"
    }
  }

  // Calendar days
  const workoutColorMap: { [key: string]: string } = {
    easy: "bg-green-500",
    tempo: "bg-orange-500",
    intervals: "bg-pink-500",
    long: "bg-blue-500",
    rest: "bg-gray-400",
    "time-trial": "bg-red-500",
    hill: "bg-purple-500",
  }

  const resolveWorkoutForDate = async (date: Date) => {
    const matchesDate = (workout: Workout) =>
      new Date(workout.scheduledDate).toDateString() === date.toDateString()

    const cached = visibleWorkouts.find(matchesDate) || weeklyWorkouts.find(matchesDate)
    if (cached) return cached

    if (!userId) return null

    const start = new Date(date)
    start.setHours(0, 0, 0, 0)
    const end = new Date(date)
    end.setHours(23, 59, 59, 999)

    const workouts = await dbUtils.getWorkoutsForDateRange(userId, start, end, { planScope: "active" })
    return workouts.find(matchesDate) ?? null
  }

  const calendarDays = Array.from({ length: 7 }, (_, i) => {
    const start = new Date()
    start.setDate(start.getDate() - 3)
    start.setHours(0, 0, 0, 0)
    const date = new Date(start)
    date.setDate(start.getDate() + i)

    const workout = visibleWorkouts.find(
      (w) => new Date(w.scheduledDate).toDateString() === date.toDateString(),
    )

    return {
      day: date.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase(),
      date: date.getDate(),
      fullDate: date,
      isToday: date.toDateString() === new Date().toDateString(),
      hasWorkout: !!workout,
      workoutColor: workout ? workoutColorMap[workout.type] : undefined,
      workoutType: workout?.type,
    }
  })

  const handleDateClick = async (day: any) => {
    const clickedDate = day.fullDate as Date
    setSelectedCalendarDate(clickedDate)

    const workout = await resolveWorkoutForDate(clickedDate)

    if (workout) {
      const workoutDate = new Date(workout.scheduledDate)
      setSelectedDateWorkout({
        id: workout.id,
        type: workout.type,
        distance: `${workout.distance}km`,
        completed: workout.completed,
        color: workoutColorMap[workout.type] || "bg-gray-500",
        date: workoutDate,
        dateString: workoutDate.toLocaleDateString("en-US", {
          weekday: "long",
          month: "long",
          day: "numeric",
        }),
        notes: workout.notes,
      })
      setShowDateWorkoutModal(true)
      return
    }

    toast({
      title: "No workout scheduled",
      description: "Pick another day or add a workout to this date.",
    })
  }

  const handleRestartOnboarding = () => {
    setShowResetConfirm(true)
  }

  const confirmReset = () => {
    try {
      dbUtils.clearPlanCreationLocks()
      resetDatabaseInstance()
      clearAccountItems()
      window.location.href = "/"
    } catch (error) {
      console.error("Reset failed:", error)
      toast({
        title: "Reset failed",
        description: "Please refresh the page and try again.",
        variant: "destructive",
      })
    }
  }

  const handleRemoveWorkout = async () => {
    if (workoutToDelete !== null) {
      try {
        await dbUtils.deleteWorkout(workoutToDelete)
        await refreshWorkouts()
        toast({
          title: "Workout removed",
          description: "The workout has been removed from your plan.",
        })
        setWorkoutToDelete(null)
      } catch (error) {
        console.error("Error removing workout:", error)
        toast({
          title: "Error",
          description: "Failed to remove workout.",
          variant: "destructive",
        })
      }
    }
  }

  // Calculate progress stats
  const calculateStreak = () => {
    if (!weeklyWorkouts.length) return 0
    const sortedWorkouts = [...weeklyWorkouts]
      .filter((w) => w.completed && w.type !== "rest")
      .sort(
        (a, b) =>
          new Date(b.scheduledDate).getTime() -
          new Date(a.scheduledDate).getTime()
      )

    if (sortedWorkouts.length === 0) return 0

    let streak = 0
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    for (let i = 0; i < sortedWorkouts.length; i++) {
      const workout = sortedWorkouts.at(i)
      if (!workout) continue

      const workoutDate = new Date(workout.scheduledDate)
      workoutDate.setHours(0, 0, 0, 0)
      const daysDiff = Math.floor(
        (today.getTime() - workoutDate.getTime()) / (1000 * 60 * 60 * 24)
      )

      if (daysDiff === i) {
        streak++
      } else {
        break
      }
    }

    return streak
  }

  // Use stats from context for consistency
  const totalRuns = weeklyStats.runsCompleted
  const plannedRuns = weeklyStats.plannedWorkouts
  const consistency = weeklyStats.consistencyRate
  const _streak = calculateStreak()
  const recoveryScoreValue = recoverySnapshot?.overallScore ?? 50
  const recoveryConfidenceValue = coachConfidence?.confidence ?? 0
  const recoveryNextStep = coachConfidence?.nextSteps?.[0] ?? 'Complete your morning check-in'
  const displayWorkout = isActionableWorkout(todaysWorkout) ? todaysWorkout : nextWorkout
  const showingUpcomingWorkout = Boolean(displayWorkout && displayWorkout.id === nextWorkout?.id && !isActionableWorkout(todaysWorkout))
  const upcomingWorkoutDateLabel =
    showingUpcomingWorkout && nextWorkout?.scheduledDate
      ? new Date(nextWorkout.scheduledDate).toLocaleDateString("en-US", {
          weekday: "short",
          month: "short",
          day: "numeric",
        })
      : undefined
  const workoutDistanceLabel = displayWorkout
    ? (displayWorkout.distance && displayWorkout.distance > 0
        ? `${displayWorkout.distance} km`
        : displayWorkout.duration && displayWorkout.duration > 0
          ? `${displayWorkout.duration} min`
          : '--')
    : '--'
  const workoutCoachCue = displayWorkout
    ? ({
        easy: 'Keep your breathing easy and conversational.',
        tempo: 'Hold a steady strong effort, not an all-out sprint.',
        intervals: 'Run smooth repeats and recover fully between efforts.',
        long: 'Start controlled and finish relaxed with good form.',
        hill: 'Short stride, quick cadence, drive the arms uphill.',
        rest: 'Use this session for active recovery and mobility.',
        'time-trial': 'Settle early, then build effort in the final third.',
      }[displayWorkout.type] ?? 'Focus on relaxed form and steady breathing.')
    : ''

  const handleRouteSelected = (route: Route) => {
    setSelectedRoute(route)
    setShowRouteSelectorModal(false)
    toast({
      title: "Route selected",
      description: route.name ? `Using ${route.name} for today's run` : "Route saved for your next run.",
    })
  }

  const handleViewRecapFromNotification = () => {
    setRecapOpenSignal((prev) => prev + 1)
    setShowWeeklyRecapNotification(false)
  }

  const openPlanScreen = () => {
    try {
      window.dispatchEvent(new CustomEvent("navigate-to-plan"))
    } catch {
      window.location.hash = "#plan"
    }
  }

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins}:${String(secs).padStart(2, "0")}`
  }

  const formatPace = (secondsPerKm: number) => {
    if (!Number.isFinite(secondsPerKm) || secondsPerKm <= 0) return "--:--"
    const mins = Math.floor(secondsPerKm / 60)
    const secs = Math.round(secondsPerKm % 60)
    return `${mins}:${String(secs).padStart(2, "0")}`
  }

  const last14DaysRuns = useMemo(() => {
    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - 14)
    return [...(recentRuns ?? [])]
      .filter(r => new Date(r.completedAt) >= cutoff)
      .sort((a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime())
  }, [recentRuns])

  const prevWeekDistance = useMemo(() => {
    const today = new Date()
    const weekStart = new Date(today)
    weekStart.setDate(today.getDate() - today.getDay())
    weekStart.setHours(0, 0, 0, 0)
    const prevStart = new Date(weekStart)
    prevStart.setDate(weekStart.getDate() - 7)
    return (recentRuns ?? [])
      .filter(r => { const d = new Date(r.completedAt); return d >= prevStart && d < weekStart })
      .reduce((sum, r) => sum + (r.distance || 0), 0)
  }, [recentRuns])

  const weeklyAvgPace = weeklyStats.totalDistanceKm > 0
    ? weeklyStats.totalDurationSeconds / weeklyStats.totalDistanceKm
    : null

  const progressPoints = calendarDays.map((day) => {
    const workoutForDay =
      visibleWorkouts.find((w) => new Date(w.scheduledDate).toDateString() === day.fullDate.toDateString()) ??
      weeklyWorkouts.find((w) => new Date(w.scheduledDate).toDateString() === day.fullDate.toDateString()) ??
      null

    return {
      day: day.day.slice(0, 1) + day.day.slice(1).toLowerCase(),
      completion: workoutForDay ? (workoutForDay.completed ? 100 : day.isToday ? 45 : 0) : 0,
    }
  })

  type TodayState = "run" | "rest" | "completed"
  const todayState: TodayState = (() => {
    if (!todaysWorkout) return "rest"
    if (todaysWorkout.completed) return "completed"
    if (todaysWorkout.type === "rest") return "rest"
    return "run"
  })()
  const isRunDay = todayState === "run"
  const primaryActionLabel =
    todayState === "run" ? "Start Run" :
    todayState === "completed" ? (isGarminConnected ? "Sync Garmin" : "Log Recovery") :
    isGarminConnected ? "Sync Garmin" : "Recovery Action"
  const dailyStatusLabel =
    todayState === "run" ? "Workout day" :
    todayState === "completed" ? "Done for today" :
    "Recovery day"
  const dailyStatusTone =
    todayState === "run" ? "positive" as const :
    todayState === "completed" ? "positive" as const :
    "info" as const
  const dailyHeadline =
    todayState === "run"
      ? `${todaysWorkout!.type.charAt(0).toUpperCase()}${todaysWorkout!.type.slice(1)} focus`
      : todayState === "completed"
        ? `${todaysWorkout!.type.charAt(0).toUpperCase()}${todaysWorkout!.type.slice(1)} complete`
        : "Recovery and reset"
  const dailyCoachInsight =
    todayState === "run"
      ? workoutCoachCue || "Keep effort controlled and focus on smooth form."
      : todayState === "completed"
        ? "Great work! Prioritize recovery for your next session."
        : getRecoveryRecommendation(recoveryScoreValue)

  const keyMetrics: KeyMetric[] = [
    {
      id: "readiness",
      label: "Readiness",
      value: `${recoveryScoreValue}`,
      unit: "/100",
      animatedValue: recoveryScoreValue,
      helper: recoveryScoreValue >= 65 ? "Higher than usual recovery baseline" : getRecoveryRecommendation(recoveryScoreValue),
      tone: recoveryScoreValue >= 65 ? "positive" : recoveryScoreValue < 50 ? "caution" : "default",
      trend:
        recoveryTrend?.direction === "up"
          ? "up"
          : recoveryTrend?.direction === "down"
            ? "down"
            : "stable",
      trendLabel: recoveryTrend?.direction === "up" ? "Rising" : recoveryTrend?.direction === "down" ? "Lower" : "Steady",
      meterValue: recoveryScoreValue,
    },
    {
      id: "weekly",
      label: "This Week",
      value: `${weeklyStats.totalDistanceKm.toFixed(1)}`,
      unit: "km",
      animatedValue: weeklyStats.totalDistanceKm,
      animationDecimals: 1,
      formatAnimatedValue: (v) => v.toFixed(1),
      helper: [
        `${totalRuns} run${totalRuns !== 1 ? "s" : ""}`,
        weeklyAvgPace ? `avg ${formatPace(weeklyAvgPace)}/km` : null,
        prevWeekDistance > 0
          ? `${weeklyStats.totalDistanceKm >= prevWeekDistance ? "+" : ""}${Math.round(((weeklyStats.totalDistanceKm - prevWeekDistance) / prevWeekDistance) * 100)}% vs last week`
          : null,
      ].filter(Boolean).join(" • "),
      tone: prevWeekDistance > 0 && weeklyStats.totalDistanceKm >= prevWeekDistance ? "positive" : "default",
      trend: weeklyStats.totalDistanceKm > prevWeekDistance ? "up" : weeklyStats.totalDistanceKm < prevWeekDistance ? "down" : "stable",
      trendLabel: prevWeekDistance > 0
        ? `${weeklyStats.totalDistanceKm >= prevWeekDistance ? "+" : ""}${Math.round(((weeklyStats.totalDistanceKm - prevWeekDistance) / prevWeekDistance) * 100)}%`
        : totalRuns > 0 ? "Active" : "No data",
      meterValue: prevWeekDistance > 0
        ? Math.min(100, Math.round((weeklyStats.totalDistanceKm / prevWeekDistance) * 100))
        : totalRuns > 0 ? 50 : 0,
    },
    {
      id: "consistency",
      label: "Training Load",
      value: trainingLoad !== null ? `${trainingLoad}` : `${consistency}%`,
      animatedValue: trainingLoad ?? consistency,
      formatAnimatedValue: (v) => trainingLoad !== null ? `${Math.round(v)}` : `${Math.round(v)}%`,
      helper: trainingLoad !== null
        ? `7-day load score • ${plannedRuns > 0 ? `${consistency}% plan adherence` : `${totalRuns} session${totalRuns !== 1 ? "s" : ""} completed`}`
        : plannedRuns > 0 ? "Completed vs planned sessions" : `${totalRuns} run${totalRuns !== 1 ? "s" : ""} this week`,
      tone: consistency >= 70 ? "positive" : consistency > 0 ? "caution" : "default",
      trend: consistency >= 70 ? "up" : consistency > 0 ? "down" : "stable",
      trendLabel: consistency >= 70 ? "On track" : consistency > 0 ? "Needs lift" : "No plan",
      meterValue: trainingLoad !== null ? Math.min(100, trainingLoad) : consistency,
    },
    {
      id: "confidence",
      label: "Coach Confidence",
      value: `${recoveryConfidenceValue}%`,
      animatedValue: recoveryConfidenceValue,
      formatAnimatedValue: (value) => `${Math.round(value)}%`,
      helper: recoveryNextStep,
      tone: recoveryConfidenceValue >= 70 ? "positive" : "default",
      trend: recoveryConfidenceValue >= 70 ? "up" : "stable",
      trendLabel: recoveryConfidenceValue >= 70 ? "Trusted" : "Limited",
      meterValue: recoveryConfidenceValue,
    },
  ]

  const coachInsights: CoachInsight[] = [
    {
      id: "insight-1",
      title: "Today focus",
      message: dailyCoachInsight,
      severity: isRunDay ? "action" : "good",
    },
    {
      id: "insight-2",
      title: "Consistency trend",
      message:
        consistency >= 75
          ? "You are building excellent training rhythm. Keep your routine consistent."
          : "A short quality session this week will improve consistency and momentum.",
      severity: consistency >= 75 ? "good" : "caution",
    },
    {
      id: "insight-3",
      title: "Data coverage",
      message: recoveryNextStep,
      severity: recoveryConfidenceValue >= 60 ? "good" : "action",
    },
  ]

  type DataQualityState = {
    tone: "info" | "warning" | "error" | "success"
    title: string
    description: string
    actionLabel?: string
    actionDisabled?: boolean
    action?: () => void
  } | null

  const dataQualityState: DataQualityState = (() => {
    if (!userId) {
      return {
        tone: "info" as const,
        title: "Profile setup incomplete",
        description: "Finish onboarding to unlock personalized readiness and workout guidance.",
        actionLabel: "Open Plan",
        actionDisabled: false,
        action: openPlanScreen,
      }
    }
    if (garminSyncError) {
      return {
        tone: "error" as const,
        title: "Sync issue detected",
        description: garminSyncError,
        actionLabel: "Retry sync",
        actionDisabled: false,
        action: () => void handleGarminFitSync(),
      }
    }
    if (!garminConnectionChecked) {
      return {
        tone: "info" as const,
        title: "Checking device connection",
        description: "CoachRunner is checking whether Garmin should supply today's readiness data.",
        actionLabel: "Checking...",
        actionDisabled: true,
      }
    }
    if (recoveryConfidenceValue < 50) {
      return {
        tone: "warning" as const,
        title: "Partial data today",
        description: isGarminConnected
          ? "Sync Garmin to update today's readiness from your wearable data."
          : "Add sleep or wellness inputs to improve recommendation quality.",
        actionLabel: isGarminConnected ? "Sync Garmin" : "Morning check-in",
        actionDisabled: false,
        action: openRecoveryDataAction,
      }
    }
    if (isGarminConnected) {
      return {
        tone: "success" as const,
        title: "Device connected",
        description: "Garmin is connected and ready for sync.",
        actionLabel: isGarminFitSyncing ? "Syncing..." : "Sync Garmin",
        actionDisabled: isGarminFitSyncing,
        action: () => void handleGarminFitSync(),
      }
    }
    return null
  })()

  return (
    <div className="pb-44 space-y-5">
      <header className="px-4 pt-2">
        <div className="flex items-center justify-between">
          <RunSmartBrandMark className="opacity-90" />
          <Button
            variant="ghost"
            size="sm"
            onClick={handleRestartOnboarding}
            className="gap-1.5 text-xs text-muted-foreground"
            aria-label="Reset onboarding"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reset
          </Button>
        </div>
      </header>

      {showWeeklyRecapNotification && (
        <div className="px-4">
          <WeeklyRecapNotificationBanner
            onViewRecap={handleViewRecapFromNotification}
            onDismiss={() => setShowWeeklyRecapNotification(false)}
          />
        </div>
      )}

      <main className="space-y-4 px-4">
        {localUser?.onboardingComplete && !plan && !isLoadingWorkout ? (
          <Card className="rounded-[1.25rem] border-border/70">
            <CardContent className="space-y-3 p-5 text-center">
              <p className="font-semibold text-foreground">Ready to start training?</p>
              <p className="text-sm text-muted-foreground">Create your personalized plan to get your first workout scheduled.</p>
              <Button onClick={openPlanScreen} className="w-full gap-2">
                <BarChart3 className="h-4 w-4" />
                Create Plan
              </Button>
            </CardContent>
          </Card>
        ) : null}

        <DailyFocusCard
          isLoading={isLoadingWorkout}
          dateLabel={new Date().toLocaleDateString("en-US", {
            weekday: "long",
            month: "long",
            day: "numeric",
          })}
          statusLabel={dailyStatusLabel}
          statusTone={dailyStatusTone}
          headline={dailyHeadline}
          coachInsight={dailyCoachInsight}
          primaryAction={{
            label: primaryActionLabel,
            onClick:
              todayState === "run"
                ? startRecordFlow
                : todayState === "completed"
                  ? openRecoveryDataAction
                  : isGarminConnected
                    ? openRecoveryDataAction
                    : () => setShowMorningCheckInModal(true),
            disabled: isLoadingWorkout,
            icon: <Play className="h-4 w-4" />,
          }}
          secondaryActions={[
            {
              label: "View Plan",
              onClick: openPlanScreen,
              icon: <BarChart3 className="h-3.5 w-3.5" />,
            },
          ]}
        />

        <DataQualityBanner
          {...(dataQualityState?.tone ? { tone: dataQualityState.tone } : {})}
          {...(dataQualityState?.title ? { title: dataQualityState.title } : {})}
          {...(dataQualityState?.description ? { description: dataQualityState.description } : {})}
          {...(dataQualityState?.actionLabel ? { actionLabel: dataQualityState.actionLabel } : {})}
          {...(dataQualityState?.actionDisabled !== undefined
            ? { actionDisabled: dataQualityState.actionDisabled }
            : {})}
          {...(dataQualityState?.action ? { onAction: dataQualityState.action } : {})}
        />

        <KeyMetricsGrid metrics={keyMetrics} isLoading={isLoadingRecovery} />

        <ProgressSummaryChart
          data={progressPoints}
          progressPercent={plannedRuns > 0 ? (totalRuns / plannedRuns) * 100 : 0}
          summaryLabel={`${totalRuns} of ${plannedRuns || 0} planned runs completed`}
          isLoading={isLoadingWorkout}
        />
        {plan?.updatedAt ? (
          <p className="px-1 text-xs text-muted-foreground">
            Plan updated {formatRelativeTime(new Date(plan.updatedAt))}
          </p>
        ) : null}

        <CoachInsightsPanel insights={coachInsights} isLoading={isLoadingRecovery} />

        {primaryGoal ? (
          <Card className="rounded-[1.25rem] border-border/70 bg-card/95 shadow-[0_20px_44px_-36px_rgba(16,24,40,0.55)]">
            <CardContent className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">Active Goal</p>
                  <h2 className="mt-1 text-base font-semibold text-foreground">{primaryGoal.title}</h2>
                  <p className="text-sm text-muted-foreground">{primaryGoal.description}</p>
                </div>
                {getDaysRemaining(primaryGoal) !== null ? (
                  <Badge variant="outline">{getDaysRemaining(primaryGoal)} days left</Badge>
                ) : null}
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                  <span>Goal progress</span>
                  <span>{Math.round(getGoalProgressPercent())}%</span>
                </div>
                <Progress value={Math.max(0, Math.min(100, getGoalProgressPercent()))} className="h-2" />
              </div>
            </CardContent>
          </Card>
        ) : null}

        {activeChallenge ? (
          <section aria-labelledby="today-challenge-heading" className="space-y-3">
            <h2 id="today-challenge-heading" className="text-sm font-semibold text-foreground">
              Challenge
            </h2>
            <ChallengeProgressRing
              data={activeChallenge.dailyData}
              challengeName={activeChallenge.template.name}
              showDetails={true}
            />
            <DailyChallengePrompt template={activeChallenge.template} timing="before" />
          </section>
        ) : null}

        <section aria-labelledby="today-plan-activities-heading" className="space-y-3.5">
          <h2 id="today-plan-activities-heading" className="text-sm font-semibold text-foreground">
            Plan and activities
          </h2>
          <TodayWorkoutCard
            isLoading={isLoadingWorkout}
            workout={todayState === "completed" ? todaysWorkout : displayWorkout}
            structuredWorkout={structuredWorkout}
            selectedRoute={selectedRoute}
            workoutDistanceLabel={workoutDistanceLabel}
            workoutCoachCue={workoutCoachCue}
            goalProgressPercent={getGoalProgressPercent()}
            showBreakdown={showWorkoutBreakdown}
            isUpcoming={todayState !== "completed" && showingUpcomingWorkout}
            upcomingDateLabel={upcomingWorkoutDateLabel}
            primaryActionLabel={showingUpcomingWorkout ? "View Plan" : "Start Run"}
            isCompleted={todayState === "completed"}
            onToggleBreakdown={() => setShowWorkoutBreakdown((prev) => !prev)}
            onPrimaryAction={showingUpcomingWorkout ? openPlanScreen : startRecordFlow}
            onSelectRoute={() => setShowRouteSelectorModal(true)}
          />

          <Card className="rounded-[1.15rem] border-border/70 bg-card/95 shadow-[0_18px_36px_-30px_rgba(16,24,40,0.5)]">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-semibold">Recent Runs</CardTitle>
                {last14DaysRuns.length > 0 && (
                  <span className="text-xs text-muted-foreground">{last14DaysRuns.length} in 14 days</span>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {last14DaysRuns.length === 0 ? (
                <p className="text-sm text-muted-foreground">No recent runs. Record your first workout to see trends.</p>
              ) : (
                <div className="space-y-2">
                  {last14DaysRuns.slice(0, 5).map((run) => (
                    <div key={run.id} className="rounded-lg border border-border/60 bg-background/60 p-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-medium">{run.distance.toFixed(2)} km</span>
                            <span className="text-xs text-muted-foreground">•</span>
                            <span className="text-xs text-muted-foreground">{formatTime(run.duration)}</span>
                            <span className="text-xs text-muted-foreground">•</span>
                            <span className="text-xs text-muted-foreground">{formatPace(run.pace ?? run.duration / run.distance)}/km</span>
                          </div>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {run.importSource === "garmin" ? "Garmin • " : ""}
                            {new Date(run.completedAt).toLocaleDateString()} • {run.notes ?? run.type}
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => {
                            if (!run.id) return
                            try {
                              window.dispatchEvent(new CustomEvent("navigate-to-run-report", { detail: { runId: run.id } }))
                            } catch { /* ignore */ }
                          }}
                        >
                          View
                        </Button>
                      </div>
                    </div>
                  ))}
                  {last14DaysRuns.length > 5 && (
                    <p className="text-center text-xs text-muted-foreground">+{last14DaysRuns.length - 5} more in profile</p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" className="h-11" onClick={() => setShowAddRunModal(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Add Run
            </Button>
            <Button variant="outline" className="h-11" onClick={() => setShowAddActivityModal(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Activity
            </Button>
          </div>

          <div className="rounded-2xl border border-border/70 bg-card/90 p-2 shadow-[0_16px_32px_-30px_rgba(16,24,40,0.45)]">
            <div className="flex gap-2 overflow-x-auto no-scrollbar py-1">
              {calendarDays.map((day, index) => {
                const isSelected = day.fullDate.toDateString() === selectedCalendarDate.toDateString()
                return (
                  <button
                    key={index}
                    onClick={() => void handleDateClick(day)}
                    className={`min-h-14 min-w-[62px] rounded-xl px-2 py-1 text-center text-xs transition ${
                      isSelected
                        ? "bg-primary text-primary-foreground"
                        : "border border-border/70 bg-background text-foreground"
                    }`}
                  >
                    <p className="uppercase tracking-[0.08em]">{day.day.slice(0, 2)}</p>
                    <p className="mt-1 text-base font-semibold">{day.date}</p>
                  </button>
                )
              })}
            </div>
          </div>
        </section>

        <AdvancedAnalyticsAccordion
          sections={[
            {
              id: "readiness-panels",
              title: "Readiness, load, and consistency details",
              description: "Deep diagnostics for recovery, load, and progression.",
              content: userId ? (
                <div className="space-y-3 pt-2">
                  <WeeklyGoalCard userId={userId} runsCompleted={totalRuns} plannedRuns={plannedRuns} />
                  <PlanAdjustmentNotice userId={userId} />
                  <InsightsPanelsDashboard
                    userId={userId}
                    runsCompleted={totalRuns}
                    plannedRuns={plannedRuns}
                    consistencyRate={consistency}
                    goalProgress={getGoalProgressPercent()}
                    goalTrajectory={getGoalTrajectory() ?? null}
                  />
                </div>
              ) : (
                <p className="pt-2 text-sm text-muted-foreground">Complete onboarding to unlock analytics.</p>
              ),
            },
            {
              id: "widgets",
              title: "Additional coaching widgets",
              description: "Optional habits, community, and recommendation panels.",
              content: (
                <div className="space-y-3 pt-2">
                  {ENABLE_WEEKLY_RECAP && userId ? (
                    <WeeklyRecapWidget userId={userId} openRecapSignal={recapOpenSignal} />
                  ) : null}
                  <Card className="border-border/70">
                    <CardContent className="flex items-start justify-between gap-3 p-4">
                      <div>
                        <p className="text-xs uppercase tracking-[0.1em] text-muted-foreground">Coach tip</p>
                        <p className="mt-1 text-sm text-foreground">{dailyTip}</p>
                      </div>
                      <Button variant="ghost" size="icon" onClick={refreshTip} aria-label="Refresh coach tip">
                        <RefreshCw className="h-4 w-4" />
                      </Button>
                    </CardContent>
                  </Card>
                  {userId ? <HabitAnalyticsWidget userId={userId} showDetails={false} /> : null}
                  {userId ? <GoalRecommendations userId={userId} /> : null}
                  {userId ? <CommunityStatsWidget userId={userId} /> : null}
                </div>
              ),
            },
            {
              id: "sync-account",
              title: "Sync and account",
              description: "Device sync health and account access state.",
              content: (
                <div className="space-y-3 pt-2">
                  <Card className="border-border/70">
                    <CardContent className="space-y-3 p-4">
                      <SyncStatusIndicator />
                      {isGarminConnected ? (
                        <Button
                          variant="outline"
                          className="w-full gap-2"
                          onClick={() => void handleGarminFitSync()}
                          disabled={isGarminFitSyncing}
                        >
                          {isGarminFitSyncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                          {isGarminFitSyncing ? "Syncing..." : "Sync Garmin"}
                        </Button>
                      ) : (
                        <p className="text-xs text-muted-foreground">No connected Garmin device found for this account.</p>
                      )}
                    </CardContent>
                  </Card>
                  <Card className="border-border/70">
                    <CardContent className="space-y-3 p-4">
                      {authLoading || !authSnapshotChecked ? (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Checking account status...
                        </div>
                      ) : isRegistered ? (
                        <>
                          <div>
                            <p className="text-xs uppercase tracking-[0.1em] text-muted-foreground">Account active</p>
                            <p className="mt-1 text-sm font-medium text-foreground">
                              {registeredEmail ? `Signed in as ${registeredEmail}` : registeredHeadline}
                            </p>
                          </div>
                          <Button
                            variant="outline"
                            onClick={async () => {
                              try {
                                await signOut()
                                if (authStorageKey) {
                                  localStorage.removeItem(authStorageKey)
                                }
                                setStoredAuthEmail(null)
                                setStoredAuthUserId(null)
                                try {
                                  localStorage.removeItem("runsmart_auth_user_id")
                                  localStorage.removeItem("runsmart_auth_email")
                                  localStorage.removeItem("runsmart_auth_at")
                                } catch {
                                  // ignore
                                }
                                setLocalAuthEmail(null)
                                setLocalAuthUserId(null)
                                toast({
                                  title: "Signed out",
                                  description: "You've been signed out successfully",
                                })
                              } catch {
                                toast({
                                  title: "Error",
                                  description: "Failed to sign out. Please try again.",
                                  variant: "destructive",
                                })
                              }
                            }}
                          >
                            <LogOut className="mr-2 h-4 w-4" />
                            Sign Out
                          </Button>
                        </>
                      ) : (
                        <>
                          <p className="text-sm text-muted-foreground">
                            {accountHeadline} Create an account to sync activity across devices.
                          </p>
                          <div className="grid grid-cols-2 gap-2">
                            <Button
                              onClick={() => {
                                trackAnalyticsEvent("early_access_cta_clicked", {
                                  source: "today_screen_account",
                                  action: "signup",
                                  variant: "redesign_v1",
                                  user_type: accountShortName ? "returning" : "new",
                                  signup_count: betaSignups.count,
                                })
                                setAuthModalTab("signup")
                                setShowAuthModal(true)
                              }}
                            >
                              <UserPlus className="mr-2 h-4 w-4" />
                              Sign Up
                            </Button>
                            <Button
                              variant="outline"
                              onClick={() => {
                                trackAnalyticsEvent("early_access_cta_clicked", {
                                  source: "today_screen_account",
                                  action: "login",
                                  variant: "redesign_v1",
                                  user_type: accountShortName ? "returning" : "new",
                                })
                                setAuthModalTab("login")
                                setShowAuthModal(true)
                              }}
                            >
                              <LogIn className="mr-2 h-4 w-4" />
                              Log In
                            </Button>
                          </div>
                        </>
                      )}
                    </CardContent>
                  </Card>
                </div>
              ),
            },
          ]}
        />
      </main>

      <AuthModal
        open={showAuthModal}
        onOpenChange={setShowAuthModal}
        defaultTab={authModalTab}
      />

      {/* Modals - wrapped with error boundaries to prevent app crashes */}
      <ModalErrorBoundary modalName="Add Run" onClose={() => setShowAddRunModal(false)}>
        <AddRunModal
          open={showAddRunModal}
          onOpenChange={setShowAddRunModal}
          onRunAdded={refreshWorkouts}
          onRecordWorkout={startRecordFlow}
        />
      </ModalErrorBoundary>

      <ModalErrorBoundary modalName="Add Activity" onClose={() => setShowAddActivityModal(false)}>
        <AddActivityModal
          open={showAddActivityModal}
          onOpenChange={setShowAddActivityModal}
          onActivityAdded={refreshWorkouts}
        />
      </ModalErrorBoundary>

      <ModalErrorBoundary modalName="Morning Check-In" onClose={() => setShowMorningCheckInModal(false)}>
        <MorningCheckInModal
          open={showMorningCheckInModal}
          onOpenChange={setShowMorningCheckInModal}
          loading={isSavingMorningCheckIn}
          onSubmit={handleMorningCheckInSubmit}
        />
      </ModalErrorBoundary>

      <ModalErrorBoundary modalName="Route Selector" onClose={() => setShowRouteSelectorModal(false)}>
        <RouteSelectorModal
          isOpen={showRouteSelectorModal}
          onClose={() => setShowRouteSelectorModal(false)}
          onRouteSelected={handleRouteSelected}
        />
      </ModalErrorBoundary>

      <ModalErrorBoundary modalName="Reschedule" onClose={() => setShowRescheduleModal(false)}>
        <RescheduleModal
          isOpen={showRescheduleModal}
          onClose={() => setShowRescheduleModal(false)}
        />
      </ModalErrorBoundary>

      <ModalErrorBoundary
        modalName="Date Workout"
        onClose={() => {
          setShowDateWorkoutModal(false)
          setSelectedDateWorkout(null)
        }}
      >
        <DateWorkoutModal
          isOpen={showDateWorkoutModal}
          onClose={() => {
            setShowDateWorkoutModal(false)
            setSelectedDateWorkout(null)
          }}
          workout={selectedDateWorkout}
        />
      </ModalErrorBoundary>
      {/*
      Adaptive coaching removed from Today screen.
      (Coaching insights, recovery recommendations, and coaching preferences modal)
      */}
      {/*
      {showCoachingPreferences && userId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-lg bg-white">
            <div className="flex items-center justify-between border-b p-4">
              <h2 className="text-lg font-semibold">Coaching Preferences</h2>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowCoachingPreferences(false)}
                aria-label="Close coaching preferences"
              >
                ×
              </Button>
            </div>
            <div className="p-4">
              <CoachingPreferencesSettings
                userId={userId}
                onClose={() => setShowCoachingPreferences(false)}
              />
            </div>
          </div>
        </div>
      )}
      <CoachingFeedbackModal
        isOpen={showCoachingFeedback}
        onClose={() => setShowCoachingFeedback(false)}
        interactionType="workout_recommendation"
        userId={userId || 0}
      />
      */}
      <AlertDialog open={showResetConfirm} onOpenChange={setShowResetConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset Onboarding?</AlertDialogTitle>
            <AlertDialogDescription>
              This will delete all your data and restart the onboarding process.
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmReset}>Reset</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={workoutToDelete !== null}
        onOpenChange={() => setWorkoutToDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove Workout?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete this workout from your plan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleRemoveWorkout}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
