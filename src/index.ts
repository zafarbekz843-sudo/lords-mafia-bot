import "dotenv/config";
import { Bot, InlineKeyboard, webhookCallback } from "grammy";
import { createServer } from "node:http";
import { timingSafeEqual, randomBytes, createHmac } from "node:crypto";
import { miniAppHtml } from "./miniapp.js";
import { adminHtml } from "./admin.js";
import { env } from "./lib/env.js";
import { shuffledRoles } from "./game/roles.js";
import { tallyVotes } from "./game/voting.js";
import { rewardForResult } from "./game/economy.js";
import { supabase } from "./lib/supabase.js";

type P = { id:number; name:string; alive:boolean; role?:any };
type GameMode="classic"|"super"|"mega"|"real"|"zombie"|"para"|"para2";
type G = { chat:number; owner:number; mode:GameMode; phase:string; day:number; players:Map<number,P>; votes:Map<number,number>; trial:Map<number,boolean>; actions:Map<number,number>; heroUses:Map<number,number>; timer?:ReturnType<typeof setTimeout>; target?:number; lobbyMessageId?:number };
const games = new Map<number,G>();
// Ro‘yxatdagi o‘yinchilar keyingi lobbyga ham ko‘chiriladi.
const registeredPlayers = new Map<number,Map<number,P>>();
async function loadRegisteredPlayers(chatId:number):Promise<Map<number,P>>{
 const cached=registeredPlayers.get(chatId);
 if(!supabase)return cached||new Map<number,P>();
 const {data,error}=await supabase.from("mafia_lobby_registrations").select("user_id,display_name").eq("chat_id",chatId).order("registered_at",{ascending:true});
 if(error){console.error("Lobby roster load failed:",error.message);return cached||new Map<number,P>();}
 const players=new Map<number,P>((data||[]).map((row:any)=>[Number(row.user_id),{id:Number(row.user_id),name:String(row.display_name),alive:true}]));
 registeredPlayers.set(chatId,players);
 return players;
}
async function saveRegisteredPlayer(chatId:number,p:P){
 if(!supabase)return;
 const {error}=await supabase.from("mafia_lobby_registrations").upsert({chat_id:chatId,user_id:p.id,display_name:p.name},{onConflict:"chat_id,user_id"});
 if(error)console.error("Lobby roster save failed:",error.message);
}

async function requiredChannels(){if(!supabase)return [] as any[];const {data,error}=await supabase.from("mafia_required_channels").select("chat_id,title,invite_url,enabled,reward_multiplier").eq("enabled",true);if(error){console.error("Required channels load failed:",error.message);return [] as any[];}return data||[];}
async function isSubscribed(userId:number,channels:any[]){for(const ch of channels){try{const m=await bot.api.getChatMember(ch.chat_id,userId);if(!["creator","administrator","member"].includes(m.status)&&!(m.status==="restricted"&&m.is_member))return false;}catch{return false;}}return true;}
async function addLobbyPlayer(chatId:number,user:any){const g=games.get(chatId);if(!g||g.phase!=="lobby")return false;if(g.players.has(user.id))return true;if(g.players.size>=mafiaSettings.game.lobby_max_players)return false;const p:P={id:user.id,name:user.first_name,alive:true};g.players.set(user.id,p);registeredPlayers.set(chatId,g.players);await saveRegisteredPlayer(chatId,p);await refreshLobby(g);return true;}
async function removeRegisteredPlayer(chatId:number,userId:number){
 if(!supabase)return;
 const {error}=await supabase.from("mafia_lobby_registrations").delete().eq("chat_id",chatId).eq("user_id",userId);
 if(error)console.error("Lobby roster delete failed:",error.message);
}
const wallets = new Map<number,{dollars:number;diamonds:number}>();
type ParaRequest = { from:number; to:number; chat:number; messageId:number; fromName:string; toName:string };
type ParaPair = { a:number; b:number; chat:number; aName:string; bName:string };
const paraRequests = new Map<number,ParaRequest>();
const paraByUser = new Map<number,ParaPair>();
const profiles = new Map<number,{games:number;wins:number;losses:number;inventory:string[]}>();
type Giveaway = { id:string; chat:number; creator:number; prize:string; participants:Set<number>; messageId?:number; active:boolean };
const giveaways = new Map<string,Giveaway>();
type PurchaseRecord = { buyerId:number; buyerName:string; username?:string; itemId:string; itemName:string; price:number; purchasedAt:string; chatId:number };
const purchaseHistory: PurchaseRecord[] = [];
type ShopItem = {id:string;name:string;price:number;currency:"dollars"|"diamonds";description:string};
let shopItems:ShopItem[] = [
 {id:"documents",name:"📁 Hujjatlar",price:100,currency:"dollars",description:"Rolingizni tekshirishmoqchi bo‘lsa, soxta hujjatlar bilan himoyalaning."},
 {id:"shield",name:"🛡 Himoya",price:90,currency:"dollars",description:"Bir marta hayotingizni saqlab qoladi."},
 {id:"vote_shield",name:"⚖️ Ovozdan himoya",price:1,currency:"diamonds",description:"Kunduzi osishga ovoz berishsa, bir marta saqlaydi."},
 {id:"killer_shield",name:"⛑️ Qotildan himoya",price:40,currency:"dollars",description:"Qotil va Yollanma qotildan himoya."},
 {id:"rifle",name:"🔫 Miltiq",price:1,currency:"diamonds",description:"Komissar va Don uchun himoyani ham teshib o‘tadigan o‘q."},
 {id:"medicine_shield",name:"💊 Doridan himoya",price:100,currency:"dollars",description:"Kezuvchi dorisidan himoya."},
 {id:"mask",name:"🎭 Maska",price:100,currency:"dollars",description:"Daydi sizni taniy olmaydi."},
 {id:"hero",name:"🥷 Geroy",price:10,currency:"diamonds",description:"Darajalar orqali rivojlantiriladigan maxsus qahramon."},
 {id:"slip_shield",name:"🪤 Sirpanishdan himoya",price:25,currency:"dollars",description:"Konchi sifatida sirpanib halok bo‘lishdan saqlaydi."},
 {id:"hero_shield",name:"🔰 Geroydan himoya",price:2,currency:"diamonds",description:"Geroy hujumidan omon qoladi."}
];

type MafiaSettings = { game:{day_seconds:number;night_seconds:number;vote_seconds:number;trial_seconds:number;lobby_max_players:number}; economy:{diamond_to_dollar:number;channel_reward_multiplier:number} };
const mafiaSettings:MafiaSettings={game:{day_seconds:60,night_seconds:60,vote_seconds:30,trial_seconds:15,lobby_max_players:40},economy:{diamond_to_dollar:1000,channel_reward_multiplier:2}};
async function loadAdminConfig(){
 if(!supabase)return;
 const [{data:settings,error:se},{data:items,error:ie}]=await Promise.all([
  supabase.from("mafia_app_settings").select("key,value"),
  supabase.from("mafia_shop_items").select("id,name,description,price,currency,enabled").order("sort_order")
 ]);
 if(se)console.error("Settings load failed:",se.message);
 else for(const row of settings||[]){if(row.key==="game")Object.assign(mafiaSettings.game,row.value);if(row.key==="economy")Object.assign(mafiaSettings.economy,row.value);}
 if(ie)console.error("Shop load failed:",ie.message);
 else if(items?.length)shopItems=items.filter((x:any)=>x.enabled).map((x:any)=>({id:x.id,name:x.name,description:x.description,price:Number(x.price),currency:x.currency}));
}
const chestLastOpened = new Map<number,number>();
const vipUntil = new Map<number,number>();
const chestPending = new Set<number>();
const heroLevels = new Map<number,number>();
const heroNames = new Map<number,string>();
function heroName(id:number){return heroNames.get(id)||"Geroy";}
const heroGiftCost = 10;
const heroUpgradeCosts: Record<number,{price:number;currency:"dollars"|"diamonds"}> = {2:{price:100,currency:"dollars"},3:{price:5,currency:"diamonds"},4:{price:10,currency:"diamonds"},5:{price:20,currency:"diamonds"}};
const heroAttackLimits: Record<number,string> = {1:"0",2:"1",3:"3",4:"5",5:"♾️ Cheksiz"};
const MONTH_MS = 30*24*60*60*1000;
const admins = new Set((env.ADMIN_TELEGRAM_IDS||"").split(",").map(Number).filter(Boolean));
const bot = new Bot(env.BOT_TOKEN);
bot.catch(err=>{console.error("Telegram update failed:",(err.error as any)?.description||(err.error as Error)?.message||"unknown error");});
const started = Date.now();
const OWNER_ID = 8907597205;
const walletNames=new Map<number,string>();
const walletWriteQueues=new Map<number,Promise<void>>();
function persistWallet(id:number){
 if(!supabase||id===OWNER_ID)return;
 const value=wallets.get(id);if(!value)return;
 const row={user_id:id,display_name:walletNames.get(id)||String(id),dollars:Number.isFinite(value.dollars)?value.dollars:9999999999,diamonds:Number.isFinite(value.diamonds)?value.diamonds:9999999999};
 const previous=walletWriteQueues.get(id)||Promise.resolve();
 const next=previous.then(async()=>{const {error}=await supabase!.from("mafia_wallets").upsert(row,{onConflict:"user_id"});if(error)console.error("Wallet persistence failed:",error.message);});
 walletWriteQueues.set(id,next);
}
const wallet = (id:number) => {
 if(!wallets.has(id))wallets.set(id,id===OWNER_ID?{dollars:Number.POSITIVE_INFINITY,diamonds:Number.POSITIVE_INFINITY}:{dollars:0,diamonds:0});
 return new Proxy(wallets.get(id)!,{set(target,key,value){Reflect.set(target,key,value);if(key==="dollars"||key==="diamonds")persistWallet(id);return true;}});
};
bot.use(async(ctx,next)=>{if(ctx.from)walletNames.set(ctx.from.id,ctx.from.first_name);await next();});
const balanceText = (value:number) => Number.isFinite(value)?String(value):"9999+";
const safe = (s:string) => s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
const alive = (g:G) => [...g.players.values()].filter(p=>p.alive);
const clear = (g:G) => { if(g.timer) clearTimeout(g.timer); g.timer=undefined; };
const admin = (id:number,g:G) => admins.has(id)||g.owner===id;
async function canAdmin(userId:number,chatId:number):Promise<boolean>{if(admins.has(userId))return true;if(chatId>=0)return false;try{const m=await bot.api.getChatMember(chatId,userId);return m.status==="creator"||m.status==="administrator";}catch{return false;}}
const targets = (g:G,tag:string,exclude?:number) => { const kb=new InlineKeyboard(); let i=0; for(const p of alive(g)){if(p.id===exclude)continue;kb.text(p.name.slice(0,22),tag+":"+p.id);if(++i%2===0)kb.row();}return kb; };
async function persistGame(g:G,event="state"){if(!supabase)return;const players=[...g.players.values()].map(p=>({id:p.id,name:p.name,alive:p.alive,role:p.role||null}));const {error}=await supabase.from("mafia_game_sessions").upsert({chat_id:g.chat,owner_id:g.owner,mode:g.mode,phase:g.phase,day:g.day,players,votes:Object.fromEntries(g.votes),actions:Object.fromEntries(g.actions),lobby_message_id:g.lobbyMessageId||null,updated_at:new Date().toISOString(),started_at:g.phase==="lobby"?null:new Date().toISOString()},{onConflict:"chat_id"});if(error)console.error("Game persistence failed:",error.message);const {error:ee}=await supabase.from("mafia_game_events").insert({chat_id:g.chat,event_type:event,payload:{mode:g.mode,phase:g.phase,day:g.day,players:players.length}});if(ee)console.error("Game event save failed:",ee.message);}
async function sendAlivePlayers(g:G,heading:string){const rows=alive(g);const body=rows.map((p,i)=>`${i+1}. <a href="tg://user?id=${p.id}">${safe(p.name)}</a>`).join("\n");await bot.api.sendMessage(g.chat,heading+"\n\n"+(body||"Hozircha yo‘q."),{parse_mode:"HTML"});}
function lobbyText(g:G){const list=[...g.players.values()].map(p=>`<a href="tg://user?id=${p.id}">${safe(p.name)}</a>`).join("\n")||"Hali hech kim yo‘q.";return "♛ LORDS CLUB MAFIA\n🟢 RO‘YXATDAN O‘TISH DAVOM ETMOQDA\n\n"+list+"\n\n👥 "+g.players.size+"/40";}
async function refreshLobby(g:G){if(!g.lobbyMessageId)return;try{const me=await bot.api.getMe();await bot.api.editMessageText(g.chat,g.lobbyMessageId,lobbyText(g),{parse_mode:"HTML",reply_markup:new InlineKeyboard().url("🎮 Qo‘shilish","https://t.me/"+me.username+"?start=join_"+g.chat)});}catch(e){console.error("Lobby update failed",e);}}

