import "dotenv/config";
import { Bot, InlineKeyboard, webhookCallback } from "grammy";
import { createServer } from "node:http";
import { env } from "./lib/env.js";
import { shuffledRoles } from "./game/roles.js";
import { tallyVotes } from "./game/voting.js";
import { rewardForResult } from "./game/economy.js";

type P = { id:number; name:string; alive:boolean; role?:any };
type G = { chat:number; owner:number; phase:string; day:number; players:Map<number,P>; votes:Map<number,number>; trial:Map<number,boolean>; actions:Map<number,number>; timer?:ReturnType<typeof setTimeout>; target?:number };
const games = new Map<number,G>();
const wallets = new Map<number,{dollars:number;diamonds:number}>();
type ParaRequest = { from:number; to:number; chat:number; messageId:number; fromName:string; toName:string };
type ParaPair = { a:number; b:number; chat:number; aName:string; bName:string };
const paraRequests = new Map<number,ParaRequest>();
const paraByUser = new Map<number,ParaPair>();
const profiles = new Map<number,{games:number;wins:number;losses:number;inventory:string[]}>();
type Giveaway = { id:string; chat:number; creator:number; prize:string; participants:Set<number>; messageId?:number; active:boolean };
const giveaways = new Map<string,Giveaway>();
const shopItems = [
  { id:"mask", name:"🎭 Sirli niqob", price:150, description:"Profil uchun bezak" },
  { id:"shield", name:"🛡 Himoya", price:300, description:"O‘yin do‘koni buyumi" },
  { id:"sword", name:"⚔️ Qilich", price:500, description:"Inventar uchun maxsus buyum" },
  { id:"crown", name:"👑 Toj", price:1000, description:"Premium profil bezagi" }
];
const admins = new Set((env.ADMIN_TELEGRAM_IDS||"").split(",").map(Number).filter(Boolean));
const bot = new Bot(env.BOT_TOKEN);
type ParaRequest = { from:number; to:number; chat:number; fromName:string; toName:string };
const paraByUser = new Map<number,number>();
const paraRequests = new Map<string,ParaRequest>();
const profiles = new Map<number,{games:number;wins:number;losses:number;inventory:string[]}>();
type Giveaway = { id:string; chat:number; owner:number; prize:string; entrants:Set<number>; active:boolean };
const giveaways = new Map<string,Giveaway>();
const profileOf = (id:number) => { if(!profiles.has(id)) profiles.set(id,{games:0,wins:0,losses:0,inventory:[]}); return profiles.get(id)!; };
const display = (u:{first_name:string;username?:string}) => safe(u.first_name) + (u.username ? " (@" + safe(u.username) + ")" : "");

