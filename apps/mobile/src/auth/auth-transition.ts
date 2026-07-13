let generation = 0;

/**
 * Starts a new authentication lifecycle. Every older async authentication
 * result becomes stale immediately, before the new lifecycle performs I/O.
 */
export function beginAuthTransition(): number {
  generation += 1;
  return generation;
}

/** Cancels pending authentication work without starting another token apply. */
export function cancelAuthTransitions(): void {
  generation += 1;
}

export function isCurrentAuthTransition(candidate: number): boolean {
  return candidate === generation;
}