async function end(g:G,team:string){clear(g);g.phase="finished";const win=alive(g).filter(p=>team==="draw"||p.role?.team===team);const channels=await requiredChannels();for(const p of g.players.values()){const won=win.some(x=>x.id===p.id);const subscribed=channels.length?await isSubscribed(p.id,channels):false;const multiplier=subscribed?Math.max(mafiaSettings.economy.channel_reward_multiplier,...channels.map((x:any)=>Number(x.reward_multiplier)||1)):1;wallet(p.id).dollars+=Math.round(rewardForResult(won,false)*multiplier);const stats=profile(p.id);stats.games++;if(won)stats.wins++;else stats.losses++;}await bot.api.sendMessage(g.chat,"🏁 O‘YIN TUGADI\nG‘olib tomon: "+team+"\nG‘oliblar $10, qolganlar $5 oldi.\n\n📢 Yangilik kanalimiz: https://t.me/lords_mafia_news\nKanalga qo‘shiling — keyingi o‘yin mukofotini 2x oling! 🎁");games.delete(g.chat);}
async function check(g:G){const ps=alive(g);if(g.mode==="zombie"){const z=ps.filter(p=>p.role?.team==="zombie").length;if(z>0&&z===ps.length){await end(g,"zombie");return true;}if(z===0&&ps.length){await end(g,"town");return true;}return false;}const m=ps.filter(p=>p.role?.team==="mafia").length,t=ps.filter(p=>p.role?.team==="town").length;if(m===0&&t){await end(g,"town");return true;}if(m>=t&&m){await end(g,"mafia");return true;}if(ps.length<=1){await end(g,"solo");return true;}return false;}
function later(g:G,ms:number,fn:()=>Promise<void>){clear(g);g.timer=setTimeout(()=>{void fn().catch(console.error);},ms);}
async function night(g:G){g.phase="night";g.actions.clear();await persistGame(g,"night_started");const me=await bot.api.getMe();await bot.api.sendPhoto(g.chat,"https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=1200",{caption:"🌙 KECHA "+g.day+"\nFaol rollar botning shaxsiy chatida harakat qiladi. Vaqt: "+mafiaSettings.game.night_seconds+" soniya.",reply_markup:new InlineKeyboard().url("🤖 Botga o‘tish","https://t.me/"+me.username)});await sendAlivePlayers(g,"🌙 KECHADAGI TIRIK O‘YINCHILAR");for(const p of alive(g)){if(p.role?.action){try{const kb=targets(g,"act",p.id);await bot.api.sendMessage(p.id,"🌙 "+p.role.name+" — nishonni tanlang:",{reply_markup:kb});}catch{}}}later(g,mafiaSettings.game.night_seconds*1000,async()=>{
 const dead = new Set<number>();
 const protectedIds = new Set<number>();
 const infected = new Set<number>();
 for(const [actor,target] of g.actions){
  const role=g.players.get(actor)?.role;
  if(!role)continue;
  if(role.action==="mafia_kill"||role.action==="kill"||role.action==="shoot")dead.add(target);
  if(role.action==="convert"&&g.mode==="zombie")infected.add(target);
  if((role.action==="hero_attack"||role.key==="hero")&&g.players.get(target)?.role?.team==="mafia")dead.add(target);
  if(role.action==="heal")protectedIds.add(target);
 }
 for(const id of infected){const p=g.players.get(id);if(p?.alive&&p.role?.team!=="zombie"){p.role={key:"zombi",name:"🧟 Zombi",team:"zombie",description:"Zombi jamoasiga qo‘shildingiz.",action:"convert"};await bot.api.sendMessage(id,"🧟 Siz zombi virusini yuqtirdingiz! Endi zombi jamoasidasiz.").catch(()=>{});}}
 for(const id of dead){
  const p=g.players.get(id);
  if(p?.alive&&!protectedIds.has(id)){
   p.alive=false;
   await bot.api.sendMessage(g.chat,"☠️ Tongda "+safe(p.name)+" halok bo‘ldi. Roli: "+p.role?.name);
  }
 }
 if(!(await check(g))){
  const survivors=alive(g);
  const teamCounts={town:survivors.filter(p=>p.role?.team==="town").length,mafia:survivors.filter(p=>p.role?.team==="mafia").length,zombie:survivors.filter(p=>p.role?.team==="zombie").length,solo:survivors.filter(p=>!["town","mafia","zombie"].includes(p.role?.team||"")).length};
  const roster=survivors.map((p,i)=>(i+1)+". "+safe(p.name)).join("\\n");
  const teams=[teamCounts.town?"🏘 Shahar — "+teamCounts.town:"",teamCounts.mafia?"🤵 Mafia — "+teamCounts.mafia:"",teamCounts.zombie?"🧟 Zombi — "+teamCounts.zombie:"",teamCounts.solo?"🎭 Yakka — "+teamCounts.solo:""].filter(Boolean).join("\\n");
  await bot.api.sendMessage(g.chat,"☀️ TONG OТDI — "+g.day+"-KECHA YAKUNI\\n\\n👥 Tirik o‘yinchilar:\\n"+(roster||"Hozir tirik o‘yinchi qolmadi.")+"\\n\\n📊 Jamoalar:\\n"+(teams||"—")+"\\n\\n👤 Jami tirik: "+survivors.length+"\\n\\n🗣 Endi kecha natijalarini muhokama qilamiz. Kunduzgi muhokama boshlandi.",{reply_markup:new InlineKeyboard().url("🤖 Botga o‘tish","https://t.me/"+me.username)});
  g.day++;await day(g);
 }
});}
async function day(g:G){g.phase="day";await persistGame(g,"day_started");const me=await bot.api.getMe();await bot.api.sendPhoto(g.chat,"https://images.unsplash.com/photo-1500534623283-312aade485b7?w=1200",{caption:"☀️ "+g.day+"-KUN\nMuhokama vaqti: "+mafiaSettings.game.day_seconds+" soniya.",reply_markup:new InlineKeyboard().url("🤖 Botga o‘tish","https://t.me/"+me.username)});await sendAlivePlayers(g,"☀️ KUNDUZGI TIRIK O‘YINCHILAR");for(const p of alive(g)){if(heroLevel(p.id)>0){const level=heroLevel(p.id),limit=level>=5?Infinity:level===4?5:level===3?3:1,used=g.heroUses.get(p.id)||0;if(used<limit){try{await bot.api.sendMessage(p.id,"🥷 GERОY KUNDUZGI KUCHINGIZ\nMafiya a’zosini tanlang:",{reply_markup:targets(g,"hero_day",p.id)});}catch{}}}}later(g,mafiaSettings.game.day_seconds*1000,async()=>{g.phase="vote";g.votes.clear();const me=await bot.api.getMe();await bot.api.sendMessage(g.chat,"🗳 OVOZ BERISH BOSHLANDI!\nAybdorni aniqlash va jazolash uchun botga o‘ting. Vaqt: "+mafiaSettings.game.vote_seconds+" soniya.",{reply_markup:new InlineKeyboard().url("🗳 Ovoz berish","https://t.me/"+me.username+"?start=vote_"+g.chat)});later(g,mafiaSettings.game.vote_seconds*1000,async()=>{const r=tallyVotes([...g.votes].map(([voterId,targetId])=>({voterId,targetId})));if(!r.winnerId||r.tied){await bot.api.sendMessage(g.chat,"⚖️ Ovoz teng. Hech kim chiqarilmadi.");await night(g);return;}g.target=r.winnerId;g.phase="trial";g.trial.clear();await bot.api.sendMessage(g.chat,"⚖️ "+safe(g.players.get(g.target)!.name)+" osilsinmi? "+mafiaSettings.game.trial_seconds+" soniya.",{reply_markup:new InlineKeyboard().text("👍 Ha","trial:y").text("👎 Yo‘q","trial:n")});later(g,mafiaSettings.game.trial_seconds*1000,async()=>{const yes=[...g.trial.values()].filter(Boolean).length,no=[...g.trial.values()].filter(x=>!x).length;const p=g.players.get(g.target!);if(yes>no&&p){p.alive=false;await bot.api.sendMessage(g.chat,"☠️ "+safe(p.name)+" osildi. Roli: "+p.role?.name);}else await bot.api.sendMessage(g.chat,"🕊 Hech kim osilmadi.");if(!(await check(g)))await night(g);});});});}
const ROLE_INTROS:Record<string,string>={don:"Siz — 🤵🏻 Donsiz!\nMafialar sardorisiz.",mafia:"Siz — 🤵🏼 Mafiasiz!\nDonga bo‘ysunasiz.",qotil:"Siz — 🔪 Qotilsiz!\nMaqsadingiz — tirik qolganlarni yo‘q qilish.",komissar:"Siz — 🕵🏼 Komissarsiz!\nTunda tekshiruv o‘tkazing.",doktor:"Siz — 👨🏼‍⚕️ Doktorsiz!\nTunda bir kishini qutqaring.",serjant:"Siz — 👮🏼 Serjantsiz!\nKomissarning yordamchisisiz.",josus:"Siz — 🦇 Ayg‘oqchisiz!\nMafia tarafida yashirin kuzatuv olib boring.",zombi:"Siz — 🧟 Zombisiz!\nBoshqalarni zombiga aylantiring."};
function roleIntro(role:any):string{return ROLE_INTROS[role?.key]||("Siz — "+(role?.name||"Noma’lum rol")+"!\n"+(role?.description||"Vazifangizni bajaring."));}
async function begin(g:G){const ps=alive(g);if(ps.length<4)throw Error("Kamida 4 o‘yinchi kerak.");for(const n of [3,2,1]){await bot.api.sendMessage(g.chat,"⏳ "+n+"...");await new Promise(r=>setTimeout(r,1000));}let rs=shuffledRoles(ps.length,Math.random,undefined,g.mode==="mega");if(g.mode==="super"){const pool=shuffledRoles(ps.length+4);for(let i=0;i<Math.min(3,ps.length-2);i++){const special=pool.find(r=>r.team!=="town"&&r.key!=="tinch_aholi"&&!rs.some(x=>x.key===r.key));if(special)rs[ps.length-1-i]=special;}}if(g.mode==="zombie"){rs=Array.from({length:ps.length},(_,i)=>i===0?{key:"zombi",name:"🧟 Zombi",team:"zombie",description:"Har kecha tirik o‘yinchilardan birini zombiga aylantiradi.",action:"convert"}:{key:"survivor",name:"🧍 Omon qoluvchi",team:"town",description:"Zombilardan qochib tirik qoling."});}if(g.mode==="para"||g.mode==="para2"){const unpaired=ps.filter(p=>!paraByUser.has(p.id));if(unpaired.length<2)throw Error("Para rejimi uchun kamida bitta tasdiqlangan juftlik kerak.");}ps.forEach((p,i)=>{p.role=rs[i];});g.heroUses.clear();g.day=1;await persistGame(g,"game_started");for(const p of ps){try{const mafia=p.role.team==="mafia"?ps.filter(x=>x.role?.team==="mafia"&&x.id!==p.id).map(x=>x.name).join(", "):"";await bot.api.sendMessage(p.id,"♛ LORDS CLUB MAFIA\n\n"+roleIntro(p.role)+(mafia?"\n\n🤵 Mafia sheriklari: "+mafia:""))}catch{}}await night(g);}
bot.command("start",async c=>{const arg=c.match?.trim()||"";if(c.chat.type==="private"&&arg.startsWith("vote_")){const id=Number(arg.slice(5)),g=games.get(id);if(!g||g.phase!=="vote"){await c.reply("🗳 Hozir ovoz berish faol emas.");return;}if(!g.players.get(c.from!.id)?.alive){await c.reply("Ovoz berish uchun tirik o‘yinchi bo‘lishingiz kerak.");return;}const kb=targets(g,"vote:"+id,c.from!.id);await c.reply("🗳 Kimni jazolash kerak? 30 soniya ichida tanlang:",{reply_markup:kb});return;}if(c.chat.type==="private"&&arg.startsWith("join_")){const id=Number(arg.slice(5));let g=games.get(id);if((!g||g.phase!=="lobby")&&supabase){const {data:row,error}=await supabase.from("mafia_game_sessions").select("chat_id,owner_id,mode,phase,day,players,lobby_message_id").eq("chat_id",id).maybeSingle();if(!error&&row&&row.phase==="lobby"){const restoredPlayers=new Map<number,P>((Array.isArray(row.players)?row.players:[]).map((p:any)=>[Number(p.id),{id:Number(p.id),name:String(p.name||"O‘yinchi"),alive:p.alive!==false,role:p.role||undefined}]));g={chat:Number(row.chat_id),owner:Number(row.owner_id),mode:(row.mode||"mega") as GameMode,phase:"lobby",day:Number(row.day)||0,players:restoredPlayers,votes:new Map(),trial:new Map(),actions:new Map(),heroUses:new Map(),lobbyMessageId:row.lobby_message_id?Number(row.lobby_message_id):undefined};games.set(id,g);registeredPlayers.set(id,restoredPlayers);}}if(!g||g.phase!=="lobby"){await c.reply("Bu lobby topilmadi yoki ro‘yxatdan o‘tish yopilgan. Guruhda /game buyrug‘ini qayta yuboring.");return;}const u=c.from!;if(!await addLobbyPlayer(id,u)){await c.reply("Lobby to‘la yoki ro‘yxatdan o‘tish yopilgan.");return;}let groupUrl="";try{const chat=await bot.api.getChat(id);if("username" in chat&&chat.username)groupUrl="https://t.me/"+chat.username;else{const link=await bot.api.createChatInviteLink(id,{creates_join_request:false});groupUrl=link.invite_link;}}catch(err){console.error("Group return link unavailable:",String(err));}await c.reply("✅ Siz o‘yinga muvaffaqiyatli qo‘shildingiz!"+(groupUrl?"\nGuruhga qaytish tugmasini bosing.":"\nGuruhga qaytish havolasini olish uchun botga guruhda havola yaratish huquqini bering."),{reply_markup:groupUrl?new InlineKeyboard().url("⬅️ Guruhga qaytish",groupUrl):undefined});return;}const me=await bot.api.getMe();const kb=new InlineKeyboard();if(c.chat.type==="private")kb.webApp("♛ LORDS CLUB MINI APP",new URL("/miniapp",env.PUBLIC_URL||"https://lords-mafia-bot.onrender.com").toString()).row();kb.url("🟢 Guruhga qo‘shish","https://t.me/"+me.username+"?startgroup=true").row().text("👑 Premium guruhlar","premium_list").row().text("🔵 Profil","menu:profile").text("🟡 Do‘kon","menu:shop").row().text("🟣 Geroyim","menu:hero").text("🎁 Sandiqlar","menu:chest").row().text("❤️ Para","menu:para").text("🆘 Yordam","menu:help");await c.reply("♛ LORDS CLUB MAFIA\n\nSalom! Men mafiya botiman. Do‘stlaringiz bilan mafiya o‘ynash uchun meni guruhingizga qo‘shing.\n\n🟢 Guruhga qo‘shing va admin huquqini bering.\n🎮 Guruhda /game yozib ro‘yxat oching.\n👑 Admin /startgame bilan o‘yinni boshlaydi.\n\nBatafsil: @zafarbek1_official",{reply_markup:kb});});
bot.callbackQuery(/^menu:(profile|shop|hero|chest|para|help)$/,async c=>{const action=c.match[1];await c.answerCallbackQuery();if(action==="profile"){await c.reply(profileText(c.from),{reply_markup:new InlineKeyboard().text("🛍 Do‘kon","profile:shop").text("🔄 Yangilash","profile:refresh")});return;}if(action==="shop"){const w=wallet(c.from.id),kb=new InlineKeyboard();for(const item of shopItems)kb.text(item.name+" — "+(item.currency==="dollars"?"$":"💎")+item.price,"shop:"+item.id).row();kb.text("💱 Valyuta almashtirish","currency:menu").row().text("👤 Profil","profile:refresh");await c.reply("🛍 LORDS CLUB DO‘KONI\n💰 $"+balanceText(w.dollars)+" | 💎 "+balanceText(w.diamonds)+"\n\nBuyumni tanlang:",{reply_markup:kb});return;}if(action==="hero"){await c.reply(heroMenuText(c.from.id),{reply_markup:new InlineKeyboard().text("🛍 Geroyni sotib olish","profile:shop").row().text("👤 Profil","profile:refresh")});return;}if(action==="chest"){await c.reply("🎁 SANDIQLAR\nSuper sandiq va VIP imkoniyatlari uchun /sandiq buyrug‘ini bosing.");return;}if(action==="para"){await c.reply("❤️ PARA\nReply orqali foydalanuvchining xabariga /para deb javob bering. /mypara — juftingiz, /dpara — parani bekor qilish.");return;}await c.reply("♛ LORDS CLUB — YORDAM\n/game — Mega lobby ochish (guruhda)\n/classicgame — Classic\n/supergame — Super\n/realgame — Real\n/zgame — Zombie\n/pgame — Para\n/p2game — Para2\n/startgame — o‘yinni boshlash (admin)\n/profil — profil va balans\n/dokon — do‘kon\n/geroy — Geroy\n/sandiq — sandiqlar\n/para — para so‘rovi\n/money — dollar o‘tkazish\n/give — olmos yuborish");});
bot.callbackQuery("premium_list",async c=>{if(!supabase){await c.answerCallbackQuery({text:"Ro‘yxat mavjud emas.",show_alert:true});return;}const {data,error}=await supabase.from("mafia_premium_groups").select("chat_id,title,expires_at").gt("expires_at",new Date().toISOString()).order("activated_at",{ascending:false}).limit(30);if(error){await c.answerCallbackQuery({text:"Ro‘yxatni yuklab bo‘lmadi.",show_alert:true});return;}const kb=new InlineKeyboard();let count=0;for(const x of data||[]){let url="";try{const chat=await bot.api.getChat(Number(x.chat_id));if("username" in chat&&chat.username)url="https://t.me/"+chat.username;else{const link=await bot.api.createChatInviteLink(Number(x.chat_id),{creates_join_request:false});url=link.invite_link;}}catch(err){console.error("Premium group link unavailable:",String(err));}if(url){kb.url("👑 "+String(x.title||"Premium guruh"),url).row();count++;}}await c.answerCallbackQuery();await c.reply("👑 PREMIUM GURUHLAR\n\n"+(count?"Quyidagi tugmalardan guruhga o‘ting:":"Hozircha ochiq havolali faol premium guruhlar yo‘q."),{reply_markup:count?kb:undefined});});
bot.callbackQuery(/^subcheck:(-?\\d+)$/,async c=>{const chatId=Number(c.match[1]),g=games.get(chatId);if(!g||g.phase!=="lobby"){await c.answerCallbackQuery({text:"Lobby faol emas.",show_alert:true});return;}if(!await addLobbyPlayer(chatId,c.from)){await c.answerCallbackQuery({text:"Lobby to‘la yoki yopilgan.",show_alert:true});return;}await c.answerCallbackQuery({text:"Obuna tasdiqlandi, ro‘yxatga qo‘shildingiz!"});try{await c.editMessageText("✅ Obuna tasdiqlandi. Siz lobbyga qo‘shildingiz.");}catch{}});
bot.on("my_chat_member",async c=>{
 const update=c.myChatMember,chat=c.chat,status=update.new_chat_member.status;
 if(!supabase||!["group","supergroup","channel"].includes(chat.type))return;
 const active=["member","administrator","creator"].includes(status);
 const title=("title" in chat&&chat.title)||("first_name" in chat&&chat.first_name)||("username" in chat&&chat.username)||String(chat.id);
 const row={chat_id:chat.id,chat_type:chat.type,title:String(title).slice(0,180),username:("username" in chat?chat.username:null)||null,status:active?"active":status,updated_at:new Date().toISOString()};
 const {error}=await supabase.from("mafia_connected_chats").upsert(row,{onConflict:"chat_id"});
 if(error)console.error("Connected chat registry failed:",error.message);
});
bot.command("ulash",async c=>{
 if(c.chat.type==="private"){await c.reply("Bu buyruqni bot ulangan guruhda ishlating.");return;}
 if(c.from!.id!==OWNER_ID&&!await canAdmin(c.from!.id,c.chat.id)){await c.reply("Faqat guruh admini chatni ro‘yxatga qo‘sha oladi.");return;}
 if(!supabase){await c.reply("Supabase ulanmagan.");return;}
 const title=("title" in c.chat&&c.chat.title)||("username" in c.chat&&c.chat.username)||String(c.chat.id);
 const {error}=await supabase.from("mafia_connected_chats").upsert({chat_id:c.chat.id,chat_type:c.chat.type,title:String(title).slice(0,180),username:("username" in c.chat?c.chat.username:null)||null,status:"active",updated_at:new Date().toISOString()},{onConflict:"chat_id"});
 if(error){console.error("Manual chat registration failed:",error.message);await c.reply("Chatni ro‘yxatga qo‘shib bo‘lmadi.");return;}
 await c.reply("✅ Bu guruh LORDS CLUB xabarlar ro‘yxatiga qo‘shildi. Endi Super Admin panelidan xabar yuborishingiz mumkin.");
});
bot.command("help",c=>c.reply("♛ LORDS CLUB — BUYRUQLAR\n/game — Mega lobby\n/classicgame — Classic\n/supergame — Super\n/realgame — Real\n/zgame — Zombie\n/pgame — Para\n/p2game — Para2\n/startgame — o‘yinni boshlash\n/profil — profil\n/dokon — do‘kon\n/geroy — Geroy darajasi va kuchaytirish\n/sandiq — sandiqlar\n/givawey <sovrin> — giveaway ochish\n/endgivawey — giveaway yakunlash\n/para — Reply orqali ❤️ para so‘rovi\n/dpara — para munosabatini bekor qilish 💔\n/mypara — para juftingiz\n/money — balans / reply orqali dollar\n/give <son> — reply orqali olmos\n/sozlamalar — admin sozlamalari"));
async function createModeLobby(c:any,mode:GameMode){if(c.chat.type==="private"){await c.reply("Guruhda ishlating.");return;}const old=games.get(c.chat.id);if(old&&old.phase!=="finished"){await c.reply(old.phase==="lobby"?"⚠️ Lobby allaqachon ochiq. Yangi lobby ochish uchun avval eskisini bekor qiling.":"⚠️ O‘yin hali davom etmoqda. /game uni qayta boshlamaydi; avval joriy o‘yin tugashini kuting.");return;}const saved=await loadRegisteredPlayers(c.chat.id);if(old)clear(old);const players=new Map<number,P>([...saved].map(([id,p])=>[id,{...p,alive:true,role:undefined}]));const g:G={chat:c.chat.id,owner:c.from!.id,mode,phase:"lobby",day:0,players,votes:new Map(),trial:new Map(),actions:new Map(),heroUses:new Map()};games.set(g.chat,g);registeredPlayers.set(g.chat,players);const me=await bot.api.getMe();const sent=await c.reply(lobbyText(g),{parse_mode:"HTML",reply_markup:new InlineKeyboard().url("🎮 Qo‘shilish","https://t.me/"+me.username+"?start=join_"+g.chat)});g.lobbyMessageId=sent.message_id;await persistGame(g,"lobby_created");}
bot.command("game",c=>createModeLobby(c,"mega"));
bot.command("classicgame",c=>createModeLobby(c,"classic"));
bot.command("supergame",c=>createModeLobby(c,"super"));
bot.command("realgame",c=>createModeLobby(c,"real"));
bot.command("zgame",c=>createModeLobby(c,"zombie"));
bot.command("pgame",c=>createModeLobby(c,"para"));
bot.command("p2game",c=>createModeLobby(c,"para2"));
bot.command("leave",async c=>{const g=games.get(c.chat.id);if(!g||g.phase!=="lobby"){await c.reply("Faol ro‘yxatdan o‘tish yo‘q.");return;}if(!g.players.delete(c.from!.id)){await c.reply("Siz ro‘yxatda emassiz.");return;}registeredPlayers.set(c.chat.id,g.players);await removeRegisteredPlayer(c.chat.id,c.from!.id);await refreshLobby(g);await c.reply("Siz o‘yindan chiqdingiz.");});
bot.command("startgame",async c=>{const g=games.get(c.chat.id);if(!g||g.phase!=="lobby"){await c.reply("Lobby yo‘q. /game yozing.");return;}if(!admin(c.from!.id,g)){await c.reply("Faqat admin boshlashi mumkin.");return;}try{await begin(g);}catch(e){await c.reply((e as Error).message);}});
bot.command("allpara",async c=>{if(c.chat.type==="private"){await c.reply("Bu buyruqni para juftliklari ko‘rinadigan guruhda ishlating.");return;}if(!supabase){await c.reply("Supabase ulanmagan.");return;}const {data,error}=await supabase.from("mafia_pair_history").select("user_id,user_name,partner_id,partner_name,started_at").eq("chat_id",c.chat.id).eq("status","current").order("started_at",{ascending:true}).limit(200);if(error){console.error("Pair list failed:",error.message);await c.reply("Para ro‘yxatini yuklab bo‘lmadi.");return;}const unique=(data||[]).filter((x:any)=>Number(x.user_id)<Number(x.partner_id));const body=unique.map((x:any,i:number)=>(i+1)+". "+safe(x.user_name)+" ❤️ "+safe(x.partner_name)).join("\n");await c.reply("💞 GURUH PARALARI\n\n"+(body||"Hozircha bu guruhda para yo‘q.")+"\n\nJami: "+unique.length+" ta para");});
bot.command("parahistory",async c=>{if(!supabase){await c.reply("Supabase ulanmagan.");return;}const id=c.from!.id,{data,error}=await supabase.from("mafia_pair_history").select("user_name,partner_name,status,started_at,ended_at").or("user_id.eq."+id+",partner_id.eq."+id).order("started_at",{ascending:false}).limit(30);if(error){console.error("Pair history failed:",error.message);await c.reply("Para tarixini yuklab bo‘lmadi.");return;}const rows=(data||[]).map((x:any,i:number)=>{const current=x.status==="current";return (i+1)+". "+(current?"❤️":"💔")+" "+safe(x.user_name)+" — "+safe(x.partner_name)+" ("+(current?"hozirgi":"yakunlangan")+")\n🕒 "+new Date(x.started_at).toLocaleString("uz-UZ",{timeZone:"Asia/Tashkent"})+(x.ended_at?" — "+new Date(x.ended_at).toLocaleString("uz-UZ",{timeZone:"Asia/Tashkent"}):"");}).join("\n\n");await c.reply("💗 PARA TARIXI\n\n"+(rows||"Sizda hozircha para tarixi yo‘q."));});
bot.command("gpremium",async c=>{if(c.chat.type==="private"){await c.reply("Guruhda ishlating.");return;}if(!supabase){await c.reply("Supabase ulanmagan.");return;}const m=await bot.api.getChatMember(c.chat.id,c.from!.id).catch(()=>null);if(!m||!(m.status==="creator"||m.status==="administrator")){await c.reply("Faqat guruh admini premium faollashtira oladi.");return;}const {data:setting}=await supabase.from("mafia_group_settings").select("premium_enabled").eq("chat_id",c.chat.id).maybeSingle();if(setting?.premium_enabled===false){await c.reply("Premium xarid admin panelida o‘chirilgan.");return;}const {data:exists}=await supabase.from("mafia_premium_groups").select("expires_at").eq("chat_id",c.chat.id).maybeSingle();if(exists?.expires_at&&new Date(exists.expires_at).getTime()>Date.now()){await c.reply("⭐ Bu guruh allaqachon premium!\n⏳ Tugash sanasi: "+new Date(exists.expires_at).toLocaleDateString("uz-UZ"));return;}const kb=new InlineKeyboard().text("📅 1 oy — 45 💎","gpremium:confirm").row().text("❌ Bekor qilish","gpremium:cancel");await c.reply("👑 PREMIUM GURUHNI FAOLLASHTIRISH\n\n📅 Muddat: 1 oy (30 kun)\n💎 Narxi: 45 olmos\n\nDavom etasizmi?",{reply_markup:kb});});
bot.callbackQuery("gpremium:cancel",async c=>{await c.answerCallbackQuery({text:"Bekor qilindi."});await c.editMessageText("❌ Premium xaridi bekor qilindi.");});
bot.callbackQuery("gpremium:confirm",async c=>{const chat=c.chat;if(!chat||chat.type==="private"){await c.answerCallbackQuery({text:"Guruhda ishlating.",show_alert:true});return;}const m=await bot.api.getChatMember(chat.id,c.from.id).catch(()=>null);if(!m||!(m.status==="creator"||m.status==="administrator")){await c.answerCallbackQuery({text:"Faqat guruh admini xarid qila oladi.",show_alert:true});return;}const {data:setting}=await supabase!.from("mafia_group_settings").select("premium_enabled").eq("chat_id",chat.id).maybeSingle();if(setting?.premium_enabled===false){await c.answerCallbackQuery({text:"Premium xarid o‘chirilgan.",show_alert:true});return;}const {data:exists}=await supabase!.from("mafia_premium_groups").select("expires_at").eq("chat_id",chat.id).maybeSingle();if(exists?.expires_at&&new Date(exists.expires_at).getTime()>Date.now()){await c.answerCallbackQuery({text:"Guruh allaqachon Premium.",show_alert:true});return;}const owner=c.from.id===OWNER_ID;const w=wallet(c.from.id);let bal=w.diamonds;if(!owner){const {data:db,error}=await supabase!.from("mafia_wallets").select("diamonds,dollars").eq("user_id",c.from.id).maybeSingle();if(error){await c.answerCallbackQuery({text:"Balansni tekshirib bo‘lmadi.",show_alert:true});return;}bal=Number(db?.diamonds??w.diamonds);if(!Number.isFinite(bal)||bal<45){await c.answerCallbackQuery({text:"Balans yetarli emas. 45 💎 kerak. Balans: "+(Number.isFinite(bal)?bal:0)+" 💎",show_alert:true});return;}const dollars=Number(db?.dollars??(Number.isFinite(w.dollars)?w.dollars:0));const {error:de}=await supabase!.from("mafia_wallets").upsert({user_id:c.from.id,display_name:c.from.first_name,dollars,diamonds:bal-45},{onConflict:"user_id"});if(de){console.error("Premium wallet debit failed:",de.message);await c.answerCallbackQuery({text:"Olmos yechilmadi. Qayta urinib ko‘ring.",show_alert:true});return;}}const expires=new Date(Date.now()+MONTH_MS).toISOString();const {error}=await supabase!.from("mafia_premium_groups").upsert({chat_id:chat.id,title:chat.title||"Premium guruh",purchased_by:c.from.id,paid_diamonds:owner?0:45,activated_at:new Date().toISOString(),expires_at:expires},{onConflict:"chat_id"});if(error){if(!owner){const {data:db}=await supabase!.from("mafia_wallets").select("dollars,diamonds").eq("user_id",c.from.id).maybeSingle();if(db)await supabase!.from("mafia_wallets").upsert({user_id:c.from.id,display_name:c.from.first_name,dollars:Number(db.dollars),diamonds:Number(db.diamonds)+45},{onConflict:"user_id"});}console.error("Premium activation failed:",error.message);await c.answerCallbackQuery({text:"Faollashtirib bo‘lmadi. Olmos qaytarildi.",show_alert:true});return;}if(!owner){w.diamonds=bal-45;}await c.answerCallbackQuery({text:"Premium 1 oyga faollashtirildi!"});await c.editMessageText("👑 PREMIUM GURUH FAOLLASHTIRILDI!\n"+safe(chat.title||"Guruh")+"\n📅 30 kun\n⏳ Tugash sanasi: "+new Date(expires).toLocaleDateString("uz-UZ")+"\n"+(owner?"👑 Egasi uchun bepul":"💎 45 olmos yechildi."));});
bot.command("money",async c=>{
 const p=(c.match?.trim()||"").split(/\\s+/),n=Number(p[0]),comment=p.slice(1).join(" ").slice(0,180),to=c.message?.reply_to_message?.from;
 if(!to||to.is_bot||to.id===c.from!.id||!Number.isSafeInteger(n)||n<=0){const w=wallet(c.from!.id);await c.reply("💰 Balans: $"+balanceText(w.dollars)+" | 💎 "+balanceText(w.diamonds)+"\\n1💎 = $1000\\n\\nPul yuborish: boshqa foydalanuvchi xabariga Reply qilib /money 100 izoh yozing.");return;}
 if(!supabase){await c.reply("Baza ulanmagan.");return;}
 try{
  await auctionWallet(c.from!.id,c.from!.first_name);
  let name=to.first_name||"Foydalanuvchi";
  const {data:r,error}=await supabase.rpc("mafia_transfer_money",{p_sender_id:c.from!.id,p_sender_name:c.from!.first_name,p_recipient_id:to.id,p_recipient_name:name,p_amount:n,p_comment:comment||null});
  if(error)throw error;
  if(!r?.ok){await c.reply(r?.reason==="balance"?"❌ Dollar balansi yetarli emas.":"❌ O‘tkazma bajarilmadi.");return;}
  for(const uid of [c.from!.id,to.id]){const {data:w}=await supabase.from("mafia_wallets").select("dollars,diamonds").eq("user_id",uid).maybeSingle();if(w)wallets.set(uid,{dollars:Number(w.dollars),diamonds:Number(w.diamonds)});}
  await c.reply("✅ "+safe(c.from!.first_name)+" ➜ "+safe(name)+"\\n💵 $"+n+" yuborildi."+(comment?"\\n📝 "+safe(comment):""));
 }catch(e){console.error("Money transfer failed:",e);await c.reply("❌ O‘tkazmada xatolik yuz berdi.");}
});
bot.command("give",async c=>{
 const n=Number((c.match||"").trim()),to=c.message?.reply_to_message?.from;
 if(!to||to.is_bot||to.id===c.from!.id||!Number.isSafeInteger(n)||n<=0){await c.reply("Boshqa foydalanuvchi xabariga Reply qilib /give <olmos> yozing.");return;}
 if(!supabase){await c.reply("Baza ulanmagan.");return;}
 try{
  const sender=await auctionWallet(c.from!.id,c.from!.first_name),recipient=await auctionWallet(to.id,to.first_name||"Foydalanuvchi");
  if(Number(sender.diamonds)<n){await c.reply("❌ Olmos balansi yetarli emas.");return;}
  const {data:sw,error:se}=await supabase.from("mafia_wallets").update({diamonds:Number(sender.diamonds)-n}).eq("user_id",c.from!.id).gte("diamonds",n).select("dollars,diamonds").maybeSingle();
  if(se)throw se;
  if(!sw){await c.reply("❌ Olmos balansi yetarli emas.");return;}
  const {data:rw,error:re}=await supabase.from("mafia_wallets").update({diamonds:Number(recipient.diamonds)+n}).eq("user_id",to.id).select("dollars,diamonds").single();
  if(re||!rw){await supabase.from("mafia_wallets").update({diamonds:Number(sender.diamonds)}).eq("user_id",c.from!.id);throw re||new Error("Qabul qiluvchi balansi yangilanmadi");}
  wallets.set(c.from!.id,{dollars:Number(sw.dollars),diamonds:Number(sw.diamonds)});
  wallets.set(to.id,{dollars:Number(rw.dollars),diamonds:Number(rw.diamonds)});
  await c.reply("✅ "+safe(c.from!.first_name)+" ➜ "+safe(to.first_name||"Foydalanuvchi")+"\\n💎 "+n+" ta olmos yuborildi.");
 }catch(e){console.error("Diamond transfer failed:",e);await c.reply("❌ Olmos o‘tkazishda xatolik yuz berdi.");}
});
bot.callbackQuery(/^vote:(-?\d+):(\d+)$/,async c=>{const g=games.get(Number(c.match[1])),id=c.from.id,t=Number(c.match[2]!);if(!g||g.phase!=="vote"||!g.players.get(id)?.alive||!g.players.get(t)?.alive||g.votes.has(id)){await c.answerCallbackQuery({text:"Ovoz qabul qilinmadi."});return;}g.votes.set(id,t);await c.answerCallbackQuery({text:"Ovozingiz qabul qilindi."});try{await c.editMessageText("✅ Ovoz qabul qilindi. Guruhdagi natijani kuting.");}catch{}});
bot.callbackQuery(/^trial:([yn])$/,async c=>{const g=games.get(c.callbackQuery.message!.chat.id);if(!g||g.phase!=="trial"||!g.players.get(c.from.id)?.alive||g.trial.has(c.from.id)){await c.answerCallbackQuery({text:"Ovoz yopiq yoki takroriy."});return;}g.trial.set(c.from.id,c.match[1]==="y");await c.answerCallbackQuery({text:"Qabul qilindi."});const yes=[...g.trial.values()].filter(Boolean).length,no=[...g.trial.values()].filter(x=>!x).length;try{await c.editMessageText("⚖️ Sud ovozi\n👍 "+yes+" | 👎 "+no);}catch{}});
bot.callbackQuery(/^hero_day:(\d+)$/,async c=>{const g=[...games.values()].find(x=>x.phase==="day"&&x.players.has(c.from.id)),target=Number(c.match[1]),actor=g?.players.get(c.from.id),victim=g?.players.get(target);if(!g||!actor?.alive||!victim?.alive||heroLevel(c.from.id)<=0){await c.answerCallbackQuery({text:"Geroy harakati hozir mavjud emas.",show_alert:true});return;}const level=heroLevel(c.from.id),limit=level>=5?Infinity:level===4?5:level===3?3:1,used=g.heroUses.get(c.from.id)||0;if(used>=limit){await c.answerCallbackQuery({text:"🥷 Kunduzgi hujum limitingiz tugagan.",show_alert:true});return;}if(victim.role?.team!=="mafia"){await c.answerCallbackQuery({text:"Bu o‘yinchi mafiya emas. Hujum bekor bo‘ldi.",show_alert:true});return;}g.heroUses.set(c.from.id,used+1);victim.alive=false;await c.answerCallbackQuery({text:"🥷 MAFIYA YO‘Q QILINDI!"});await bot.api.sendMessage(g.chat,"🥷 GERОY KUNDUZGI HUJUM QILDI!\n☠️ "+safe(victim.name)+" yo‘q qilindi. Roli: "+safe(victim.role?.name||"Mafiya"));await persistGame(g,"hero_day_kill");if(!(await check(g)))try{await c.editMessageText("✅ Kunduzgi hujum muvaffaqiyatli!");}catch{}});
bot.callbackQuery(/^act:(\d+)$/,async c=>{const g=[...games.values()].find(x=>x.phase==="night"&&x.players.has(c.from.id)),t=Number(c.match[1]),actor=g?.players.get(c.from.id),victim=g?.players.get(t);if(!g||!actor?.alive||!victim?.alive||g.actions.has(c.from.id)){await c.answerCallbackQuery({text:"Harakat qabul qilinmadi."});return;}if(actor.role?.action==="identify_team"){g.actions.set(c.from.id,t);const team=victim.role?.team==="mafia"?"Mafiya":victim.role?.team==="town"?"Shahar":victim.role?.team==="zombie"?"Zombi":"Yakka";await c.answerCallbackQuery({text:"🎭 Tanlangan o‘yinchi jamoasi: "+team,show_alert:true});try{await c.editMessageText("✅ Jamoa aniqlandi: "+team+". Bu ma’lumot faqat sizga ko‘rinadi.");}catch{}return;}if(actor.role?.key==="hero"){const level=heroLevel(c.from.id),limit=level>=5?Infinity:level===4?5:level===3?3:level===2?1:0,used=g.heroUses.get(c.from.id)||0;if(used>=limit){await c.answerCallbackQuery({text:"🥷 Hujum limitingiz tugagan.",show_alert:true});return;}g.heroUses.set(c.from.id,used+1);}g.actions.set(c.from.id,t);const actionText="🌙 "+(actor.role?.name||"Faol rol")+" — "+safe(actor.name)+" tungi harakatini amalga oshirdi.";await bot.api.sendMessage(g.chat,actionText).catch(()=>{});await c.answerCallbackQuery({text:actor.role?.key==="hero"?"🥷 Hujum urinish hisoblandi!":"Nishon belgilandi."});try{await c.editMessageText("✅ Tanlov saqlandi.");}catch{}});

