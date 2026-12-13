-- Align with Enjy — passkey (fingerprint / Face) login for the browser
--
-- Run once in the Supabase SQL editor. Safe to run again.
-- Only adds two new tables; nothing existing is changed.
--
-- Both tables are server-only: RLS is on with no policies, so the
-- anon/authenticated keys cannot read or write them. The API routes
-- under /api/passkey use the service role key.

create table if not exists public.passkey_credentials (
  id            text primary key,                 -- WebAuthn credential id (base64url)
  auth_user_id  uuid not null references auth.users(id) on delete cascade,
  public_key    text not null,                    -- COSE public key (base64url)
  counter       bigint not null default 0,
  transports    text[] not null default '{}',
  rp_id         text not null,                    -- domain the passkey belongs to
  device_type   text,
  backed_up     boolean,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz
);

create index if not exists passkey_credentials_auth_user_id_idx
  on public.passkey_credentials (auth_user_id);

create table if not exists public.passkey_challenges (
  id            uuid primary key default gen_random_uuid(),
  auth_user_id  uuid references auth.users(id) on delete cascade,
  kind          text not null check (kind in ('register', 'login')),
  challenge     text not null,
  rp_id         text not null,
  expires_at    timestamptz not null default (now() + interval '5 minutes'),
  created_at    timestamptz not null default now()
);

create index if not exists passkey_challenges_expires_at_idx
  on public.passkey_challenges (expires_at);

alter table public.passkey_credentials enable row level security;
alter table public.passkey_challenges  enable row level security;

revoke all on public.passkey_credentials from anon, authenticated;
revoke all on public.passkey_challenges  from anon, authenticated;
