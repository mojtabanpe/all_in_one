import { toPersianDigits } from './jalali';

export type PomodoroMode = 'focus' | 'shortBreak' | 'longBreak';

export const POMODORO_DURATIONS: Record<PomodoroMode, number> = {
  focus: 25 * 60,
  shortBreak: 5 * 60,
  longBreak: 15 * 60,
};

export interface PomodoroState {
  mode: PomodoroMode;
  running: boolean;
  /** Remaining seconds when paused. */
  remainingSec: number;
  /** Accumulated active milliseconds from prior running segments (excludes paused time). */
  activeMs: number;
  /** Epoch ms when the current running segment started. */
  segmentStartedAtMs: number | null;
  /** Epoch ms when the running timer will finish. */
  endAtMs: number | null;
  completedSessions: number;
}

export function createInitialPomodoro(
  mode: PomodoroMode = 'focus',
): PomodoroState {
  return {
    mode,
    running: false,
    remainingSec: POMODORO_DURATIONS[mode],
    activeMs: 0,
    segmentStartedAtMs: null,
    endAtMs: null,
    completedSessions: 0,
  };
}

/** Normalizes persisted Pomodoro state (including legacy objects saved before `activeMs`). */
export function normalizePomodoroState(
  raw: Partial<PomodoroState> | undefined,
): PomodoroState {
  if (!raw || !raw.mode || !(raw.mode in POMODORO_DURATIONS)) {
    return createInitialPomodoro();
  }
  const durationSec = POMODORO_DURATIONS[raw.mode];
  const remainingSec =
    typeof raw.remainingSec === 'number' && Number.isFinite(raw.remainingSec)
      ? Math.max(0, Math.min(durationSec, raw.remainingSec))
      : durationSec;
  const activeMs =
    typeof raw.activeMs === 'number' && Number.isFinite(raw.activeMs)
      ? Math.max(0, raw.activeMs)
      : Math.max(0, (durationSec - remainingSec) * 1000);
  const running = Boolean(raw.running) && typeof raw.endAtMs === 'number';
  return {
    mode: raw.mode,
    running,
    remainingSec,
    activeMs,
    segmentStartedAtMs:
      running && typeof raw.segmentStartedAtMs === 'number'
        ? raw.segmentStartedAtMs
        : null,
    endAtMs: running && typeof raw.endAtMs === 'number' ? raw.endAtMs : null,
    completedSessions:
      typeof raw.completedSessions === 'number' &&
      Number.isFinite(raw.completedSessions)
        ? Math.max(0, Math.floor(raw.completedSessions))
        : 0,
  };
}

export function getRemainingSeconds(
  state: PomodoroState,
  nowMs = Date.now(),
): number {
  if (!state.running || state.endAtMs === null) {
    return Math.max(0, Math.round(state.remainingSec));
  }
  return Math.max(0, Math.ceil((state.endAtMs - nowMs) / 1000));
}

export function startPomodoro(
  state: PomodoroState,
  nowMs = Date.now(),
): PomodoroState {
  if (state.running) return state;
  const hasRemaining = state.remainingSec > 0;
  const remaining = hasRemaining
    ? state.remainingSec
    : POMODORO_DURATIONS[state.mode];
  return {
    ...state,
    running: true,
    remainingSec: remaining,
    activeMs: hasRemaining ? state.activeMs : 0,
    segmentStartedAtMs: nowMs,
    endAtMs: nowMs + remaining * 1000,
  };
}

export function pausePomodoro(
  state: PomodoroState,
  nowMs = Date.now(),
): PomodoroState {
  if (!state.running) return state;
  const clampedNow =
    state.endAtMs !== null ? Math.min(nowMs, state.endAtMs) : nowMs;
  const segmentMs =
    state.segmentStartedAtMs !== null
      ? Math.max(0, clampedNow - state.segmentStartedAtMs)
      : 0;
  return {
    ...state,
    running: false,
    remainingSec: getRemainingSeconds(state, nowMs),
    activeMs: state.activeMs + segmentMs,
    segmentStartedAtMs: null,
    endAtMs: null,
  };
}

export function resetPomodoro(
  state: PomodoroState,
  mode: PomodoroMode = state.mode,
): PomodoroState {
  return {
    ...state,
    mode,
    running: false,
    remainingSec: POMODORO_DURATIONS[mode],
    activeMs: 0,
    segmentStartedAtMs: null,
    endAtMs: null,
  };
}

export function completePomodoro(
  state: PomodoroState,
  nowMs = Date.now(),
): {
  nextState: PomodoroState;
  loggedFocus: { startAt: string; endAt: string } | null;
} {
  const shouldLog = state.mode === 'focus';
  const maxDurationMs = POMODORO_DURATIONS[state.mode] * 1000;
  const endMs = state.endAtMs ?? nowMs;
  const runningSegmentMs =
    state.running && state.segmentStartedAtMs !== null
      ? Math.max(0, endMs - state.segmentStartedAtMs)
      : 0;
  const totalActiveMs = Math.min(
    maxDurationMs,
    Math.max(0, state.activeMs) + runningSegmentMs,
  );
  const startMs = endMs - totalActiveMs;

  const loggedFocus =
    shouldLog && totalActiveMs >= 60_000
      ? {
          startAt: new Date(startMs).toISOString(),
          endAt: new Date(endMs).toISOString(),
        }
      : null;

  const nextSessions = shouldLog
    ? state.completedSessions + 1
    : state.completedSessions;
  const nextMode: PomodoroMode = shouldLog
    ? nextSessions % 4 === 0
      ? 'longBreak'
      : 'shortBreak'
    : 'focus';

  return {
    nextState: {
      mode: nextMode,
      running: false,
      remainingSec: POMODORO_DURATIONS[nextMode],
      activeMs: 0,
      segmentStartedAtMs: null,
      endAtMs: null,
      completedSessions: nextSessions,
    },
    loggedFocus,
  };
}

export function formatTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return toPersianDigits(
    `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
  );
}