const started = Date.now();
const wallet = (id:number) => { if(!wallets.has(id)) wallets.set(id,{dollars:0,diamonds:0}); return wallets.get(id)!; };
const safe = (s:string) => s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
const alive = (g:G) => [...g.players.values()].filter(p=>p.alive);
const clear = (g:G) => { if(g.timer) clearTimeout(g.timer); g.timer=undefined; };
const admin = (id:number,g:G) => admins.has(id)||g.owner===id;
const targets = (g:G,tag:string,exclude?:number) => { const kb=new InlineKeyboard(); let i=0; for(const p of alive(g)){if(p.id===exclude)continue;kb.text(p.name.slice(0,22),tag+":"+p.id);if(++i%2===0)kb.row();}return kb; };
async function end(g:G,team:string){clear(g);g.phase="finished";const win=alive(g).filter(p=>team==="draw"||p.role?.team===team);for(const p of g.players.values())wallet(p.id).dollars+=rewardForResult(win.some(x=>x.id===p.id),false);await bot.api.sendMessage(g.chat,"🏁 O‘YIN TUGADI\nG‘olib tomon: "+team+"\nG‘oliblar $10, qolganlar $5 oldi.");games.delete(g.chat);}
async function check(g:G){const ps=alive(g),m=ps.filter(p=>p.role?.team==="mafia").length,t=ps.filter(p=>p.role?.team==="town").length;if(m===0&&t){await end(g,"town");return true;}if(m>=t&&m){await end(g,"mafia");return true;}if(ps.length<=1){await end(g,"solo");return true;}return false;}
function later(g:G,ms:number,fn:()=>Promise<void>){clear(g);g.timer=setTimeout(()=>{void fn().catch(console.error);},ms);}
async function night(g:G){g.phase="night";g.actions.clear();await bot.api.sendMessage(g.chat,"🌙 KECHA. Faol rollar shaxsiy xabardagi nishonni tanlaydi. 2 daqiqa.");for(const p of alive(g)){if(p.role?.action){try{const kb=targets(g,"act",p.id);await bot.api.sendMessage(p.id,"🌙 "+p.role.name+" — nishonni tanlang:",{reply_markup:kb});}catch{}}}later(g,120000,async()=>{const dead:number[]=[];for(const [actor,target] of g.actions){const a=g.players.get(actor);if(a?.role?.team==="mafia"||["kill","shoot","mafia_kill"].includes(a?.role?.action||""))dead.push(target);}for(const id of new Set(dead)){const p=g.players.get(id);if(p?.alive){p.alive=false;await bot.api.sendMessage(g.chat,"☠️ Tongda "+safe(p.name)+" halok bo‘ldi. Roli: "+p.role?.name);}}if(!(await check(g))){g.day++;await day(g);}});}
async function day(g:G){g.phase="day";await bot.api.sendMessage(g.chat,"☀️ "+g.day+"-KUN. Muhokama uchun 2 daqiqa 30 soniya.");later(g,150000,async()=>{g.phase="vote";g.votes.clear();await bot.api.sendMessage(g.chat,"🗳 Kimni chiqaramiz? 30 soniya.",{reply_markup:targets(g,"vote")});later(g,30000,async()=>{const r=tallyVotes([...g.votes].map(([voterId,targetId])=>({voterId,targetId})));if(!r.winnerId||r.tied){await bot.api.sendMessage(g.chat,"⚖️ Ovoz teng. Hech kim chiqarilmadi.");await night(g);return;}g.target=r.winnerId;g.phase="trial";g.trial.clear();await bot.api.sendMessage(g.chat,"⚖️ "+safe(g.players.get(g.target)!.name)+" osilsinmi? 15 soniya.",{reply_markup:new InlineKeyboard().text("👍 Ha","trial:y").text("👎 Yo‘q","trial:n")});later(g,15000,async()=>{const yes=[...g.trial.values()].filter(Boolean).length,no=[...g.trial.values()].filter(x=>!x).length;const p=g.players.get(g.target!);if(yes>no&&p){p.alive=false;await bot.api.sendMessage(g.chat,"☠️ "+safe(p.name)+" osildi. Roli: "+p.role?.name);}else await bot.api.sendMessage(g.chat,"🕊 Hech kim osilmadi.");if(!(await check(g)))await night(g);});});});}
async function begin(g:G){const ps=alive(g);if(ps.length<4)throw Error("Kamida 4 o‘yinchi kerak.");const rs=shuffledRoles(ps.length);ps.forEach((p,i)=>p.role=rs[i]);g.day=1;for(const p of ps){try{const mafia=p.role.team==="mafia"?ps.filter(x=>x.role?.team==="mafia"&&x.id!==p.id).map(x=>x.name).join(", "):"";await bot.api.sendMessage(p.id,"♛ LORDS CLUB MAFIA\nRolingiz: "+p.role.name+"\n"+p.role.description+(mafia?"\nMafia sheriklari: "+mafia:""));}catch{}}await day(g);}
bot.command("start",async c=>{const arg=c.match?.trim()||"";if(c.chat.type==="private"&&arg.startsWith("join_")){const id=Number(arg.slice(5)),g=games.get(id);if(!g||g.phase!=="lobby"){await c.reply("Lobby faol emas.");return;}const u=c.from!;if(!g.players.has(u.id)){g.players.set(u.id,{id:u.id,name:u.first_name,alive:true});}await c.reply("✅ O‘yinga qo‘shildingiz. Guruhga qaytib turing.");await bot.api.sendMessage(id,"➕ "+safe(u.first_name)+" qo‘shildi. "+g.players.size+"/40");return;}await c.reply("♛ LORDS CLUB MAFIA\nGuruhda /game yozib lobby oching. Avval botga /start yuboring.");});
bot.command("help",c=>c.reply("/game — lobby\n/startgame — boshlash\n/money — balans\n/money <summa> — reply orqali dollar\n/give <summa> — reply orqali olmos\n/sozlamalar — admin"));
bot.command("game",async c=>{if(c.chat.type==="private"){await c.reply("Guruhda ishlating.");return;}const old=games.get(c.chat.id);if(old){clear(old);games.delete(c.chat.id);}const g:G={chat:c.chat.id,owner:c.from!.id,phase:"lobby",day:0,players:new Map(),votes:new Map(),trial:new Map(),actions:new Map()};games.set(g.chat,g);const me=await bot.api.getMe();await c.reply("♛ LORDS CLUB MAFIA\n🚪 RO‘YXATGA OLISH OCHILDI\n4–40 o‘yinchi. Tugmani bosing, botda /start qiling.\nAdmin /startgame bilan boshlaydi.",{reply_markup:new InlineKeyboard().url("🎮 O‘yinga qo‘shilish","https://t.me/"+me.username+"?start=join_"+g.chat)});});
bot.command("startgame",async c=>{const g=games.get(c.chat.id);if(!g||g.phase!=="lobby"){await c.reply("Lobby yo‘q. /game yozing.");return;}if(!admin(c.from!.id,g)){await c.reply("Faqat admin boshlashi mumkin.");return;}try{await begin(g);}catch(e){await c.reply((e as Error).message);}});
bot.command("money",async c=>{const id=c.from!.id,w=wallet(id),n=Number(c.match?.trim());if(c.message?.reply_to_message&&Number.isSafeInteger(n)&&n>0){const to=c.message.reply_to_message.from?.id;if(!to||to===id||w.dollars<n){await c.reply("Qabul qiluvchi yoki balans noto‘g‘ri.");return;}w.dollars-=n;wallet(to).dollars+=n;await c.reply("$"+n+" yuborildi.");return;}await c.reply("💰 Balans: $"+w.dollars+" | 💎 "+w.diamonds+"\n1💎 = $1000");});
bot.command("give",async c=>{const n=Number(c.match?.trim()),to=c.message?.reply_to_message?.from?.id,w=wallet(c.from!.id);if(!to||!Number.isSafeInteger(n)||n<=0||w.diamonds<n){await c.reply("Reply qilib /give <olmos> yozing. Balansni tekshiring.");return;}w.diamonds-=n;wallet(to).diamonds+=n;await c.reply(n+" 💎 yuborildi.");});

