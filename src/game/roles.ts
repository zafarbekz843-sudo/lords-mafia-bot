import type { Team } from "./config.js";

export interface RoleDefinition {
  key: string;
  name: string;
  team: Team;
  description: string;
  action?: string;
}

// Role catalogue is data-driven so special interactions can be added without rewriting the engine.
export const ROLES: RoleDefinition[] = [
  { key: "admiral", name: "Admiral", team: "town", description: "Komissar va Serjant tirik bo‘lsa himoyalangan; ikkalasi o‘lsa Komissar bo‘ladi." },
  { key: "komissar", name: "Komissar Katani", team: "town", description: "Tekshiruvchi; birinchi kecha otolmaydi.", action: "investigate_or_shoot" },
  { key: "serjant", name: "Serjant", team: "town", description: "Komissar halok bo‘lsa uning vazifasini oladi." },
  { key: "koldun", name: "Koldun", team: "town", description: "Shahar nishonini osilishdan himoya qiladi yoki shahar bo‘lmagan nishonni o‘ldiradi.", action: "protect_or_kill" },
  { key: "daydi", name: "Daydi", team: "town", description: "Tashrif/guvohlik roli; tirik o‘yinchilar haqidagi ma’lumotni oshkor qilmaydi.", action: "visit" },
  { key: "doktor", name: "Doktor", team: "town", description: "Ma’lum bo‘lsa Komissarni, aks holda faol rolni himoya qiladi.", action: "heal" },
  { key: "kezuvchi", name: "Kezuvchi", team: "town", description: "Uyqu dorisi; ayrim faol rollarga bora olmaydi.", action: "sleep_potion" },
  { key: "tinch_aholi", name: "Tinch aholi", team: "town", description: "Kunduz ovoz beradi." },
  { key: "hamshira", name: "Hamshira", team: "town", description: "Doktor halok bo‘lsa uning vazifasini oladi." },
  { key: "sotqin", name: "Sotqin", team: "town", description: "Nishon jamoasini anonim aniqlaydi; tirik qolsa shahar bilan yutadi.", action: "identify_team" },
  { key: "janob", name: "Janob", team: "town", description: "Kunduzgi ovozi ikki baravar; identiteti yashirin." },
  { key: "omadli", name: "Omadli", team: "town", description: "Bir hujumdan omon qolishi mumkin." },
  { key: "robin_gud", name: "Robin Gud", team: "town", description: "Shahar a’zolarini ikki marta o‘ldirsa shahar uni jazolaydi.", action: "shoot" },
  { key: "fotoparatchi", name: "Fotoparatchi", team: "town", description: "Tunda faol nishonga kim kelganini ko‘radi.", action: "photograph" },
  { key: "oshpaz", name: "Oshpaz", team: "town", description: "Maxfiy rol; ovoz beradi." },
  { key: "kimyo", name: "Kimyo", team: "solo", description: "Davolashi yoki o‘ldirishi mumkin; tirik qolish g‘alaba sharti.", action: "heal_or_kill" },
  { key: "konchi", name: "Konchi", team: "town", description: "Kon natijalari: 3 o‘lim, 2 olmos, 5 dollar; noaniq himoya qoidalari.", action: "mine" },
  { key: "rais", name: "Rais", team: "town", description: "1–100 dollar tarqatadi; tirik qolish g‘alaba sharti.", action: "distribute_money" },
  { key: "don", name: "Don", team: "mafia", description: "Mafiya o‘ldirish nishonini tanlaydi.", action: "mafia_kill" },
  { key: "mafia", name: "Mafia", team: "mafia", description: "Don halok bo‘lsa Don bo‘ladi." },
  { key: "advokat", name: "Advokat", team: "mafia", description: "Mafiya a’zosini Komissar tekshiruvidan yashiradi.", action: "cover" },
  { key: "yollanma_qotil", name: "Yollanma qotil", team: "mafia", description: "Mafiya tarafida; Komissarni nishonga olishi mumkin.", action: "kill" },
  { key: "jurnalist", name: "Jurnalist", team: "mafia", description: "Tanlangan nishonga kelganlarni kuzatadi.", action: "watch" },
  { key: "josus", name: "Josus", team: "mafia", description: "Rolni bilib mafiyaga yetkazadi.", action: "spy" },
  { key: "laborant", name: "Laborant", team: "mafia", description: "Mafiyani himoya qiladi yoki nishonni o‘ldiradi.", action: "protect_or_kill" },
  { key: "sehrgar", name: "Sehrgar", team: "solo", description: "Ayrim hujumlardan omon qoladi va hujumchiga javob tanlaydi.", action: "revenge" },
  { key: "suitsid", name: "Suitsid", team: "solo", description: "Osilsa g‘alaba qiladi." },
  { key: "afsungar", name: "Afsungar", team: "solo", description: "Tunda o‘ldirilsa hujumchi ham halok bo‘lishi mumkin.", action: "curse" },
  { key: "qaroqchi", name: "Qaroqchi", team: "solo", description: "Pul/olmos o‘g‘irlaydi yoki nishonni yaralaydi.", action: "steal_or_attack" },
  { key: "zombi", name: "Zombi", team: "solo", description: "O‘yinchilarni zombi tomoniga aylantiradi.", action: "convert" },
  { key: "tulki", name: "Tulki", team: "solo", description: "Bir marta taraf tanlaydi." },
  { key: "qorbobo", name: "Qorbobo", team: "solo", description: "Qurol yoki faol rol beradi.", action: "gift" },
  { key: "aferist", name: "Aferist", team: "solo", description: "Ovoz berishda boshqa o‘yinchi nomidan foydalanadi." },
  { key: "bori", name: "Bo‘ri", team: "solo", description: "Qanday o‘ldirilishiga qarab tarafini o‘zgartiradi." },
  { key: "gazabkor", name: "G‘azabkor", team: "solo", description: "Har kecha nishon tanlaydi; tanlovlar soni g‘alaba shartiga ta’sir qiladi.", action: "mark" },
  { key: "joker", name: "Joker", team: "solo", description: "To‘rtta kartadan bittasi o‘lim; maqsadli o‘yinchi kartani tanlaydi.", action: "cards" },
  { key: "minior", name: "Minior", team: "solo", description: "Nishon eshigiga mina qo‘yadi; tashrif buyurganlar xavf ostida.", action: "mine_door" },
  { key: "qotil", name: "Qotil", team: "solo", description: "Tirik qolsa g‘alaba qiladi.", action: "kill" }
];

