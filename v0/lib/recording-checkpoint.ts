import { db, getLocalDatabaseName, isDatabaseSuspended, RunSmartDB } from './db';
import type { ActiveRecordingSession } from './db';
import type { GPSPoint } from '@/hooks/use-gps-tracking';
import { accountItemKey } from '@/lib/localDatabases';

const LOCAL_STORAGE_KEY = 'active_recording_checkpoint';

export interface RecordingCheckpoint {
  sessionId?: number;
  /** The account database this run belongs to. Older checkpoints do not have it. */
  database?: string;
  userId: number;
  status: 'recording' | 'paused' | 'interrupted';
  startedAt: number; // timestamp
  lastCheckpointAt: number;
  distanceKm: number;
  durationSeconds: number;
  elapsedRunMs: number;
  gpsPath: GPSPoint[];
  lastRecordedPoint?: GPSPoint;
  workoutId?: number;
  routeId?: number;
  routeName?: string;
  autoPauseCount: number;
  acceptedPointCount: number;
  rejectedPointCount: number;
}

export class RecordingCheckpointService {
  private sessionId: number | undefined;
  // The data open when the recording screen loaded. A run stays with it, also when
  // another tab (or this one) moves to a different account while recording.
  private readonly database = getLocalDatabaseName();

  constructor(_userId: number) {
    // userId not currently used but kept for API consistency
  }

  private get storageKey(): string {
    return accountItemKey(LOCAL_STORAGE_KEY, this.database);
  }

  /** The stored checkpoint, unless it belongs to another account's data. */
  private readLocal(): RecordingCheckpoint | null {
    const json = localStorage.getItem(this.storageKey);
    if (!json) return null;
    const checkpoint: RecordingCheckpoint = JSON.parse(json);
    return checkpoint.database && checkpoint.database !== this.database ? null : checkpoint;
  }

  /** Runs `work` on this run's own database, also when the tab has another one open. */
  private async withSessions<T>(work: (sessions: RunSmartDB['activeRecordingSessions']) => Promise<T>): Promise<T> {
    if (!isDatabaseSuspended() && getLocalDatabaseName() === this.database) return work(db.activeRecordingSessions);
    const own = new RunSmartDB(this.database);
    try {
      return await work(own.activeRecordingSessions);
    } finally {
      own.close();
    }
  }

  /**
   * Fast write to localStorage (called on every GPS point or state change)
   */
  saveToLocalStorage(checkpoint: RecordingCheckpoint): void {
    try {
      checkpoint.lastCheckpointAt = Date.now();
      checkpoint.database = this.database;

      // Check localStorage size limit (5MB typical)
      const checkpointJson = JSON.stringify(checkpoint);
      const sizeKB = new Blob([checkpointJson]).size / 1024;

      if (sizeKB > 4500) { // Keep under 4.5MB to be safe
        console.warn('[Checkpoint] GPS path approaching size limit, trimming old points');
        // Keep only last 10,000 points
        checkpoint.gpsPath = checkpoint.gpsPath.slice(-10000);
      }

      localStorage.setItem(this.storageKey, JSON.stringify(checkpoint));
      if (checkpoint.sessionId !== undefined) {
        this.sessionId = checkpoint.sessionId;
      }
    } catch (e) {
      console.error('[Checkpoint] localStorage write failed:', e);
      // If localStorage is full, try to save to IndexedDB immediately
      void this.flushToDatabase().catch(err => {
        console.error('[Checkpoint] Emergency IndexedDB flush failed:', err);
      });
    }
  }

  /**
   * Flush localStorage checkpoint to IndexedDB
   * Called periodically (every 30s) and on visibility change
   */
  async flushToDatabase(): Promise<void> {
    try {
      const checkpoint = this.readLocal();
      if (!checkpoint) {
        return;
      }

      // Prepare session data for database
      const sessionData = {
        userId: checkpoint.userId,
        status: checkpoint.status,
        startedAt: new Date(checkpoint.startedAt),
        lastCheckpointAt: new Date(checkpoint.lastCheckpointAt),
        distanceKm: checkpoint.distanceKm,
        durationSeconds: checkpoint.durationSeconds,
        elapsedRunMs: checkpoint.elapsedRunMs,
        gpsPath: JSON.stringify(checkpoint.gpsPath),
        lastRecordedPoint: checkpoint.lastRecordedPoint
          ? JSON.stringify(checkpoint.lastRecordedPoint)
          : undefined,
        workoutId: checkpoint.workoutId ?? undefined,
        routeId: checkpoint.routeId ?? undefined,
        routeName: checkpoint.routeName ?? undefined,
        autoPauseCount: checkpoint.autoPauseCount,
        acceptedPointCount: checkpoint.acceptedPointCount,
        rejectedPointCount: checkpoint.rejectedPointCount,
        updatedAt: new Date(),
      } as Partial<ActiveRecordingSession>;

      if (checkpoint.sessionId) {
        // Update existing session
        await this.withSessions((sessions) => sessions.update(checkpoint.sessionId!, sessionData));
        this.sessionId = checkpoint.sessionId;
      } else {
        // Create new session
        const newSessionData: ActiveRecordingSession = {
          ...sessionData,
          createdAt: new Date(),
        } as ActiveRecordingSession;
        const id = await this.withSessions((sessions) => sessions.add(newSessionData));
        this.sessionId = Number(id);

        // Update localStorage with the new session ID
        checkpoint.sessionId = Number(id);
        localStorage.setItem(this.storageKey, JSON.stringify(checkpoint));
      }

      console.log('[Checkpoint] Flushed to IndexedDB, session ID:', this.sessionId);
    } catch (e) {
      console.error('[Checkpoint] Database flush failed:', e);
      throw e;
    }
  }