bot.callbackQuery(/^vote:(\d+)$/,async c=>{const g=games.get(c.callbackQuery.message!.chat.id),id=c.from.id,t=Number(c.match[1]);if(!g||g.phase!=="vote"||!g.players.get(id)?.alive||!g.players.get(t)?.alive||g.votes.has(id)){await c.answerCallbackQuery({text:"Ovoz qabul qilinmadi."});return;}g.votes.set(id,t);await c.answerCallbackQuery({text:"Ovozingiz qabul qilindi."});});
bot.callbackQuery(/^trial:([yn])$/,async c=>{const g=games.get(c.callbackQuery.message!.chat.id);if(!g||g.phase!=="trial"||!g.players.get(c.from.id)?.alive||g.trial.has(c.from.id)){await c.answerCallbackQuery({text:"Ovoz yopiq yoki takroriy."});return;}g.trial.set(c.from.id,c.match[1]==="y");await c.answerCallbackQuery({text:"Qabul qilindi."});const yes=[...g.trial.values()].filter(Boolean).length,no=[...g.trial.values()].filter(x=>!x).length;try{await c.editMessageText("⚖️ Sud ovozi\n👍 "+yes+" | 👎 "+no);}catch{}});
bot.callbackQuery(/^act:(\d+)$/,async c=>{const g=[...games.values()].find(x=>x.phase==="night"&&x.players.has(c.from.id)),t=Number(c.match[1]);if(!g||!g.players.get(c.from.id)?.alive||!g.players.get(t)?.alive||g.actions.has(c.from.id)){await c.answerCallbackQuery({text:"Harakat qabul qilinmadi."});return;}g.actions.set(c.from.id,t);await c.answerCallbackQuery({text:"Nishon belgilandi."});try{await c.editMessageText("✅ Tanlov saqlandi.");}catch{}});

