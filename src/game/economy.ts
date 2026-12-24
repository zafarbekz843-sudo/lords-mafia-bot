export type Currency = "dollars" | "diamonds";

export const DIAMOND_EXCHANGE_RATE = 1000;

export function rewardForResult(won: boolean, subscribed: boolean): number {
  const base = won ? 10 : 5;
  return subscribed ? base * 2 : base;
}

export function dollarsToDiamonds(dollars: number): number {
  if (!Number.isSafeInteger(dollars) || dollars < DIAMOND_EXCHANGE_RATE || dollars % DIAMOND_EXCHANGE_RATE !== 0) {
    throw new RangeError("Olmosga almashtirish uchun dollar miqdori 1000 ga karrali bo‘lishi kerak.");
  }
  return dollars / DIAMOND_EXCHANGE_RATE;
}

export function assertTransfer(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new RangeError("O‘tkazma miqdori musbat butun son bo‘lishi kerak.");
  }
}