  /**
   * Check for incomplete session on app start
   */
  async getIncompleteSession(userId: number): Promise<ActiveRecordingSession | null> {
    try {
      let localSession: ActiveRecordingSession | null = null;

      // Check localStorage first (most recent)
      const checkpoint = this.readLocal();
      if (checkpoint) {
        if (checkpoint.userId === userId && checkpoint.status !== 'interrupted') {
          // Convert to ActiveRecordingSession format
          localSession = {
            id: checkpoint.sessionId,
            userId: checkpoint.userId,
            status: checkpoint.status,
            startedAt: new Date(checkpoint.startedAt),
            lastCheckpointAt: new Date(checkpoint.lastCheckpointAt),
            distanceKm: checkpoint.distanceKm,
            durationSeconds: checkpoint.durationSeconds,
            elapsedRunMs: checkpoint.elapsedRunMs,
            gpsPath: JSON.stringify(checkpoint.gpsPath),
            lastRecordedPoint: checkpoint.lastRecordedPoint
              ? JSON.stringify(checkpoint.lastRecordedPoint)
              : undefined,
            workoutId: checkpoint.workoutId ?? undefined,
            routeId: checkpoint.routeId ?? undefined,
            routeName: checkpoint.routeName ?? undefined,
            autoPauseCount: checkpoint.autoPauseCount,
            acceptedPointCount: checkpoint.acceptedPointCount,
            rejectedPointCount: checkpoint.rejectedPointCount,
            createdAt: new Date(checkpoint.startedAt),
            updatedAt: new Date(checkpoint.lastCheckpointAt),
          } as ActiveRecordingSession;

          // If we have a durable session ID, we can return immediately.
          if (typeof checkpoint.sessionId === 'number') {
            this.sessionId = checkpoint.sessionId;
            return localSession;
          }
        }
      }

      // Check IndexedDB for incomplete sessions
      const sessions = await this.withSessions((table) => table
        .where('userId')
        .equals(userId)
        .filter(s => s.status === 'recording' || s.status === 'paused')
        .toArray());

      if (sessions.length > 0) {
        // Return the most recent session
        const sorted = sessions.sort((a, b) => b.lastCheckpointAt.getTime() - a.lastCheckpointAt.getTime());
        const session = sorted[0] || null;
        if (session?.id !== undefined) {
          this.sessionId = session.id;
        }
        return session;
      }

      return localSession;
    } catch (e) {
      console.error('[Checkpoint] Failed to get incomplete session:', e);
      return null;
    }
  }

  /**
   * Clear checkpoint data after successful save or discard
   */
  async clearCheckpoint(sessionId?: number): Promise<void> {
    try {
      // Clear localStorage
      localStorage.removeItem(this.storageKey);

      // Clear from IndexedDB if sessionId provided
      if (sessionId) {
        await this.withSessions((sessions) => sessions.delete(sessionId));
        console.log('[Checkpoint] Cleared session:', sessionId);
      } else if (this.sessionId) {
        const ownId = this.sessionId;
        await this.withSessions((sessions) => sessions.delete(ownId));
        console.log('[Checkpoint] Cleared session:', ownId);
        this.sessionId = undefined;
      }
    } catch (e) {
      console.error('[Checkpoint] Failed to clear checkpoint:', e);
      throw e;
    }
  }

  /**
   * Clear all incomplete sessions for a user (local + IndexedDB fallback)
   */
  async clearAllIncompleteSessions(userId: number): Promise<number> {
    try {
      try {
        if (this.readLocal()?.userId === userId) {
          localStorage.removeItem(this.storageKey);
        }
      } catch {
        // Malformed checkpoint should not block recovery/discard flows.
        localStorage.removeItem(this.storageKey);
      }

      const sessions = await this.withSessions((table) => table
        .where('userId')
        .equals(userId)
        .filter(s => s.status === 'recording' || s.status === 'paused')
        .toArray());

      const sessionIds = sessions
        .map(session => session.id)
        .filter((id): id is number => typeof id === 'number');

      if (sessionIds.length > 0) {
        await this.withSessions((table) => table.bulkDelete(sessionIds));
      }

      this.sessionId = undefined;
      return sessionIds.length;
    } catch (e) {
      console.error('[Checkpoint] Failed to clear all incomplete sessions:', e);
      throw e;
    }
  }

  /**
   * Mark session as interrupted (called on beforeunload)
   */
  async markAsInterrupted(sessionId?: number): Promise<void> {
    try {
      const id = sessionId || this.sessionId;
      if (id !== undefined) {
        await this.withSessions((sessions) => sessions.update(id, {
          status: 'interrupted',
          updatedAt: new Date(),
        } as Partial<ActiveRecordingSession>));
        console.log('[Checkpoint] Marked session as interrupted:', id);
      }

      // Also update localStorage if present
      const checkpoint = this.readLocal();
      if (checkpoint) {
        checkpoint.status = 'interrupted';
        localStorage.setItem(this.storageKey, JSON.stringify(checkpoint));
      }
    } catch (e) {
      console.error('[Checkpoint] Failed to mark as interrupted:', e);
    }
  }

  /**
   * Get current session ID
   */
  getSessionId(): number | undefined {
    return this.sessionId;
  }

  /**
   * Set session ID (for recovery scenarios)
   */
  setSessionId(sessionId: number): void {
    this.sessionId = sessionId;
  }
}
