-- Audit trail for every successful shop purchase.
create table if not exists public.shop_purchases (
  id uuid primary key default gen_random_uuid(),
  telegram_id bigint not null,
  display_name text not null,
  username text,
  item_id text not null,
  item_name text not null,
  price_dollars bigint not null check (price_dollars > 0),
  chat_id bigint,
  purchased_at timestamptz not null default now()
);
create index if not exists shop_purchases_purchased_at_idx on public.shop_purchases(purchased_at desc);
create index if not exists shop_purchases_telegram_id_idx on public.shop_purchases(telegram_id);
alter table public.shop_purchases enable row level security;
revoke all on table public.shop_purchases from anon, authenticated;
