// Shared in-memory lock across all Accurate sync jobs in this process
// Prevents inventory cron, manual sync, SO cron, and Price Analysis cron
// from running simultaneously and exceeding Accurate's 8 req/sec token quota.

interface LockState {
  owner: string | null;
  acquiredAt: number;
  staleMs: number;
}

const DEFAULT_STALE_MS = 3 * 60 * 60 * 1000; // 3 hours (safe for full sync)

// Store on globalThis so Next.js route bundles / instrumentation share one instance
const globalForLock = globalThis as unknown as { __accurateSyncLock?: LockState };
if (!globalForLock.__accurateSyncLock) {
  globalForLock.__accurateSyncLock = { owner: null, acquiredAt: 0, staleMs: DEFAULT_STALE_MS };
}

function getState(): LockState {
  return globalForLock.__accurateSyncLock!;
}

export function acquireSyncLock(
  owner: string,
  staleMs: number = DEFAULT_STALE_MS
): { acquired: boolean; holder?: string; runningMinutes?: number } {
  const state = getState();
  const now = Date.now();

  if (state.owner) {
    const elapsed = now - state.acquiredAt;
    if (elapsed > state.staleMs) {
      console.warn(
        `[SyncLock] Force-releasing stale lock held by "${state.owner}" (${Math.round(elapsed / 60000)}m)`
      );
      state.owner = null;
      state.acquiredAt = 0;
    } else {
      return {
        acquired: false,
        holder: state.owner,
        runningMinutes: Math.round(elapsed / 60000),
      };
    }
  }

  state.owner = owner;
  state.acquiredAt = now;
  state.staleMs = staleMs;
  return { acquired: true };
}

export function releaseSyncLock(owner: string): void {
  const state = getState();
  if (state.owner === owner) {
    state.owner = null;
    state.acquiredAt = 0;
  }
}

export function getSyncLockInfo(): { locked: boolean; holder: string | null; runningMinutes: number } {
  const state = getState();
  if (!state.owner) {
    return { locked: false, holder: null, runningMinutes: 0 };
  }
  const elapsed = Date.now() - state.acquiredAt;
  if (elapsed > state.staleMs) {
    return { locked: false, holder: null, runningMinutes: 0 };
  }
  return {
    locked: true,
    holder: state.owner,
    runningMinutes: Math.round(elapsed / 60000),
  };
}
