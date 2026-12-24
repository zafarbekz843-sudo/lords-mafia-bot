import "dotenv/config";
import { Bot, InlineKeyboard, webhookCallback } from "grammy";
import { createServer } from "node:http";
import { env } from "./lib/env.js";

const bot = new Bot(env.BOT_TOKEN);
const startedAt = Date.now();

bot.command("start", async (ctx) => {
  await ctx.reply(
    "♛ LORDS CLUB MAFIA\n\nO‘yinga qo‘shilish uchun guruhdagi /game buyrug‘idan foydalaning. Bot bilan shaxsiy chatni ochib qo‘ying.",
    { reply_markup: new InlineKeyboard().url("🎮 Qo‘llanma", "https://github.com/zafarbekz843-sudo/lords-mafia-bot") }
  );
});

bot.command("help", async (ctx) => {
  await ctx.reply("Buyruqlar:\n/game — guruhda yangi lobby\n/money — balans\n/sozlamalar — admin sozlamalari (faqat admin)");
});

bot.command("game", async (ctx) => {
  if (ctx.chat.type === "private") {
    await ctx.reply("Bu buyruqni o‘yin guruhida ishlating.");
    return;
  }
  await ctx.reply(
    "♛ LORDS CLUB MAFIA — RO‘YXATGA OLISH\n\nO‘yin mexanikasi tayyorlanmoqda. Botni shaxsiy chatda /start qiling, keyin qo‘shilish tugmasidan foydalaning.",
    { reply_markup: new InlineKeyboard().url("🤖 Botni ochish", `https://t.me/${env.BOT_USERNAME}?start=join`) }
  );
});

bot.command("money", async (ctx) => {
  await ctx.reply("💰 Iqtisod tizimi keyingi bosqichda ulanadi.");
});

const server = createServer(async (req, res) => {
  if (req.url === "/health" && req.method === "GET") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "lords-mafia-bot", uptime: Math.floor((Date.now() - startedAt) / 1000) }));
    return;
  }

  if (req.url === `/telegram/${env.WEBHOOK_SECRET}` && req.method === "POST") {
    try {
      await webhookCallback(bot, "http", { secretToken: env.WEBHOOK_SECRET })(req, res);
    } catch (error) {
      console.error("Telegram webhook error", error);
      if (!res.headersSent) {
        res.writeHead(500);
        res.end("webhook error");
      }
    }
    return;
  }

  res.writeHead(404);
  res.end("not found");
});

server.listen(env.PORT, "0.0.0.0", async () => {
  console.log(`LORDS CLUB Mafia bot listening on :${env.PORT}`);
  if (env.PUBLIC_URL) {
    const url = new URL(`/telegram/${env.WEBHOOK_SECRET}`, env.PUBLIC_URL).toString();
    await bot.api.setWebhook(url, { secret_token: env.WEBHOOK_SECRET, allowed_updates: ["message", "callback_query", "chat_member"] });
    console.log("Telegram webhook configured");
  } else {
    console.log("PUBLIC_URL not set; webhook registration skipped");
  }
});

process.once("SIGINT", () => { server.close(); bot.stop(); });
process.once("SIGTERM", () => { server.close(); bot.stop(); });
