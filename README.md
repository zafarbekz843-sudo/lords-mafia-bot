# LORDS CLUB MAFIA BOT

Telegram group Mafia game bot with private role actions, timed day/night phases, voting, moderation hooks and player economy.

## Stack
- Node.js 22 + TypeScript
- grammY (Telegram Bot API)
- Supabase Postgres (persistent game state)
- Render Web Service (webhook deployment)

## Status
Initial project scaffold. Core game engine and role rules are being implemented incrementally. Do not use this bot in a live group until the game engine, permissions and tests are complete.

## Local development
1. Copy `.env.example` to `.env`.
2. Set `BOT_TOKEN`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `WEBHOOK_SECRET`.
3. Run `npm install`, `npm run dev`.

Never commit real tokens or Supabase keys. The repository is public, so secrets must only be configured in Render environment variables.

## Deployment
Render Blueprint is described in `render.yaml`. Configure secrets in the Render dashboard before deploying.

## Game defaults
- Players: 4–40
- Day: 150 seconds
- Night: 120 seconds
- Main vote: 30 seconds
- Hanging confirmation: 15 seconds
- Last words: 30 seconds

Game rules that need owner clarification are kept configurable rather than guessed.
