-- LORDS CLUB MAFIA: initial server-side schema
-- All gameplay writes are performed by the trusted bot server.
create extension if not exists pgcrypto;

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  chat_id bigint not null,
  status text not null default 'lobby' check (status in ('lobby','day','voting','trial','night','finished','cancelled')),
  created_by bigint not null,
  day_number integer not null default 0 check (day_number >= 0),
  phase_started_at timestamptz,
  phase_ends_at timestamptz,
  settings jsonb not null default '{"minPlayers":4,"maxPlayers":40,"daySeconds":150,"nightSeconds":120,"voteSeconds":30,"trialSeconds":15,"lastWordsSeconds":30}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists one_active_game_per_chat
  on public.games(chat_id) where status in ('lobby','day','voting','trial','night');

create table if not exists public.game_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  telegram_id bigint not null,
  username text,
  display_name text not null,
  role_key text,
  team text check (team in ('town','mafia','solo')),
  alive boolean not null default true,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  last_words_until timestamptz,
  unique(game_id, telegram_id)
);
create index if not exists game_players_game_idx on public.game_players(game_id);

create table if not exists public.game_votes (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  phase_key text not null,
  voter_id bigint not null,
  target_id bigint,
  choice text,
  created_at timestamptz not null default now(),
  unique(game_id, phase_key, voter_id)
);

create table if not exists public.game_actions (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  night_number integer not null,
  actor_id bigint not null,
  action_key text not null,
  target_id bigint,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(game_id, night_number, actor_id, action_key)
);

create table if not exists public.wallets (
  telegram_id bigint primary key,
  dollars bigint not null default 0 check (dollars >= 0),
  diamonds bigint not null default 0 check (diamonds >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  sender_id bigint,
  receiver_id bigint not null,
  currency text not null check (currency in ('dollars','diamonds')),
  amount bigint not null check (amount > 0),
  reason text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.player_profiles (
  telegram_id bigint primary key,
  display_name text,
  inventory jsonb not null default '[]'::jsonb,
  decorations jsonb not null default '[]'::jsonb,
  stats jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.moderation_events (
  id uuid primary key default gen_random_uuid(),
  chat_id bigint not null,
  target_id bigint not null,
  actor_id bigint,
  action text not null,
  reason text,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.bot_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- These tables are never directly accessible to anon/authenticated clients.
-- The bot uses its service-role key on the server only.
do $$
declare t text;
begin
  foreach t in array array['games','game_players','game_votes','game_actions','wallets','wallet_ledger','player_profiles','moderation_events','bot_settings']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end $$;