function profile(id:number){if(!profiles.has(id))profiles.set(id,{games:0,wins:0,losses:0,inventory:[]});return profiles.get(id)!;}
function paraPairText(pair:ParaPair){return "❤️ PARA\n"+safe(pair.aName)+" 🤝 "+safe(pair.bName);}
function profileText(u:any){
 const w=wallet(u.id),p=profile(u.id),pair=paraByUser.get(u.id);
 return "👤 LORDS CLUB — PROFIL\n\n"+safe(u.first_name)+"\n🆔 ID: "+u.id+"\n💰 Dollar: $"+balanceText(w.dollars)+"\n💎 Olmos: "+balanceText(w.diamonds)+"\n🎮 O‘yinlar: "+p.games+"\n🏆 G‘alabalar: "+p.wins+"\n📉 Mag‘lubiyatlar: "+p.losses+"\n🎒 Inventar: "+(p.inventory.join(", ")||"bo‘sh")+"\n"+(pair?"❤️ Para: "+safe(pair.a===u.id?pair.bName:pair.aName):"💔 Sizda para yo‘q.");
}
bot.command("profil",async c=>{
 await c.reply(profileText(c.from!),{reply_markup:new InlineKeyboard().text("🛍 Do‘kon","profile:shop").text("🔄 Yangilash","profile:refresh")});
});
bot.callbackQuery(/^profile:(shop|refresh)$/,async c=>{
 await c.answerCallbackQuery();
 if(c.match[1]==="shop"){
  const w=wallet(c.from.id),kb=new InlineKeyboard();
  for(const item of shopItems)kb.text(item.name+" — "+(item.currency==="dollars"?"$":"💎")+item.price,"shop:"+item.id).row();
  kb.text("💱 Valyuta almashtirish","currency:menu").row().text("👤 Profil","profile:refresh");
  await c.editMessageText("🛍 LORDS CLUB DO‘KONI\n💰 $"+balanceText(w.dollars)+" | 💎 "+balanceText(w.diamonds)+"\n\nBuyumni tanlang:",{reply_markup:kb});
 }else await c.editMessageText(profileText(c.from),{reply_markup:new InlineKeyboard().text("🛍 Do‘kon","profile:shop").text("🔄 Yangilash","profile:refresh")});
});
bot.command("para",async c=>{
 const from=c.from!,to=c.message?.reply_to_message?.from;
 if(c.chat.type==="private"||!to||to.is_bot||to.id===from.id){await c.reply("❤️ Guruhda boshqa odamning xabariga Reply qilib /para yozing.");return;}
 if(paraByUser.has(from.id)||paraByUser.has(to.id)){await c.reply("💔 Siz yoki u foydalanuvchi allaqachon para munosabatida.");return;}
 if(paraRequests.has(to.id)){await c.reply("Bu foydalanuvchiga allaqachon para so‘rovi yuborilgan.");return;}
 const req:ParaRequest={from:from.id,to:to.id,chat:c.chat.id,messageId:0,fromName:from.first_name,toName:to.first_name};
 try{
  const sent=await bot.api.sendMessage(to.id,"❤️ PARA SO‘ROVI\n\n"+safe(from.first_name)+" sizga para so‘rovi yubordi!",{reply_markup:new InlineKeyboard().text("🤝 Qabul qilish","para_accept:"+from.id).text("💔 Bekor qilish","para_decline:"+from.id)});
  req.messageId=sent.message_id;paraRequests.set(to.id,req);
  await c.reply("❤️ "+safe(to.first_name)+" ga para so‘rovi yuborildi.");
 }catch{await c.reply("Bu foydalanuvchi botga hali /start yubormagan. Avval botni ochib /start bosishi kerak.");}
});
bot.callbackQuery(/^para_(accept|decline):(\d+)$/,async c=>{
 const req=paraRequests.get(c.from.id),fromId=Number(c.match[2]);
 if(!req||req.from!==fromId||req.to!==c.from.id){await c.answerCallbackQuery({text:"Bu so‘rov sizga tegishli emas yoki eskirgan.",show_alert:true});return;}
 paraRequests.delete(c.from.id);
 if(c.match[1]==="accept"){
  if(paraByUser.has(req.from)||paraByUser.has(req.to)){await c.answerCallbackQuery({text:"Tomonlardan birida para bor.",show_alert:true});return;}
  const pair:ParaPair={a:req.from,b:req.to,chat:req.chat,aName:req.fromName,bName:req.toName};
  paraByUser.set(pair.a,pair);paraByUser.set(pair.b,pair);
  if(supabase){const {error}=await supabase.from("mafia_pair_history").insert({chat_id:pair.chat,user_id:pair.a,user_name:pair.aName,partner_id:pair.b,partner_name:pair.bName,status:"current"});if(error)console.error("Pair history insert failed:",error.message);}
  await c.answerCallbackQuery({text:"Para qabul qilindi ❤️"});
  await c.editMessageText("❤️ Para so‘rovi qabul qilindi!");
  await bot.api.sendMessage(req.chat,paraPairText(pair));
 }else{
  await c.answerCallbackQuery({text:"So‘rov bekor qilindi 💔"});
  await c.editMessageText("💔 "+safe(req.fromName)+" ning para so‘rovi rad etildi.");
  await bot.api.sendMessage(req.chat,"💔 "+safe(req.toName)+", sizning para so‘rovingiz bekor qilindi.");
 }
});
bot.command("mypara",async c=>{
 const pair=paraByUser.get(c.from!.id);
 if(!pair){await c.reply("💔 Sizda para yo‘q.");return;}
 await c.reply("❤️ Sizning parangiz: "+safe(pair.a===c.from!.id?pair.bName:pair.aName)+" 🤝");
});
bot.command("dpara",async c=>{
 const pair=paraByUser.get(c.from!.id);
 if(!pair){await c.reply("💔 Sizda para yo‘q. /dpara faqat parasi borlar uchun.");return;}
 paraByUser.delete(pair.a);paraByUser.delete(pair.b);
 if(supabase){const {error}=await supabase.from("mafia_pair_history").update({status:"ended",ended_at:new Date().toISOString()}).eq("chat_id",pair.chat).eq("user_id",pair.a).eq("partner_id",pair.b).eq("status","current");if(error)console.error("Pair history close failed:",error.message);}
 await c.reply("💔 Para munosabatingiz bekor qilindi.");
 await bot.api.sendMessage(pair.chat,"💔 "+safe(pair.aName)+" va "+safe(pair.bName)+" para munosabatini bekor qildi.").catch(()=>{});
 await bot.api.sendMessage(pair.a===c.from!.id?pair.b:pair.a,"💔 Para juftingiz munosabatni bekor qildi.").catch(()=>{});
});
function heroLevel(id:number){return heroLevels.get(id)||0;}
function heroMenuText(id:number){
 const level=heroLevel(id),w=wallet(id),name=heroName(id);
 if(!level)return "🥷 GEROY\n\nSizda Geroy yo‘q. Uni /dokon do‘konidan 10 💎 ga xarid qiling.";
 const next=level<5?heroUpgradeCosts[level+1]:undefined;
 const nextText=next?"\n\n⬆️ Keyingi daraja: "+(level+1)+"-daraja — "+next.price+(next.currency==="dollars"?" 💵":" 💎"):"\n\n👑 Siz maksimal darajadasiz!";
 return "🥷 GEROY — "+safe(name)+"\n\n⭐ Daraja: "+level+"/5\n⚔️ O‘yin davomida hujum limiti: "+heroAttackLimits[level]+" ta\n💰 Balans: $"+balanceText(w.dollars)+" | 💎 "+balanceText(w.diamonds)+nextText+"\n\n📌 Har bir hujum urinishida limit bittaga kamayadi. Darajalar akkauntingizda saqlanadi."+(level===1?"\n🔒 1-darajada hujum qilish imkoniyati yo‘q.":"")+(level===5?"\n🔥 5-darajada hujumlar cheksiz.":"");
}