function profile(id:number){
  if(!profiles.has(id)) profiles.set(id,{games:0,wins:0,losses:0,inventory:[]});
  return profiles.get(id)!;
}
function paraPairText(pair:ParaPair){
  return "❤️ PARA\\n"+safe(pair.aName)+" 🤝 "+safe(pair.bName);
}
bot.command("profil",async c=>{
  const u=c.from!,w=wallet(u.id),p=profile(u.id),pair=paraByUser.get(u.id);
  await c.reply("👤 "+safe(u.first_name)+" PROFILI\\n"+
    "🆔 ID: "+u.id+"\\n"+
    "💰 Dollar: $"+w.dollars+"\\n💎 Olmos: "+w.diamonds+"\\n"+
    "🎮 O‘yinlar: "+p.games+"\\n🏆 G‘alabalar: "+p.wins+"\\n📉 Mag‘lubiyatlar: "+p.losses+"\\n"+
    "🎒 Buyumlar: "+(p.inventory.length?p.inventory.join(", "):"Hozircha yo‘q")+"\\n"+
    (pair?"❤️ Para: "+safe(pair.a===u.id?pair.bName:pair.aName):"💔 Sizda para yo‘q.")
  );
});
bot.command("para",async c=>{
  const from=c.from!, reply=c.message?.reply_to_message, to=reply?.from;
  if(c.chat.type==="private"){await c.reply("Bu buyruqni guruhda boshqa odamning xabariga Reply qilib yuboring.");return;}
  if(!to||to.is_bot||to.id===from.id){await c.reply("❤️ Para so‘rovi yuborish uchun boshqa odamning xabariga Reply qiling.");return;}
  if(paraByUser.has(from.id)){await c.reply("Sizda allaqachon para bor. Avval /dpara bilan bekor qiling.");return;}
  if(paraByUser.has(to.id)){await c.reply("Bu foydalanuvchining allaqachon parasi bor.");return;}
  if(paraRequests.has(to.id)){await c.reply("Bu foydalanuvchiga boshqa para so‘rovi yuborilgan.");return;}
  const req:ParaRequest={from:from.id,to:to.id,chat:c.chat.id,messageId:c.message!.message_id,fromName:from.first_name,toName:to.first_name};
  const kb=new InlineKeyboard().text("❤️ Qabul qilish","para_accept:"+from.id).text("💔 Bekor qilish","para_decline:"+from.id);
  try{
    const sent=await bot.api.sendMessage(to.id,"❤️ PARA SO‘ROVI\\n\\n"+safe(from.first_name)+" sizga para so‘rovi yubordi!\\nQabul qilasizmi?",{reply_markup:kb});
    req.messageId=sent.message_id; paraRequests.set(to.id,req);
    await c.reply("❤️ "+safe(to.first_name)+" ga para so‘rovi yuborildi. Javob kutilmoqda.");
  }catch{
    await c.reply("Bu odam botga hali /start yubormagan. Avval botni ochib /start bosishi kerak.");
  }
});
bot.callbackQuery(/^para_(accept|decline):(\\d+)$/,async c=>{
  const action=c.match[1],fromId=Number(c.match[2]),toId=c.from.id,req=paraRequests.get(toId);
  if(!req||req.from!==fromId){await c.answerCallbackQuery({text:"Bu so‘rov eskirgan yoki sizga tegishli emas."});return;}
  if(action==="accept"){
    if(paraByUser.has(fromId)||paraByUser.has(toId)){paraRequests.delete(toId);await c.answerCallbackQuery({text:"Tomonlardan birida para mavjud."});return;}
    const pair:ParaPair={a:fromId,b:toId,chat:req.chat,aName:req.fromName,bName:c.from.first_name};
    paraByUser.set(fromId,pair);paraByUser.set(toId,pair);paraRequests.delete(toId);
    await c.answerCallbackQuery({text:"Para so‘rovi qabul qilindi ❤️"});
    try{await c.editMessageText("❤️ Para so‘rovi qabul qilindi!");}catch{}
    await bot.api.sendMessage(req.chat,paraPairText(pair));
  }else{
    paraRequests.delete(toId);
    await c.answerCallbackQuery({text:"Para so‘rovi bekor qilindi 💔"});
    try{await c.editMessageText("💔 "+safe(req.fromName)+" ning para so‘rovi bekor qilindi.");}catch{}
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
  await c.reply("💔 Para munosabatingiz bekor qilindi.");
  try{await bot.api.sendMessage(pair.chat,"💔 "+safe(pair.aName)+" va "+safe(pair.bName)+" para munosabatini bekor qildi.");}catch{}
});
bot.command("dokon",async c=>{
  const w=wallet(c.from!.id),kb=new InlineKeyboard();
  for(const item of shopItems) kb.text(item.name+" — $"+item.price,"shop:"+item.id).row();
  await c.reply("🛍 LORDS CLUB DO‘KONI\\nBalans: $"+w.dollars+" | 💎 "+w.diamonds+"\\n\\nXarid qilish uchun buyumni tanlang:",{reply_markup:kb});
});
bot.callbackQuery(/^shop:([a-z0-9_]+)$/,async c=>{
  const item=shopItems.find(x=>x.id===c.match[1]),w=wallet(c.from.id);
  if(!item){await c.answerCallbackQuery({text:"Buyum topilmadi."});return;}
  if(w.dollars<item.price){await c.answerCallbackQuery({text:"Mablag‘ yetarli emas."});return;}
  const p=profile(c.from.id);
  if(p.inventory.includes(item.name)){await c.answerCallbackQuery({text:"Bu buyum sizda bor."});return;}
  w.dollars-=item.price;p.inventory.push(item.name);
  await c.answerCallbackQuery({text:"Xarid qilindi: "+item.name});
  try{await c.editMessageText("✅ Xarid muvaffaqiyatli!\\n"+item.name+"\\nQolgan balans: $"+w.dollars);}catch{}
});
bot.command("givawey",async c=>{
  if(c.chat.type==="private"){await c.reply("Giveaway guruhda ochiladi.");return;}
  const prize=(c.match?.trim()||"").slice(0,120);
  if(!prize){await c.reply("Foydalanish: /givawey <sovrin nomi>");return;}
  const id=String(Date.now())+"_"+c.from!.id;
  const g:Giveaway={id,chat:c.chat.id,creator:c.from!.id,prize,participants:new Set(),active:true};
  giveaways.set(id,g);
  const sent=await c.reply("🎁 LORDS CLUB GIVEAWAY\\nSovrin: "+safe(prize)+"\\nQatnashchilar: 0\\n\\nPastdagi tugmani bosib qatnashing.",{reply_markup:new InlineKeyboard().text("🎉 Qatnashish","gw_join:"+id)});
  g.messageId=sent.message_id;
});
bot.callbackQuery(/^gw_join:(.+)$/,async c=>{
  const g=giveaways.get(c.match[1]);
  if(!g||!g.active){await c.answerCallbackQuery({text:"Bu giveaway yakunlangan."});return;}
  g.participants.add(c.from.id);
  await c.answerCallbackQuery({text:"Siz giveawayda qatnashyapsiz! 🎉"});
  try{await c.editMessageText("🎁 LORDS CLUB GIVEAWAY\\nSovrin: "+safe(g.prize)+"\\nQatnashchilar: "+g.participants.size+"\\n\\nQatnashish uchun tugmani bosing.",{reply_markup:new InlineKeyboard().text("🎉 Qatnashish","gw_join:"+g.id)});}catch{}
});
bot.command("endgivawey",async c=>{
  const entries=[...giveaways.values()].filter(g=>g.chat===c.chat.id&&g.active&&g.creator===c.from!.id);
  const g=entries.at(-1);
  if(!g){await c.reply("Sizda faol giveaway yo‘q.");return;}
  g.active=false;
  const ids=[...g.participants];
  if(!ids.length){await c.reply("🎁 Giveaway yakunlandi. Qatnashchilar bo‘lmadi.");return;}
  const winner=ids[Math.floor(Math.random()*ids.length)];
  const winnerName=await bot.api.getChat(winner).then(x=>"first_name" in x?x.first_name:String(winner)).catch(()=>String(winner));
  await c.reply("🏆 GIVEAWAY YAKUNLANDI!\\nSovrin: "+safe(g.prize)+"\\nG‘olib: "+safe(winnerName)+" 🎉");
});
bot.command("sozlamalar",async c=>{
  const g=games.get(c.chat.id);
  if(!admins.has(c.from!.id)&&(!g||g.owner!==c.from!.id)){await c.reply("Faqat bot admini yoki lobby egasi uchun.");return;}
  await c.reply("⚙️ LORDS CLUB ADMIN PANEL\\n/game — yangi lobby\\n/startgame — o‘yinni boshlash\\n/help — barcha buyruqlar\\n\\nEslatma: rollar va o‘yin vaqtlarini to‘liq boshqarish paneli keyingi bosqichda ulanadi.");
});

bot.command("profil",async c=>{
 const id=c.from!.id,p=profileOf(id),w=wallet(id),partner=paraByUser.get(id);
 await c.reply("👤 PROFIL\\n"+display(c.from!)+"\\n🆔 "+id+"\\n💰 $"+w.dollars+" | 💎 "+w.diamonds+"\\n❤️ Para: "+(partner ? "bor" : "yo‘q")+"\\n🎮 O‘yinlar: "+p.games+"\\n🏆 G‘alabalar: "+p.wins+"\\n敗 Mag‘lubiyatlar: "+p.losses+"\\n🎒 Inventar: "+(p.inventory.join(", ")||"bo‘sh"));
});
bot.command("dokon",async c=>{
 const kb=new InlineKeyboard().text("🛡 Himoya — $100","shop:shield").text("🎭 Niqob — $150","shop:mask").row().text("🔫 Qurol — $200","shop:weapon");
 await c.reply("🏪 LORDS CLUB DO‘KONI\\n🛡 Himoya — $100\\n🎭 Niqob — $150\\n🔫 Qurol — $200\\nXarid uchun tugmani bosing.",{reply_markup:kb});
});
bot.callbackQuery(/^shop:(shield|mask|weapon)$/,async c=>{
 const item=c.match[1],prices:Record<string,number>={shield:100,mask:150,weapon:200},labels:Record<string,string>={shield:"Himoya",mask:"Niqob",weapon:"Qurol"};
 const w=wallet(c.from.id),price=prices[item]!;
 if(w.dollars<price){await c.answerCallbackQuery({text:"Dollar yetarli emas.",show_alert:true});return;}
 w.dollars-=price;profileOf(c.from.id).inventory.push(labels[item]!);
 await c.answerCallbackQuery({text:labels[item]+" xarid qilindi!"});await c.editMessageText("✅ "+labels[item]+" inventaringizga qo‘shildi. Qolgan balans: $"+w.dollars);
});
bot.command("givawey",async c=>{
 if(c.chat.type==="private"){await c.reply("Giveaway guruhda yaratiladi.");return;}
 const prize=c.match?.trim();if(!prize){await c.reply("Ishlatish: /givawey <sovrin>");return;}
 const id=String(Date.now())+"_"+c.from!.id,g:Giveaway={id,chat:c.chat.id,owner:c.from!.id,prize,entrants:new Set(),active:true};giveaways.set(id,g);
 await c.reply("🎁 LORDS CLUB GIVEAWAY\\n🏆 Sovrin: "+safe(prize)+"\\nIshtirokchilar: 0\\nQatnashish uchun tugmani bosing.",{reply_markup:new InlineKeyboard().text("🎉 Qatnashish","giveaway:"+id)});
});
bot.callbackQuery(/^giveaway:(.+)$/,async c=>{
 const g=giveaways.get(c.match[1]);if(!g||!g.active){await c.answerCallbackQuery({text:"Giveaway yakunlangan."});return;}
 g.entrants.add(c.from.id);await c.answerCallbackQuery({text:"Giveawayga qo‘shildingiz!"});
 try{await c.editMessageText("🎁 LORDS CLUB GIVEAWAY\\n🏆 Sovrin: "+safe(g.prize)+"\\n👥 Ishtirokchilar: "+g.entrants.size,{reply_markup:new InlineKeyboard().text("🎉 Qatnashish","giveaway:"+g.id)});}catch{}
});
bot.command("para",async c=>{
 const replied=c.message?.reply_to_message?.from,from=c.from!;
 if(!replied||replied.is_bot||replied.id===from.id){await c.reply("❤️ Para so‘rovi yuborish uchun boshqa odamning xabariga Reply qilib /para yozing.");return;}
 if(paraByUser.has(from.id)||paraByUser.has(replied.id)){await c.reply("💔 Siz yoki u foydalanuvchi allaqachon para munosabatida.");return;}
 const key=String(c.chat.id)+":"+from.id+":"+replied.id;
 const req:ParaRequest={from:from.id,to:replied.id,chat:c.chat.id,fromName:from.first_name,toName:replied.first_name};
 paraRequests.set(key,req);
 try{
  await bot.api.sendMessage(replied.id,"❤️ PARA SO‘ROVI\\n"+safe(from.first_name)+" sizga para so‘rovi yubordi!",{reply_markup:new InlineKeyboard().text("🤝 Qabul qilish","para_yes:"+key).text("💔 Bekor qilish","para_no:"+key)});
  await c.reply("❤️ "+safe(from.first_name)+", para so‘rovingiz "+safe(replied.first_name)+" ga yuborildi.");
 }catch{paraRequests.delete(key);await c.reply("Avval botning shaxsiy chatida /start bosing. So‘rov yuborilmadi.");}
});
bot.callbackQuery(/^para_(yes|no):(.+)$/,async c=>{
 const key=c.match[2],req=paraRequests.get(key);
 if(!req||c.from.id!==req.to){await c.answerCallbackQuery({text:"Bu so‘rov siz uchun emas yoki muddati tugagan.",show_alert:true});return;}
 paraRequests.delete(key);
 if(c.match[1]==="yes"){
  if(paraByUser.has(req.from)||paraByUser.has(req.to)){await c.answerCallbackQuery({text:"Bir foydalanuvchi boshqa para bilan bog‘langan.",show_alert:true});return;}
  paraByUser.set(req.from,req.to);paraByUser.set(req.to,req.from);
  await c.answerCallbackQuery({text:"Para qabul qilindi!"});
  await c.editMessageText("❤️ Para so‘rovi qabul qilindi: "+safe(req.fromName)+" 🤝 "+safe(req.toName));
  await bot.api.sendMessage(req.chat,"❤️ "+safe(req.fromName)+" 🤝 "+safe(req.toName));
 }else{
  await c.answerCallbackQuery({text:"So‘rov bekor qilindi."});
  await c.editMessageText("💔 "+safe(req.toName)+", sizning para so‘rovingiz bekor qilindi.");
  await bot.api.sendMessage(req.chat,"💔 "+safe(req.toName)+", sizning para so‘rovingiz bekor qilindi.");
 }
});
bot.command("mypara",async c=>{
 const partner=paraByUser.get(c.from!.id);
 if(!partner){await c.reply("💔 Sizda para yo‘q.");return;}
 try{const chat=await bot.api.getChat(partner);await c.reply("❤️ Sizning parangiz: "+safe("first_name" in chat ? chat.first_name : chat.title||"Foydalanuvchi")+" 🤝");}
 catch{await c.reply("❤️ Sizning parangiz bor. Telegram profilini aniqlab bo‘lmadi.");}
});
bot.command("dpara",async c=>{
 const id=c.from!.id,partner=paraByUser.get(id);
 if(!partner){await c.reply("💔 Sizda para yo‘q.");return;}
 paraByUser.delete(id);paraByUser.delete(partner);
 const chat=await bot.api.getChat(partner).catch(()=>null),name=chat&&"first_name" in chat?chat.first_name:"Para juftingiz";
 await c.reply("💔 Para munosabatingiz bekor qilindi.");
 await bot.api.sendMessage(partner,"💔 "+safe(c.from!.first_name)+ " siz bilan para munosabatini bekor qildi.").catch(()=>{});
});
\nconst server=createServer(async(req,res)=>{if(req.url==="/health"){res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({ok:true,uptime:Math.floor((Date.now()-started)/1000),games:games.size}));return;}if(req.url==="/telegram/"+env.WEBHOOK_SECRET&&req.method==="POST"){try{await webhookCallback(bot,"http",{secretToken:env.WEBHOOK_SECRET})(req,res);}catch(e){console.error(e);if(!res.headersSent){res.writeHead(500);res.end("error");}}return;}res.writeHead(404);res.end("not found");});
server.listen(env.PORT,"0.0.0.0",async()=>{console.log("LORDS CLUB listening "+env.PORT);if(env.BOT_TOKEN && env.PUBLIC_URL)await bot.api.setWebhook(new URL("/telegram/"+env.WEBHOOK_SECRET,env.PUBLIC_URL).toString(),{secret_token:env.WEBHOOK_SECRET,allowed_updates:["message","callback_query","my_chat_member"]});});
process.once("SIGINT",()=>{for(const g of games.values())clear(g);server.close();bot.stop();});
process.once("SIGTERM",()=>{for(const g of games.values())clear(g);server.close();bot.stop();});