function shuffle<T>(items: T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

export type RolePoolConfig = { key:string; enabled:boolean; random_enabled:boolean; min_players:number; team:Team; name:string; description:string; action?:string };

export function shuffledRoles(playerCount: number, random = Math.random, configured?: RolePoolConfig[], excludeCivilians = false): RoleDefinition[] {
  if (!Number.isInteger(playerCount) || playerCount < 4 || playerCount > 40) {
    throw new RangeError("O‘yinchilar soni 4 dan 40 gacha bo‘lishi kerak.");
  }

  // Solo roles stay disabled until their independent win conditions are implemented.
  const mafiaCount = Math.max(1, Math.ceil(playerCount / 4));
  const mafiaPool = shuffle(ROLES.filter(role => role.team === "mafia"), random);
  const townPool = shuffle(ROLES.filter(role => role.team === "town" && (!excludeCivilians || role.key !== "tinch_aholi")), random);
  const don = mafiaPool.find(role => role.key === "don");
  if (!don || mafiaCount > mafiaPool.length || playerCount - mafiaCount > townPool.length) {
    throw new Error("Bu o‘yinchilar soni uchun rollar tarkibi mavjud emas.");
  }
  const selectedMafia = [don, ...mafiaPool.filter(role => role.key !== "don").slice(0, mafiaCount - 1)];
  return shuffle([...selectedMafia, ...townPool.slice(0, playerCount - mafiaCount)], random);
}