type PendingAuctionBid = { auctionId:string; chatId:number; messageId:number };
const pendingAuctionBids = new Map<number,PendingAuctionBid>();
async function auctionWallet(id:number,name:string){
 if(!supabase)throw new Error("Supabase ulanmagan.");
 const {data,error}=await supabase!.from("mafia_wallets").select("user_id,display_name,dollars,diamonds").eq("user_id",id).maybeSingle();
 if(error)throw error;
 if(data){wallets.set(id,{dollars:Number(data.dollars),diamonds:Number(data.diamonds)});return data;}
 const w=wallet(id),row={user_id:id,display_name:name,dollars:Number.isFinite(w.dollars)?w.dollars:9999999999,diamonds:Number.isFinite(w.diamonds)?w.diamonds:9999999999};
 const {error:up}=await supabase!.from("mafia_wallets").upsert(row,{onConflict:"user_id"});
 if(up)throw up;
 wallets.set(id,{dollars:Number(row.dollars),diamonds:Number(row.diamonds)});
 return row;
}
async function getAuctionText(id:string){
 const {data:a,error}=await supabase!.from("mafia_auctions").select("*").eq("id",id).single();
 if(error||!a)return "Auksion topilmadi.";
 const {data:bids}=await supabase!.from("mafia_auction_bids").select("bidder_id,bidder_name,amount").eq("auction_id",id).order("amount",{ascending:false}).limit(10);
 const top=(bids||[]).map((b:any,i:number)=>(i+1)+". "+safe(b.bidder_name)+" — "+Number(b.amount).toLocaleString("en-US")+" "+(a.auction_type==="diamond"?"💵":"💎")).join("\n");
 if(a.auction_type==="hero"){
  const {data:h}=await supabase!.from("mafia_heroes").select("hero_name,level,ammo,ammo_capacity,shield,points").eq("id",a.hero_id).maybeSingle();
  return "🤩 Geroy auksioni\n\n🥷 Geroy: "+safe(h?.hero_name||"Geroy")+"\nDaraja: "+(h?.level||1)+" | Patron: "+(h?.ammo||0)+"/"+(h?.ammo_capacity||10)+"\nHimoya: "+(h?.shield||0)+" | Ball: "+(h?.points||0)+"\nSotuvchi: "+safe(a.seller_name)+"\n\n💎 Eng yuqori takliflar:\n"+(top||"Hali taklif yo‘q.")+"\n\nEng katta taklif egasi g‘olib bo‘ladi.";
 }
 return "🤩 Olmos auksioni\n\n"+safe(a.seller_name)+" kim oshdi savdosiga "+a.item_amount+" ta 💎 qo‘ydi.\n\n💵 Eng yuqori takliflar:\n"+(top||"Hali taklif yo‘q.")+"\n\nEng katta taklif egasi g‘olib bo‘ladi.";
}
async function refreshAuction(id:string,chatId:number,messageId:number){
 const body=await getAuctionText(id);
 await bot.api.editMessageText(chatId,messageId,body,{reply_markup:new InlineKeyboard().text("💵 Pul tikish","auc_bid:"+id).text("🛑 To‘xtatish","auc_stop:"+id)});
}
bot.command("auksion",async c=>{
 if(c.chat.type==="private"){await c.reply("Auksionni guruhda oching.");return;}
 if(!supabase){await c.reply("Supabase ulanmagan.");return;}
 const amount=Number((c.match||"").trim());
 if(!Number.isSafeInteger(amount)||amount<1||amount>100000){await c.reply("Foydalanish: /auksion 1\nBu yerda 1 — savdoga qo‘yiladigan olmos soni.");return;}
 try{
  await auctionWallet(c.from!.id,c.from!.first_name);
  const {data:hero}=await supabase!.from("mafia_heroes").select("id").eq("owner_id",c.from!.id).maybeSingle();
  const {data:started,error}=await supabase!.rpc("mafia_auction_start",{p_chat_id:c.chat.id,p_seller_id:c.from!.id,p_seller_name:c.from!.first_name,p_type:"diamond",p_item_amount:amount,p_hero_id:null});
  if(error)throw error;
  if(!started?.ok){await c.reply(started?.reason==="active_exists"?"Bu guruhda allaqachon faol auksion bor.":"Olmos balansi yetarli emas.");return;}
  const sent=await c.reply("🤩 Olmos auksioni\n\n"+safe(c.from!.first_name)+" kim oshdi savdosiga "+amount+" ta 💎 qo‘ydi.\n\n💵 Eng yuqori takliflar:\nHali taklif yo‘q.\n\nEng katta taklif egasi g‘olib bo‘ladi.",{reply_markup:new InlineKeyboard().text("💵 Pul tikish","auc_bid:"+started.auction_id).text("🛑 To‘xtatish","auc_stop:"+started.auction_id)});
  await supabase!.from("mafia_auctions").update({message_id:sent.message_id}).eq("id",started.auction_id);
 }catch(e){console.error("Diamond auction start:",e);await c.reply("Auksion ochilmadi. Balans yoki baza bilan bog‘liq xatolik.");}
});
bot.command("gauksion",async c=>{
 if(c.chat.type==="private"){await c.reply("Geroy auksionini guruhda oching.");return;}
 if(!supabase){await c.reply("Supabase ulanmagan.");return;}
 try{
  const level=heroLevel(c.from!.id);
  let {data:h,error}=await supabase!.from("mafia_heroes").select("*").eq("owner_id",c.from!.id).maybeSingle();
  if(error)throw error;
  if(!h&&level>0){
   const {data:created,error:ce}=await supabase!.from("mafia_heroes").insert({owner_id:c.from!.id,hero_name:"Geroy",level}).select("*").single();
   if(ce)throw ce;h=created;
  }
  if(!h){await c.reply("Sizda Geroy yo‘q. Avval /dokon orqali Geroy oling.");return;}
  await auctionWallet(c.from!.id,c.from!.first_name);
  const {data:started,error:se}=await supabase!.rpc("mafia_auction_start",{p_chat_id:c.chat.id,p_seller_id:c.from!.id,p_seller_name:c.from!.first_name,p_type:"hero",p_item_amount:1,p_hero_id:h.id});
  if(se)throw se;
  if(!started?.ok){await c.reply(started?.reason==="active_exists"?"Bu guruhda allaqachon faol auksion bor.":"Geroy topilmadi yoki auksion ochilmadi.");return;}
  const sent=await c.reply(await getAuctionText(started.auction_id),{reply_markup:new InlineKeyboard().text("💵 Pul tikish","auc_bid:"+started.auction_id).text("🛑 To‘xtatish","auc_stop:"+started.auction_id)});
  await supabase!.from("mafia_auctions").update({message_id:sent.message_id}).eq("id",started.auction_id);
 }catch(e){console.error("Hero auction start:",e);await c.reply("Geroy auksionini ochishda xatolik yuz berdi.");}
});
bot.callbackQuery(/^auc_bid:([0-9a-f-]+)$/i,async c=>{
 if(!supabase){await c.answerCallbackQuery({text:"Baza ulanmagan.",show_alert:true});return;}
 const id=c.match[1]!;
 const {data:a}=await supabase!.from("mafia_auctions").select("seller_id,chat_id,status").eq("id",id).maybeSingle();
 if(!a||a.status!=="active"){await c.answerCallbackQuery({text:"Auksion yakunlangan.",show_alert:true});return;}
 if(Number(a.seller_id)===c.from.id){await c.answerCallbackQuery({text:"O‘z auksioningizga pul tika olmaysiz.",show_alert:true});return;}
 const chatId=Number(a.chat_id),messageId=c.callbackQuery.message?.message_id||0;
 pendingAuctionBids.set(c.from.id,{auctionId:id,chatId,messageId});
 await c.answerCallbackQuery();
 try{const group=await bot.api.getChat(chatId);const back=("username" in group&&group.username)?"https://t.me/"+group.username+"/"+messageId:("https://t.me/c/"+String(chatId).replace(/^-100/,"")+"/"+messageId);await bot.api.sendMessage(c.from.id,"💵 Taklif summasini shu shaxsiy chatga yuboring. Taklifingiz balansingizdan vaqtincha band qilinadi. Yangi taklif avvalgisidan yuqori bo‘lishi kerak.",{reply_markup:new InlineKeyboard().url("⬅️ Auksion guruhiga qaytish",back)});}catch(e){pendingAuctionBids.delete(c.from.id);await c.answerCallbackQuery({text:"Botga avval shaxsiy chatda /start yuboring, keyin guruhdagi tugmani bosing.",show_alert:true});}
});
bot.callbackQuery(/^auc_stop:([0-9a-f-]+)$/i,async c=>{
 if(!supabase){await c.answerCallbackQuery({text:"Baza ulanmagan.",show_alert:true});return;}
 const id=c.match[1]!;
 const {data:a}=await supabase!.from("mafia_auctions").select("seller_id,chat_id,message_id,auction_type,item_amount").eq("id",id).maybeSingle();
 if(!a||Number(a.seller_id)!==c.from.id){await c.answerCallbackQuery({text:"Faqat sotuvchi auksionni to‘xtata oladi.",show_alert:true});return;}
 const {data:r,error}=await supabase!.rpc("mafia_auction_finish",{p_auction_id:id,p_actor_id:c.from.id});
 if(error||!r?.ok){await c.answerCallbackQuery({text:"Auksionni yakunlab bo‘lmadi.",show_alert:true});return;}
 pendingAuctionBids.forEach((v,k)=>{if(v.auctionId===id)pendingAuctionBids.delete(k);});
 await c.answerCallbackQuery({text:"Auksion yakunlandi!"});
 const {data:allBids}=await supabase!.from("mafia_auction_bids").select("bidder_id");
 const refreshIds=new Set<number>([Number(a.seller_id),...(allBids||[]).map((x:any)=>Number(x.bidder_id))]);
 if(r.winner_id)refreshIds.add(Number(r.winner_id));
 for(const uid of refreshIds){const {data:row}=await supabase!.from("mafia_wallets").select("dollars,diamonds").eq("user_id",uid).maybeSingle();if(row)wallets.set(uid,{dollars:Number(row.dollars),diamonds:Number(row.diamonds)});}
 if(a.auction_type==="hero"&&r.winner_id){heroLevels.delete(Number(a.seller_id));const {data:owned}=await supabase!.from("mafia_heroes").select("level").eq("owner_id",Number(r.winner_id)).maybeSingle();if(owned)heroLevels.set(Number(r.winner_id),Number(owned.level));}
 const {data:bids}=await supabase!.from("mafia_auction_bids").select("bidder_id,bidder_name,amount").eq("auction_id",id).order("amount",{ascending:false}).limit(1);
 const winner=bids?.[0];
 if(!winner){
  await bot.api.editMessageText(Number(a.chat_id),Number(a.message_id),"🤩 Auksion yakunlandi!\n\nTaklif bo‘lmadi. Sovrin sotuvchiga qaytarildi.");
 }else{
  const unit=a.auction_type==="diamond"?"💵":"💎";
  const prize=a.auction_type==="diamond"?a.item_amount+" ta 💎":"🥷 Geroy";
  await bot.api.editMessageText(Number(a.chat_id),Number(a.message_id),"🤩 Auksion yakunlandi!\n\n🏆 "+safe(winner.bidder_name)+" — "+Number(winner.amount).toLocaleString("en-US")+" "+unit+"\n🎁 Yutuq: "+prize+"\n💵 Sotuvchi "+Number(winner.amount).toLocaleString("en-US")+" "+unit+" oldi.\n\nQolgan takliflar egalariga qaytarildi.");
 }
});
bot.on("message:text",async c=>{
 if(c.chat.type!=="private")return;
 const pending=pendingAuctionBids.get(c.from.id);
 if(!pending||/^\//.test(c.message.text.trim()))return;
 const amount=Number(c.message.text.trim());
 if(!Number.isSafeInteger(amount)||amount<1){await c.reply("Butun musbat summa yuboring, masalan: 100.");return;}
 if(!supabase){pendingAuctionBids.delete(c.from.id);return;}
 try{
  await auctionWallet(c.from.id,c.from.first_name);
  const {data:r,error}=await supabase!.rpc("mafia_auction_place_bid",{p_auction_id:pending.auctionId,p_bidder_id:c.from.id,p_bidder_name:c.from.first_name,p_amount:amount});
  if(error)throw error;
  if(!r?.ok){
   const msg=r?.reason==="balance"?"Balans yetarli emas.":r?.reason==="raise"?"Yangi taklif avvalgisidan yuqori bo‘lishi kerak.":r?.reason==="seller"?"O‘z auksioningizga taklif bera olmaysiz.":"Auksion faol emas.";
   await c.reply(msg);return;
  }
  pendingAuctionBids.delete(c.from.id);
  const {data:updatedWallet}=await supabase!.from("mafia_wallets").select("dollars,diamonds").eq("user_id",c.from.id).maybeSingle();if(updatedWallet)wallets.set(c.from.id,{dollars:Number(updatedWallet.dollars),diamonds:Number(updatedWallet.diamonds)});
  const type=(await supabase!.from("mafia_auctions").select("auction_type").eq("id",pending.auctionId).single()).data?.auction_type;
  const group=await bot.api.getChat(pending.chatId);const back=("username" in group&&group.username)?"https://t.me/"+group.username+"/"+pending.messageId:("https://t.me/c/"+String(pending.chatId).replace(/^-100/,"")+"/"+pending.messageId);
  await c.reply("✅ Taklif qabul qilindi: "+amount+" "+(type==="diamond"?"💵":"💎"),{reply_markup:new InlineKeyboard().url("⬅️ Guruhga qaytish",back)});
  await refreshAuction(pending.auctionId,pending.chatId,pending.messageId);
 }catch(e){console.error("Auction bid:",e);await c.reply("Taklifni qabul qilishda xatolik. Qayta urinib ko‘ring.");}
});

bot.command("geroy",async c=>{
 const id=c.from!.id,level=heroLevel(id),kb=new InlineKeyboard();
 if(level>0&&level<5)kb.text("⬆️ Darajani ko‘tarish","hero:upgrade").row();
 if(level>0)kb.text("🎁 Geroyni sovg‘a qilish","hero:gift");
 await c.reply(heroMenuText(id),{reply_markup:level>0?kb:undefined});
});
bot.callbackQuery("hero:name",async c=>{
 const id=c.from.id,level=heroLevel(id);
 if(level<2){await c.answerCallbackQuery({text:"Ism qo‘yish uchun Geroy 2-darajada bo‘lishi kerak.",show_alert:true});return;}
 await c.answerCallbackQuery();
 await c.reply("✏️ Geroyingizga ism yuboring: /geroyism <ism> (2–24 belgi).");
});
bot.command("geroyism",async c=>{
 const id=c.from!.id,level=heroLevel(id),name=(c.match||"").trim();
 if(level<2){await c.reply("🔒 Geroyga ism qo‘yish uchun kamida 2-daraja kerak.");return;}
 if(!name){await c.reply("Foydalanish: /geroyism <ism>");return;}
 if(name.length<2||name.length>24||! /^[\\p{L}\\p{N} _-]+$/u.test(name)){await c.reply("❌ Ism 2–24 belgidan iborat bo‘lsin. Faqat harf, raqam, bo‘sh joy, _ va - ishlating.");return;}
 heroNames.set(id,name);
 if(supabase){const {error}=await supabase.from("mafia_heroes").upsert({owner_id:id,hero_name:name,level},{onConflict:"owner_id"});if(error){console.error("Hero name save failed:",error.message);await c.reply("Ismni saqlashda xatolik bo‘ldi.");return;}}
 await c.reply("✅ Geroyingizning yangi ismi: 🥷 "+safe(name));
});
bot.callbackQuery("hero:upgrade",async c=>{
 const id=c.from.id,level=heroLevel(id),next=level+1,cost=heroUpgradeCosts[next];
 if(!level){await c.answerCallbackQuery({text:"Avval do‘kondan Geroy sotib oling.",show_alert:true});return;}
 if(!cost){await c.answerCallbackQuery({text:"Geroy maksimal 5-darajada.",show_alert:true});return;}
 const w=wallet(id),balance=cost.currency==="dollars"?w.dollars:w.diamonds;
 if(balance<cost.price){await c.answerCallbackQuery({text:"Keyingi daraja uchun "+cost.price+(cost.currency==="dollars"?" 💵":" 💎")+" kerak.",show_alert:true});return;}
 if(cost.currency==="dollars")w.dollars-=cost.price;else w.diamonds-=cost.price;
 heroLevels.set(id,next);if(supabase){const {error}=await supabase.from("mafia_heroes").upsert({owner_id:id,hero_name:heroName(id),level:next},{onConflict:"owner_id"});if(error)console.error("Hero upgrade save failed:",error.message);}
 await c.answerCallbackQuery({text:"🥷 Geroy "+next+"-darajaga ko‘tarildi!"});
 const kb=new InlineKeyboard();if(next<5)kb.text("⬆️ Darajani ko‘tarish","hero:upgrade").row();kb.text("🎁 Geroyni sovg‘a qilish","hero:gift");
 await c.editMessageText(heroMenuText(id),{reply_markup:kb});
});
bot.callbackQuery("hero:gift",async c=>{
 await c.answerCallbackQuery({text:"Guruhda oluvchining xabariga Reply qilib /geroysovga yozing. Narxi 10 💎.",show_alert:true});
});
bot.command("geroysovga",async c=>{
 const from=c.from!,to=c.message?.reply_to_message?.from,w=wallet(from.id);
 if(c.chat.type==="private"||!to||to.is_bot||to.id===from.id){await c.reply("🎁 Guruhda sovg‘a oluvchining xabariga Reply qilib /geroysovga yozing.");return;}
 if(heroLevel(to.id)>0){await c.reply("Bu o‘yinchida allaqachon Geroy bor. Uning darajasi o‘zgarmaydi.");return;}
 if(w.diamonds<heroGiftCost){await c.reply("Sovg‘a uchun 10 💎 kerak.");return;}
 w.diamonds-=heroGiftCost;heroLevels.set(to.id,1);if(supabase){const {error}=await supabase.from("mafia_heroes").upsert({owner_id:to.id,hero_name:"Geroy",level:1},{onConflict:"owner_id"});if(error)console.error("Gift hero save failed:",error.message);}profile(to.id).inventory.push("🥷 Geroy");
 await c.reply("🎁 "+safe(to.first_name)+" ga 1-darajali Geroy sovg‘a qilindi!\n💎 Qoldiq: "+balanceText(w.diamonds));
 try{await bot.api.sendMessage(to.id,"🎁 Sizga "+safe(from.first_name)+" 1-darajali 🥷 Geroy sovg‘a qildi!\n/geroy buyrug‘i orqali ko‘ring.");}catch{}
});
bot.command("dokon",async c=>{
 const w=wallet(c.from!.id),kb=new InlineKeyboard();
 for(const item of shopItems)kb.text(item.name+" — "+(item.currency==="dollars"?"$":"💎")+item.price,"shop:"+item.id).row();
 kb.text("💱 Valyuta almashtirish","currency:menu").row().text("👤 Profil","profile:refresh");
 await c.reply("🛍 LORDS CLUB DO‘KONI\n💰 Balans: $"+balanceText(w.dollars)+" | 💎 "+balanceText(w.diamonds)+"\n\nBuyumni tanlang:",{reply_markup:kb});
});
bot.callbackQuery("currency:menu",async c=>{
 const w=wallet(c.from.id),rate=Math.max(1,Math.floor(mafiaSettings.economy.diamond_to_dollar));
 const kb=new InlineKeyboard().text("💎 1 olmos → $"+rate,"currency:diamond").row().text("$"+rate+" → 💎 1 olmos","currency:dollar").row().text("⬅️ Do‘kon","currency:back");
 await c.answerCallbackQuery();
 await c.editMessageText("💱 VALYUTA ALMASHTIRISH\n\n💰 Dollar: $"+balanceText(w.dollars)+"\n💎 Olmos: "+balanceText(w.diamonds)+"\n\nJoriy kurs: 1 💎 = $"+rate+"\n\nAlmashtirish yo‘nalishini tanlang:",{reply_markup:kb});
});
bot.callbackQuery(/^currency:(diamond|dollar)$/,async c=>{
 const w=wallet(c.from.id),rate=Math.max(1,Math.floor(mafiaSettings.economy.diamond_to_dollar));
 if(c.match[1]==="diamond"){
  if(w.diamonds<1){await c.answerCallbackQuery({text:"Almashtirish uchun kamida 1 💎 kerak.",show_alert:true});return;}
  w.diamonds-=1;w.dollars+=rate;
 }else{
  if(w.dollars<rate){await c.answerCallbackQuery({text:"Almashtirish uchun $"+rate+" kerak.",show_alert:true});return;}
  w.dollars-=rate;w.diamonds+=1;
 }
 await c.answerCallbackQuery({text:"Valyuta muvaffaqiyatli almashtirildi!"});
 await c.editMessageText("✅ VALYUTA ALMASHTIRILDI\n\n💰 Dollar: $"+balanceText(w.dollars)+"\n💎 Olmos: "+balanceText(w.diamonds)+"\n📊 Kurs: 1 💎 = $"+rate,{reply_markup:new InlineKeyboard().text("💱 Yana almashtirish","currency:menu").row().text("👤 Profil","profile:refresh").text("🛍 Do‘kon","currency:back")});
});
bot.callbackQuery("currency:back",async c=>{
 const w=wallet(c.from.id),kb=new InlineKeyboard();
 for(const item of shopItems)kb.text(item.name+" — "+(item.currency==="dollars"?"$":"💎")+item.price,"shop:"+item.id).row();
 kb.text("💱 Valyuta almashtirish","currency:menu").row().text("👤 Profil","profile:refresh");
 await c.answerCallbackQuery();
 await c.editMessageText("🛍 LORDS CLUB DO‘KONI\n💰 $"+balanceText(w.dollars)+" | 💎 "+balanceText(w.diamonds)+"\n\nBuyumni tanlang:",{reply_markup:kb});
});
bot.callbackQuery(/^shop:([a-z0-9_]+)$/,async c=>{
 const item=shopItems.find(x=>x.id===c.match[1]),w=wallet(c.from.id);
 if(!item){await c.answerCallbackQuery({text:"Buyum topilmadi."});return;}
 const p=profile(c.from.id),balance=item.currency==="dollars"?w.dollars:w.diamonds;
 if(p.inventory.includes(item.name)){await c.answerCallbackQuery({text:"Bu buyum sizda bor."});return;}
 if(balance<item.price){await c.answerCallbackQuery({text:item.currency==="dollars"?"Dollar yetarli emas.":"Olmos yetarli emas.",show_alert:true});return;}
 if(item.currency==="dollars")w.dollars-=item.price;else w.diamonds-=item.price;
 p.inventory.push(item.name);
 if(item.id==="hero"){heroLevels.set(c.from.id,1);if(supabase){const {error}=await supabase.from("mafia_heroes").upsert({owner_id:c.from.id,hero_name:"Geroy",level:1},{onConflict:"owner_id"});if(error)console.error("Hero save failed:",error.message);}}
 const purchase:PurchaseRecord={buyerId:c.from.id,buyerName:c.from.first_name,username:c.from.username,itemId:item.id,itemName:item.name,price:item.currency==="dollars"?item.price:0,purchasedAt:new Date().toISOString(),chatId:c.callbackQuery.message?.chat.id??0};
 purchaseHistory.push(purchase);
 if(supabase&&item.currency==="dollars"){
  const {error}=await supabase.from("shop_purchases").insert({telegram_id:purchase.buyerId,display_name:purchase.buyerName,username:purchase.username??null,item_id:purchase.itemId,item_name:purchase.itemName,price_dollars:purchase.price,chat_id:purchase.chatId,purchased_at:purchase.purchasedAt});
  if(error)console.error("Purchase audit insert failed:",error.message);
 }
 await c.answerCallbackQuery({text:"Xarid qilindi!"});
 await c.editMessageText("✅ "+item.name+" inventaringizga qo‘shildi.\n💰 $"+balanceText(w.dollars)+" | 💎 "+balanceText(w.diamonds));
});
bot.command("sandiq",async c=>{
 const id=c.from!.id,now=Date.now(),vip=(vipUntil.get(id)||0)>now,last=chestLastOpened.get(id)||0;
 const kb=new InlineKeyboard().text("🎁 Super sandiq — 10 💎","chest:open").row().text("⭐️ VIP User — 45 💎","chest:vip");
 const vipText=vip?"Faol, "+Math.ceil(((vipUntil.get(id)||now)-now)/86400000)+" kun qoldi.":"Faol emas.";
 const cooldown=last+MONTH_MS-now;
 await c.reply("🎁 SANDIQLAR\n\n💰 Super sandiq — 10 💎. Ichida 10 ta raqam bor. Tanlangan raqam orqali 5 000 💵 dan 15 000 💵 gacha yutishingiz mumkin. Oddiy foydalanuvchi 30 kunda 1 marta ochadi.\n\n⭐️ VIP User — 45 💎. 30 kun davomida sandiqni cheksiz ochish imkoniyati. VIP davrida pullik xabarlar uchun pul yechilmaydi.\n\n⭐️ VIP holati: "+vipText+(vip?"":"\n"+(cooldown>0?"Keyingi ochish: "+Math.ceil(cooldown/86400000)+" kundan keyin.":"Sandiq ochishga tayyorsiz.")),{reply_markup:kb});
});
bot.callbackQuery("chest:vip",async c=>{
 const id=c.from.id,w=wallet(id),now=Date.now();
 if((vipUntil.get(id)||0)>now){await c.answerCallbackQuery({text:"VIP allaqachon faol.",show_alert:true});return;}
 if(w.diamonds<45){await c.answerCallbackQuery({text:"VIP uchun 45 💎 kerak.",show_alert:true});return;}
 w.diamonds-=45;vipUntil.set(id,now+MONTH_MS);
 await c.answerCallbackQuery({text:"VIP 30 kunga faollashtirildi!"});
 await c.editMessageText("⭐️ VIP USER FAOL!\n30 kun davomida sandiqni cheksiz ochishingiz mumkin.\n💎 Qoldiq: "+balanceText(w.diamonds));
});
bot.callbackQuery("chest:open",async c=>{
 const id=c.from.id,now=Date.now(),vip=(vipUntil.get(id)||0)>now,last=chestLastOpened.get(id)||0,w=wallet(id);
 if(chestPending.has(id)){await c.answerCallbackQuery({text:"Avval ochiq sandiqdagi raqamni tanlang."});return;}
 if(!vip&&now-last<MONTH_MS){await c.answerCallbackQuery({text:"Sandiqni 30 kunda 1 marta ochish mumkin.",show_alert:true});return;}
 if(w.diamonds<10){await c.answerCallbackQuery({text:"Sandiq uchun 10 💎 kerak.",show_alert:true});return;}
 w.diamonds-=10;if(!vip)chestLastOpened.set(id,now);chestPending.add(id);
 const kb=new InlineKeyboard();for(let n=1;n<=10;n++){kb.text(String(n),"chest:pick:"+n);if(n%5===0)kb.row();}
 await c.answerCallbackQuery({text:"Sandiq ochildi! Raqam tanlang."});
 await c.editMessageText("🎁 SUPER SANDIQ\nIchidagi 10 raqamdan bittasini tanlang:",{reply_markup:kb});
});
bot.callbackQuery(/^chest:pick:([1-9]|10)$/,async c=>{
 const id=c.from.id;if(!chestPending.has(id)){await c.answerCallbackQuery({text:"Bu sandiq allaqachon ochilgan."});return;}
 chestPending.delete(id);const number=Number(c.match[1]),prize=5000+Math.floor(Math.random()*10001);wallet(id).dollars+=prize;
 await c.answerCallbackQuery({text:"🎉 "+prize+" 💵 yutdingiz!"});
 await c.editMessageText("🎉 TABRIKLAYMIZ!\n🔢 Tanlangan raqam: "+number+"\n💰 Yutuq: "+prize+" 💵\nBalans: $"+balanceText(wallet(id).dollars));
});
bot.command("sozlamalar",async c=>{
 if(!await canAdmin(c.from!.id,c.chat.id)){await c.reply("⛔ Admin panel faqat guruh adminlari uchun.");return;}
 await c.reply("♛ LORDS CLUB — ADMIN PANEL\nBo‘limni tanlang:",{reply_markup:new InlineKeyboard().text("🛍 Xaridlar tarixi","admin:purchases:0").row().text("📊 Xaridlar statistikasi","admin:purchases:stats")});
});
bot.callbackQuery(/^admin:purchases:(\d+|stats)$/,async c=>{
 const chatId=c.callbackQuery.message!.chat.id;
 if(!await canAdmin(c.from.id,chatId)){await c.answerCallbackQuery({text:"Ruxsat yo‘q.",show_alert:true});return;}
 let all:PurchaseRecord[]=[...purchaseHistory];
 if(supabase){
  const {data,error}=await supabase.from("shop_purchases").select("telegram_id,display_name,username,item_id,item_name,price_dollars,chat_id,purchased_at").order("purchased_at",{ascending:false}).limit(1000);
  if(error)console.error("Purchase audit read failed:",error.message);
  else if(data)all=data.map((x:any)=>({buyerId:Number(x.telegram_id),buyerName:x.display_name,username:x.username??undefined,itemId:x.item_id,itemName:x.item_name,price:Number(x.price_dollars),chatId:Number(x.chat_id??0),purchasedAt:x.purchased_at}));
 }
 if(c.match[1]==="stats"){
  const total=all.length,amount=all.reduce((sum,x)=>sum+x.price,0),unique=new Set(all.map(x=>x.buyerId)).size;
  await c.answerCallbackQuery();
  await c.editMessageText("📊 XARIDLAR STATISTIKASI\n🧾 Jami xarid: "+total+"\n💰 Jami tushum: $"+amount+"\n👥 Xarid qilganlar: "+unique);
  return;
 }
 const page=Number(c.match[1]),size=10,rows=all.slice(page*size,(page+1)*size),pages=Math.max(1,Math.ceil(all.length/size));
 const body=rows.length?rows.map((x,i)=>(page*size+i+1)+". "+safe(x.buyerName)+(x.username?" (@"+safe(x.username)+")":"")+"\n🆔 "+x.buyerId+"\n🛒 "+safe(x.itemName)+" — $"+x.price+"\n🕒 "+new Date(x.purchasedAt).toLocaleString("uz-UZ",{timeZone:"Asia/Tashkent"})+" (Toshkent)").join("\n\n"):"Hozircha xaridlar yo‘q.";
 const kb=new InlineKeyboard();if(page>0)kb.text("⬅️ Oldingi","admin:purchases:"+(page-1));if((page+1)*size<all.length)kb.text("Keyingi ➡️","admin:purchases:"+(page+1));kb.row().text("📊 Statistika","admin:purchases:stats");
 await c.answerCallbackQuery();
 await c.editMessageText("🛍 XARIDLAR TARIXI\nSahifa "+(page+1)+"/"+pages+"\n\n"+body,{reply_markup:kb});
});
bot.command("givawey",async c=>{
 if(c.chat.type==="private"){await c.reply("Giveaway guruhda ochiladi.");return;}
 const prize=(c.match?.trim()||"").slice(0,120);
 if(!prize){await c.reply("Foydalanish: /givawey <sovrin>");return;}
 const id=String(Date.now())+"_"+c.from!.id,g:Giveaway={id,chat:c.chat.id,creator:c.from!.id,prize,participants:new Set(),active:true};
 giveaways.set(id,g);
 const sent=await c.reply("🎁 LORDS CLUB GIVEAWAY\n🏆 Sovrin: "+safe(prize)+"\n👥 Qatnashchilar: 0",{reply_markup:new InlineKeyboard().text("🎉 Qatnashish","gw_join:"+id)});
 g.messageId=sent.message_id;
});
bot.callbackQuery(/^gw_join:(.+)$/,async c=>{
 const g=giveaways.get(c.match[1]!);
 if(!g||!g.active){await c.answerCallbackQuery({text:"Giveaway yakunlangan."});return;}
 g.participants.add(c.from.id);await c.answerCallbackQuery({text:"Qatnashdingiz!"});
 try{await c.editMessageText("🎁 LORDS CLUB GIVEAWAY\n🏆 "+safe(g.prize)+"\n👥 Qatnashchilar: "+g.participants.size,{reply_markup:new InlineKeyboard().text("🎉 Qatnashish","gw_join:"+g.id)});}catch{}
});
bot.command("endgivawey",async c=>{
 const g=[...giveaways.values()].filter(x=>x.chat===c.chat.id&&x.active&&x.creator===c.from!.id).at(-1);
 if(!g){await c.reply("Faol giveaway topilmadi.");return;}
 g.active=false;const ids=[...g.participants];
 if(!ids.length){await c.reply("🎁 Giveaway yakunlandi, qatnashchilar bo‘lmadi.");return;}
 const winner=ids[Math.floor(Math.random()*ids.length)]!,user=await bot.api.getChat(winner).catch(()=>null);
 const name=user&&"first_name" in user?(user.first_name||String(winner)):String(winner);
 await c.reply("🏆 GIVEAWAY YAKUNLANDI\n🎁 "+safe(g.prize)+"\n🥇 G‘olib: "+safe(name));
});
const adminSessions=new Map<string,number>();
const ADMIN_SESSION_MS=8*60*60*1000;
const loginHtml="<!doctype html><html lang=\"uz\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>LORDS CLUB — Kirish</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(ellipse at top,#123323,#070b09 65%);color:#edf5ef;font:16px system-ui}.box{width:min(360px,calc(100% - 40px));padding:28px;border:1px solid #294333;border-radius:20px;background:#101814}h2{margin:0 0 8px}p{color:#91a49a;font-size:13px}input,button{width:100%;box-sizing:border-box;padding:13px;border-radius:10px;margin-top:12px}input{background:#080e0b;color:white;border:1px solid #35513f}button{background:#123b2a;color:#eafff4;border:1px solid #246746;font-weight:800}#err{color:#ff9b8e}</style><div class=\"box\"><h2>♛ LORDS CLUB</h2><p>Super Admin paneliga kirish</p><form method=\"post\" action=\"/admin/login\"><input name=\"password\" type=\"password\" placeholder=\"Admin paroli\" required autofocus><button>Kirish</button></form><p id=\"err\"></p></div></html>";
function sessionToken(req:any):string{const raw=String(req.headers.cookie||"");const m=raw.match(/(?:^|;\\s*)lords_admin=([a-f0-9]{64})(?:;|$)/);return m?.[1]||"";}
function adminAuthorized(req:any):boolean{const token=sessionToken(req),expires=adminSessions.get(token);if(!token||!expires)return false;if(expires<Date.now()){adminSessions.delete(token);return false;}return true;}
function requireAdmin(req:any,res:any):boolean{if(adminAuthorized(req))return true;res.writeHead(302,{location:"/admin/login","cache-control":"no-store"});res.end();return false;}
const server=createServer(async(req,res)=>{

 const pathname=String(req.url||"").split("?")[0]||"";
 const sendJson=(status:number,data:any)=>{res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});res.end(JSON.stringify(data));};
 const readJson=async()=>{let raw="";for await(const chunk of req)raw+=chunk.toString();if(raw.length>12_000_000)throw new Error("So‘rov hajmi juda katta.");return JSON.parse(raw||"{}");};
 const miniUser=()=>{
  const raw=String(req.headers["x-telegram-init-data"]||"");if(!raw||!env.BOT_TOKEN)return null;
  const params=new URLSearchParams(raw),hash=params.get("hash");if(!hash)return null;
  const fields=[...params.entries()].filter(([k])=>k!=="hash").sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+"="+v).join("\n");
  const secret=createHmac("sha256","WebAppData").update(env.BOT_TOKEN).digest();
  const check=createHmac("sha256",secret).update(fields).digest("hex");
  if(check.length!==hash.length||!timingSafeEqual(Buffer.from(check),Buffer.from(hash)))return null;
  const authDate=Number(params.get("auth_date")||0);if(!authDate||Date.now()/1000-authDate>86400)return null;
  try{const u=JSON.parse(params.get("user")||"{}");return Number.isSafeInteger(u.id)&&u.id>0?{id:Number(u.id),name:String(u.first_name||"Foydalanuvchi").slice(0,80)}:null;}catch{return null;}
 };
 if(pathname.startsWith("/miniapp/api/")){
  if(!supabase){sendJson(503,{error:"Baza ulanmagan."});return;}
  const user=miniUser();if(!user){sendJson(401,{error:"Telegram orqali qayta oching."});return;}
  try{
   const route=pathname.slice("/miniapp/api/".length);
   if(req.method==="GET"&&route==="profile"){
    const [{data:w,error:we},{data:h,error:he},{data:l,error:le}]=await Promise.all([
     supabase!.from("mafia_wallets").select("dollars,diamonds").eq("user_id",user.id).maybeSingle(),
     supabase!.from("mafia_heroes").select("hero_name,level").eq("owner_id",user.id).maybeSingle(),
     supabase!.from("lc_like_rewards").select("total_likes,redeemed_likes").eq("user_id",user.id).maybeSingle()
    ]);
    if(we||he||le)throw new Error("Profil ma’lumotlarini yuklab bo‘lmadi.");
    const likes=Math.max(0,Number(l?.total_likes||0)-Number(l?.redeemed_likes||0));
    sendJson(200,{id:user.id,name:user.name,dollars:user.id===OWNER_ID?9999999999:Number(w?.dollars||0),diamonds:user.id===OWNER_ID?9999999999:Number(w?.diamonds||0),availableLikes:likes,heroName:h?.hero_name||"Geroy",heroLevel:Number(h?.level||1),heroLimit:({1:"0",2:"1",3:"3",4:"5",5:"Cheksiz"} as any)[Number(h?.level||1)]||"0"});return;
   }
   if(req.method==="GET"&&route==="shop"){
    const {data,error}=await supabase!.from("mafia_shop_items").select("id,name,description,price,currency").eq("enabled",true).order("sort_order");
    if(error)throw error;sendJson(200,{items:data||[]});return;
   }
   if(req.method==="GET"&&route==="stories"){
    const {data,error}=await supabase!.from("lc_stories").select("id,user_id,display_name,media_url,caption,created_at").gt("expires_at",new Date().toISOString()).order("created_at",{ascending:false}).limit(50);
    if(error)throw error;
    const items=await Promise.all((data||[]).map(async(row:any)=>{
     const [{count},{data:liked},{data:comments}]=await Promise.all([
      supabase!.from("lc_story_likes").select("*",{count:"exact",head:true}).eq("story_id",row.id),
      supabase!.from("lc_story_likes").select("story_id").eq("story_id",row.id).eq("user_id",user.id).maybeSingle(),
      supabase!.from("lc_story_comments").select("id,display_name,body,created_at").eq("story_id",row.id).order("created_at",{ascending:true}).limit(20)
     ]);
     return {id:row.id,name:row.display_name,caption:row.caption,mediaUrl:row.media_url,createdAt:row.created_at,likes:count||0,liked:!!liked,comments:comments||[]};
    }));
    sendJson(200,{items});return;
   }
   if(req.method==="POST"&&route==="story"){
    const body=await readJson(),caption=String(body.caption||"").slice(0,240);
    let mediaUrl:string|null=null;
    if(body.mediaBase64){
     const mime=String(body.mimeType||"");if(!["image/jpeg","image/png","image/webp","video/mp4","video/webm"].includes(mime))throw new Error("Faqat JPG, PNG, WEBP yoki MP4/WEBM yuklang.");
     const data=Buffer.from(String(body.mediaBase64).replace(/^data:[^,]+,/, ""),"base64");
     if(!data.length||data.length>8*1024*1024)throw new Error("Fayl 8 MB dan kichik bo‘lishi kerak.");
     const ext=({ "image/jpeg":"jpg","image/png":"png","image/webp":"webp","video/mp4":"mp4","video/webm":"webm"} as any)[mime];
     const path=user.id+"/"+Date.now()+"-"+randomBytes(5).toString("hex")+"."+ext;
     const {error:up}=await supabase.storage.from("lc-stories").upload(path,data,{contentType:mime,upsert:false});
     if(up)throw new Error("Media yuklanmadi: "+up.message);
     mediaUrl=supabase.storage.from("lc-stories").getPublicUrl(path).data.publicUrl;
    }
    if(!caption&&!mediaUrl)throw new Error("Matn yoki rasm/video tanlang.");
    const {error}=await supabase!.from("lc_stories").insert({user_id:user.id,display_name:user.name,media_url:mediaUrl,caption});
    if(error)throw error;sendJson(200,{ok:true});return;
   }
   if(req.method==="POST"&&route==="story-like"){
    const body=await readJson(),storyId=String(body.storyId||"");
    const {data:story,error:se}=await supabase!.from("lc_stories").select("user_id").eq("id",storyId).maybeSingle();
    if(se||!story)throw new Error("Story topilmadi.");if(Number(story.user_id)===user.id)throw new Error("O‘zingizning storyingizga like qo‘ya olmaysiz.");
    const {data:existing}=await supabase!.from("lc_story_likes").select("story_id").eq("story_id",storyId).eq("user_id",user.id).maybeSingle();
    if(existing){const {error}=await supabase!.from("lc_story_likes").delete().eq("story_id",storyId).eq("user_id",user.id);if(error)throw error;}
    else {const {error}=await supabase!.from("lc_story_likes").insert({story_id:storyId,user_id:user.id});if(error)throw error;}
    sendJson(200,{ok:true});return;
   }
   if(req.method==="POST"&&route==="story-comment"){
    const body=await readJson(),storyId=String(body.storyId||""),comment=String(body.comment||"").trim().slice(0,500);
    if(!comment)throw new Error("Izoh bo‘sh bo‘lmasin.");
    const {data:story}=await supabase!.from("lc_stories").select("id").eq("id",storyId).maybeSingle();if(!story)throw new Error("Story topilmadi.");
    const {error}=await supabase!.from("lc_story_comments").insert({story_id:storyId,user_id:user.id,display_name:user.name,body:comment});
    if(error)throw error;sendJson(200,{ok:true});return;
   }
   if(req.method==="POST"&&route==="redeem"){
    const {data,error}=await supabase.rpc("lc_redeem_likes",{p_user_id:user.id});
    if(error)throw error;if(data?.ok){const {data:w}=await supabase!.from("mafia_wallets").select("dollars,diamonds").eq("user_id",user.id).maybeSingle();if(w)wallets.set(user.id,{dollars:Number(w.dollars),diamonds:Number(w.diamonds)});}
    sendJson(200,data||{ok:false,message:"Almashtirish amalga oshmadi."});return;
   }
   sendJson(404,{error:"API yo‘li topilmadi."});return;
  }catch(e){console.error("Mini App API error:",(e as Error).message);sendJson(400,{error:(e as Error).message||"So‘rov bajarilmadi."});return;}
 }

 if(pathname==="/miniapp"||pathname==="/miniapp/"){res.writeHead(200,{"content-type":"text/html; charset=utf-8","cache-control":"no-store"});res.end(miniAppHtml);return;}
 if(pathname==="/health"){res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({ok:true,uptime:Math.floor((Date.now()-started)/1000),games:games.size}));return;}
 if(pathname==="/admin/login"&&req.method==="GET"){res.writeHead(200,{"content-type":"text/html; charset=utf-8","cache-control":"no-store"});res.end(loginHtml);return;}
 if(pathname==="/admin/login"&&req.method==="POST"){
  let body="";for await(const chunk of req)body+=chunk.toString();const params=new URLSearchParams(body);const supplied=Buffer.from(params.get("password")||""),expected=Buffer.from(env.ADMIN_PANEL_PASSWORD||"");
  if(!expected.length||supplied.length!==expected.length||!timingSafeEqual(supplied,expected)){res.writeHead(401,{"content-type":"text/html; charset=utf-8","cache-control":"no-store"});res.end(loginHtml.replace("</div></html>","<p>Parol noto‘g‘ri. Qayta urinib ko‘ring.</p></div></html>"));return;}
  const token=randomBytes(32).toString("hex");adminSessions.set(token,Date.now()+ADMIN_SESSION_MS);res.writeHead(303,{location:"/admin", "set-cookie":"lords_admin="+token+"; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800","cache-control":"no-store"});res.end();return;
 }
 if(pathname==="/admin/logout"){const token=sessionToken(req);adminSessions.delete(token);res.writeHead(303,{location:"/admin/login","set-cookie":"lords_admin=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0"});res.end();return;}
 if(pathname==="/admin"||pathname==="/admin/"){if(!requireAdmin(req,res))return;res.writeHead(200,{"content-type":"text/html; charset=utf-8","cache-control":"no-store"});res.end(adminHtml);return;}

 if(pathname==="/admin/api/config"&&req.method==="GET"){
  if(!requireAdmin(req,res))return;
  const {data:settings,error:se}=supabase?await supabase.from("mafia_app_settings").select("key,value"):({data:[],error:null} as any);
  const {data:items,error:ie}=supabase?await supabase.from("mafia_shop_items").select("id,name,description,price,currency,enabled").order("sort_order"):({data:shopItems,error:null} as any);
  if(se||ie){res.writeHead(500,{"content-type":"application/json"});res.end(JSON.stringify({error:"Supabase ma’lumotlarini o‘qib bo‘lmadi."}));return;}
  const out={game:mafiaSettings.game,economy:mafiaSettings.economy,items:items||shopItems};
  res.writeHead(200,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});res.end(JSON.stringify(out));return;
 }
 if(pathname==="/admin/api/config"&&req.method==="POST"){
  if(!requireAdmin(req,res))return;
  if(!supabase){res.writeHead(503,{"content-type":"application/json"});res.end(JSON.stringify({error:"Supabase ulanmagan."}));return;}
  let raw="";for await(const chunk of req)raw+=chunk.toString();
  try{
   const body=JSON.parse(raw||"{}");
   const valid=(v:any,min:number,max:number)=>Number.isFinite(Number(v))&&Number(v)>=min&&Number(v)<=max;
   if(!body.game||!valid(body.game.day_seconds,30,3600)||!valid(body.game.night_seconds,30,3600)||!valid(body.game.vote_seconds,10,600)||!valid(body.game.trial_seconds,5,300)||!valid(body.game.lobby_max_players,4,100)||!body.economy||!valid(body.economy.diamond_to_dollar,1,1000000)||!valid(body.economy.channel_reward_multiplier,1,5)||!Array.isArray(body.items))throw new Error("Sozlamalar qiymati noto‘g‘ri.");
   const items=body.items.map((x:any,i:number)=>{if(!/^[a-z0-9_]{2,40}$/.test(String(x.id))||!String(x.name||"").trim()||!valid(x.price,0,100000000)||!["dollars","diamonds"].includes(x.currency))throw new Error("Do‘kon mahsuloti ma’lumotlari noto‘g‘ri.");return {id:String(x.id),name:String(x.name).slice(0,80),description:String(x.description||"").slice(0,300),price:Number(x.price),currency:x.currency,enabled:x.enabled!==false,sort_order:i};});
   const {error:e1}=await supabase.from("mafia_app_settings").upsert([{key:"game",value:body.game,updated_at:new Date().toISOString()},{key:"economy",value:body.economy,updated_at:new Date().toISOString()}]);
   if(e1)throw e1;
   const {error:e2}=await supabase.from("mafia_shop_items").upsert(items);
   if(e2)throw e2;
   const ids=items.map((x:any)=>x.id);
   if(ids.length){const {error:e3}=await supabase.from("mafia_shop_items").delete().not("id","in","("+ids.map((x:string)=>'"'+x+'"').join(",")+")");if(e3)throw e3;}
   else {const {error:e3}=await supabase.from("mafia_shop_items").delete().neq("id","");if(e3)throw e3;}
   Object.assign(mafiaSettings.game,body.game);Object.assign(mafiaSettings.economy,body.economy);
   shopItems=items.filter((x:any)=>x.enabled).map((x:any)=>({id:x.id,name:x.name,description:x.description,price:x.price,currency:x.currency}));
   res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({ok:true}));return;
  }catch(e){res.writeHead(400,{"content-type":"application/json"});res.end(JSON.stringify({error:(e as Error).message||"Saqlashda xatolik"}));return;}
 }
 if(pathname==="/admin/api/connected-chats"&&req.method==="GET"){
  if(!requireAdmin(req,res))return;
  if(!supabase){sendJson(503,{error:"Supabase ulanmagan."});return;}
  const {data,error}=await supabase.from("mafia_connected_chats").select("chat_id,chat_type,title,username,status,updated_at").eq("status","active").order("updated_at",{ascending:false}).limit(1000);
  if(error){sendJson(500,{error:"Ulangan chatlarni yuklab bo‘lmadi."});return;}
  sendJson(200,{chats:data||[]});return;
 }
 if(pathname==="/admin/api/broadcast"&&req.method==="POST"){
  if(!requireAdmin(req,res))return;
  if(!supabase){sendJson(503,{error:"Supabase ulanmagan."});return;}
  try{
   const body=await readJson(),message=String(body.message||"").trim();
   if(!message||message.length>4096)throw new Error("Xabar 1–4096 belgi bo‘lishi kerak.");
   const photoUrl=String(body.photo_url||"").trim(),buttonText=String(body.button_text||"").trim().slice(0,64),buttonUrl=String(body.button_url||"").trim();
   if(photoUrl){let u:URL;try{u=new URL(photoUrl);}catch{throw new Error("Rasm URL noto‘g‘ri.");}if(u.protocol!=="https:")throw new Error("Rasm havolasi HTTPS bo‘lishi kerak.");if(message.length>1024)throw new Error("Rasm bilan yuboriladigan matn 1024 belgidan oshmasin.");}
   if(Boolean(buttonText)!==Boolean(buttonUrl))throw new Error("Tugma nomi va havolasini ikkalasini ham kiriting.");
   if(buttonUrl){let u:URL;try{u=new URL(buttonUrl);}catch{throw new Error("Tugma havolasi noto‘g‘ri.");}if(u.protocol!=="https:")throw new Error("Tugma havolasi HTTPS bo‘lishi kerak.");}
   const markup=buttonText?new InlineKeyboard().url(buttonText,buttonUrl):undefined;
   const selected=Array.isArray(body.chat_ids)?body.chat_ids.map((x:any)=>Number(x)).filter((x:number)=>Number.isSafeInteger(x)):[];
   if(!selected.length)throw new Error("Kamida bitta chatni tanlang.");
   let query=supabase.from("mafia_connected_chats").select("chat_id,title,status").eq("status","active");
   if(selected.length)query=query.in("chat_id",selected);
   const {data:targets,error}=await query;
   if(error)throw error;
   if(!targets?.length)throw new Error("Yuborish uchun faol guruh yoki kanal topilmadi.");
   let sent=0,failed=0;const failures:any[]=[];
   for(const target of targets){
    try{if(photoUrl)await bot.api.sendPhoto(Number(target.chat_id),photoUrl,{caption:message,reply_markup:markup});else await bot.api.sendMessage(Number(target.chat_id),message,{reply_markup:markup});sent++;}
    catch(e){failed++;const detail=String((e as Error).message||e).slice(0,220);failures.push({title:target.title,chat_id:target.chat_id,error:detail});
     if(/chat not found|bot was kicked|not enough rights|have no rights|forbidden/i.test(detail)){
      await supabase.from("mafia_connected_chats").update({status:"needs_attention",updated_at:new Date().toISOString()}).eq("chat_id",target.chat_id);
     }
    }
    await new Promise(resolve=>setTimeout(resolve,45));
   }
   sendJson(200,{ok:true,total:targets.length,sent,failed,failures:failures.slice(0,30)});return;
  }catch(e){sendJson(400,{error:(e as Error).message||"Xabar tarqatilmadi."});return;}
 }
 if(pathname==="/admin/api/channels"&&req.method==="GET"){
  if(!requireAdmin(req,res))return;
  const {data,error}=supabase?await supabase.from("mafia_required_channels").select("id,chat_id,title,invite_url,enabled,reward_multiplier").order("id"):({data:[],error:null} as any);
  if(error){res.writeHead(500,{"content-type":"application/json"});res.end(JSON.stringify({error:"Kanallarni yuklab bo‘lmadi."}));return;}
  res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({channels:data||[]}));return;
 }
 if(pathname==="/admin/api/channels"&&req.method==="POST"){
  if(!requireAdmin(req,res))return;
  if(!supabase){res.writeHead(503,{"content-type":"application/json"});res.end(JSON.stringify({error:"Supabase ulanmagan."}));return;}
  let raw="";for await(const chunk of req)raw+=chunk.toString();
  try{const body=JSON.parse(raw||"{}");if(!Array.isArray(body.channels))throw new Error("Kanallar ro‘yxati noto‘g‘ri.");
   const rows=body.channels.map((x:any)=>{if(!String(x.chat_id||"").trim()||!String(x.title||"").trim()||!/^https:\/\//.test(String(x.invite_url||""))||!Number.isFinite(Number(x.reward_multiplier))||Number(x.reward_multiplier)<1||Number(x.reward_multiplier)>5)throw new Error("Kanal ma’lumotlarini tekshiring.");return {chat_id:String(x.chat_id).trim(),title:String(x.title).slice(0,100),invite_url:String(x.invite_url).slice(0,500),enabled:x.enabled!==false,reward_multiplier:Number(x.reward_multiplier)};});
   const {error:del}=await supabase.from("mafia_required_channels").delete().neq("id",0);if(del)throw del;
   if(rows.length){const {error:ins}=await supabase.from("mafia_required_channels").insert(rows);if(ins)throw ins;}
   res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({ok:true}));return;
  }catch(e){res.writeHead(400,{"content-type":"application/json"});res.end(JSON.stringify({error:(e as Error).message||"Saqlashda xatolik"}));return;}
 }
 if(pathname==="/admin/api"){
  if(!requireAdmin(req,res))return;
  let purchases:PurchaseRecord[]=[...purchaseHistory];
  if(supabase){const {data,error}=await supabase.from("shop_purchases").select("telegram_id,display_name,username,item_name,price_dollars,purchased_at").order("purchased_at",{ascending:false}).limit(100);if(error)console.error("Admin panel purchase load failed:",error.message);else if(data)purchases=data.map((x:any)=>({buyerId:Number(x.telegram_id),buyerName:String(x.display_name),username:x.username??undefined,itemId:"",itemName:String(x.item_name),price:Number(x.price_dollars),chatId:0,purchasedAt:String(x.purchased_at)}));}
  const active=[...games.values()].map(g=>({chatId:g.chat,phase:g.phase,day:g.day,players:g.players.size,alive:[...g.players.values()].filter(p=>p.alive).length}));
  let transactions:any[]=[];if(supabase){const {data,error}=await supabase.from("mafia_money_transactions").select("sender_name,recipient_name,amount,fee,comment,created_at").order("created_at",{ascending:false}).limit(100);if(error)console.error("Money transactions load failed:",error.message);else transactions=data||[];}
  res.writeHead(200,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});res.end(JSON.stringify({uptime:Math.floor((Date.now()-started)/1000),activeGames:active,purchaseCount:purchases.length,totalRevenue:purchases.reduce((s,p)=>s+p.price,0),purchases,transactions}));return;
 }
 if(req.url==="/telegram/"+env.WEBHOOK_SECRET&&req.method==="POST"){try{await webhookCallback(bot,"http",{secretToken:env.WEBHOOK_SECRET})(req,res);}catch(e){console.error(e);if(!res.headersSent){res.writeHead(500);res.end("error");}}return;}
 res.writeHead(404);res.end("not found");
});
server.listen(env.PORT,"0.0.0.0",async()=>{console.log("LORDS CLUB listening "+env.PORT);await loadAdminConfig();if(supabase){const {data:heroes,error}=await supabase.from("mafia_heroes").select("owner_id,level,hero_name");if(!error)for(const h of heroes||[]){heroLevels.set(Number(h.owner_id),Number(h.level));if(h.hero_name)heroNames.set(Number(h.owner_id),String(h.hero_name));}else console.error("Hero load failed:",error.message);}await bot.api.setMyDescription("LORDS CLUB MAFIA — Telegramdagi premium Mafia olami! Do‘kon, profil, valyuta almashtirish, Geroy, VIP va sovrinlar. Guruhda /game yozib o‘yinni boshlang.");await bot.api.setMyShortDescription("♛ Mafia o‘yini • Do‘kon • Profil • Dollar va olmos almashinuvi");await bot.api.setMyCommands([{command:"start",description:"Botni ishga tushirish"},{command:"ulash",description:"Guruhni xabarlar ro‘yxatiga qo‘shish"},{command:"game",description:"O‘yinni boshlash uchun lobby"},{command:"startgame",description:"O‘yinni boshlash"},{command:"profil",description:"Profil va balans"},{command:"dokon",description:"O‘yin do‘koni"},{command:"geroy",description:"Geroy darajasi va sozlamalari"},{command:"geroyism",description:"2-darajali Geroyga ism qo‘yish"},{command:"auksion",description:"Olmos auksioni: /auksion soni"},{command:"gauksion",description:"Geroyingizni auksionga qo‘yish"},{command:"sandiq",description:"Super sandiq va VIP"},{command:"money",description:"Dollar balansi"},{command:"give",description:"Olmos yuborish"},{command:"allpara",description:"Guruhdagi barcha para juftliklari"},{command:"parahistory",description:"Shaxsiy para tarixi"},{command:"gpremium",description:"Guruhni premium qilish"},{command:"para",description:"Para so‘rovi"},{command:"mypara",description:"Para juftingiz"},{command:"dpara",description:"Parani bekor qilish"},{command:"help",description:"Buyruqlar ro‘yxati"}]);await bot.api.setChatMenuButton({menu_button:{type:"web_app",text:"LORDS CLUB",web_app:{url:new URL("/miniapp",env.PUBLIC_URL||"https://lords-mafia-bot.onrender.com").toString()}}});if(env.BOT_TOKEN && env.PUBLIC_URL)await bot.api.setWebhook(new URL("/telegram/"+env.WEBHOOK_SECRET,env.PUBLIC_URL).toString(),{secret_token:env.WEBHOOK_SECRET,allowed_updates:["message","callback_query","my_chat_member"]});});
process.once("SIGINT",()=>{for(const g of games.values())clear(g);server.close();bot.stop();});
process.once("SIGTERM",()=>{for(const g of games.values())clear(g);server.close();bot.stop();});