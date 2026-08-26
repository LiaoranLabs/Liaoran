let generation = 0;


export function beginAuthTransition(): number {
  generation += 1;
  return generation;
}


export function cancelAuthTransitions(): void {
  generation += 1;
}

export function isCurrentAuthTransition(candidate: number): boolean {
  return candidate === generation;
}
