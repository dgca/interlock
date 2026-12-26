import {
  calculateDistribution,
  type elapsedExcludingPausesMs,
} from '@interlock/core';

export type Elapsed = ReturnType<typeof elapsedExcludingPausesMs>;
export const zeroElapsed = (): Elapsed => ({
  wallMs: 0,
  pausedMs: 0,
  activeMs: 0,
});
export function addElapsed(total: Elapsed, interval: Elapsed): void {
  total.wallMs += interval.wallMs;
  total.pausedMs += interval.pausedMs;
  total.activeMs += interval.activeMs;
}
export function elapsedDistribution(values: Elapsed[]) {
  return {
    ...calculateDistribution(values.map((value) => value.wallMs)),
    pausedMs: calculateDistribution(values.map((value) => value.pausedMs)),
    activeMs: calculateDistribution(values.map((value) => value.activeMs)),
  };
}
