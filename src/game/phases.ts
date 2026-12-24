import type { GamePhase } from "./config.js";

export interface PhaseTransition {
  phase: GamePhase;
  dayNumber: number;
  durationSeconds: number;
}

export function nextPhase(current: GamePhase, dayNumber: number): PhaseTransition {
  switch (current) {
    case "lobby":
      return { phase: "day", dayNumber: 1, durationSeconds: 150 };
    case "day":
      return { phase: "voting", dayNumber, durationSeconds: 30 };
    case "voting":
      return { phase: "trial", dayNumber, durationSeconds: 15 };
    case "trial":
      return { phase: "night", dayNumber, durationSeconds: 120 };
    case "night":
      return { phase: "day", dayNumber: dayNumber + 1, durationSeconds: 150 };
    default:
      throw new Error(`Cannot transition from terminal phase: ${current}`);
  }
}

export function decideHanging(yesVotes: number, noVotes: number): boolean {
  if (yesVotes < 0 || noVotes < 0) throw new RangeError("Vote counts cannot be negative");
  return yesVotes > noVotes;
}

export function validatePlayerCount(count: number): void {
  if (!Number.isInteger(count) || count < 4 || count > 40) {
    throw new RangeError("O‘yin uchun 4–40 nafar o‘yinchi kerak.");
  }
}
