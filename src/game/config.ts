export const DEFAULT_GAME_SETTINGS = {
  minPlayers: 4,
  maxPlayers: 40,
  daySeconds: 150,
  nightSeconds: 120,
  voteSeconds: 30,
  trialSeconds: 15,
  lastWordsSeconds: 30
} as const;

export type GamePhase = "lobby" | "day" | "voting" | "trial" | "night" | "finished" | "cancelled";
export type Team = "town" | "mafia" | "solo" | "zombie";

export const ROLE_RULES_NEED_CLARIFICATION = [
  "Komissarning Doktor hiylasi paytidagi aniq harakati",
  "Janobning Komissar bilan ovoz berish qoidasi",
  "Rais va Konchining himoya hamda ovoz berish shartlari",
  "Sehrgarning boshqa rollar bilan to‘qnashuvlari",
  "Ovchi rolining to‘liq ta’rifi"
] as const;
