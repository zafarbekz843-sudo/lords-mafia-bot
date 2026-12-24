export interface Vote {
  voterId: number;
  targetId: number;
  weight?: number;
}

export function tallyVotes(votes: Vote[]): { winnerId: number | null; counts: Record<number, number>; tied: boolean } {
  const counts: Record<number, number> = {};
  for (const vote of votes) {
    const weight = vote.weight ?? 1;
    if (!Number.isSafeInteger(weight) || weight < 1) throw new RangeError("Vote weight must be a positive integer");
    counts[vote.targetId] = (counts[vote.targetId] ?? 0) + weight;
  }
  const entries = Object.entries(counts).map(([id, count]) => [Number(id), count] as const);
  if (entries.length === 0) return { winnerId: null, counts, tied: false };
  const max = Math.max(...entries.map(([, count]) => count));
  const leaders = entries.filter(([, count]) => count === max);
  return { winnerId: leaders.length === 1 ? leaders[0]![0] : null, counts, tied: leaders.length > 1 };
}
