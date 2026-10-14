-- Convoqa schema, indexes, helpers, and row level security.
-- Run once in the Supabase SQL editor (as postgres), or with `supabase db push`.
--
-- vector and pgcrypto are created in the extensions schema, which is where
-- Supabase keeps them. If a line fails because the extension already exists
-- in that schema, skip that line and run the rest.

create schema if not exists extensions;
create extension if not exists vector with schema extensions;
create extension if not exists pgcrypto with schema extensions;

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null,
  plan text not null default 'free',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workspaces_name_len check (char_length(name) between 2 and 80),
  constraint workspaces_slug_key unique (slug),
  constraint workspaces_slug_format check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' and char_length(slug) <= 60),
  constraint workspaces_plan_check check (plan in ('free', 'starter', 'pro', 'agency'))
);

create table public.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid references auth.users (id) on delete cascade,
  email text not null,
  role text not null,
  status text not null default 'invited',
  invite_token_hash text,
  invited_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  constraint workspace_members_workspace_email_key unique (workspace_id, email),
  constraint workspace_members_role_check check (role in ('owner', 'member')),
  constraint workspace_members_status_check check (status in ('invited', 'active', 'revoked')),
  constraint workspace_members_email_len check (char_length(email) between 3 and 320),
  constraint workspace_members_state_check check (
    (status = 'invited' and invite_token_hash is not null and user_id is null)
    or (status = 'active' and user_id is not null)
    or (status = 'revoked')
  )
);

-- invite_token_hash is SHA-256 of the raw URL token, UTF-8, lowercase hex.
-- Node: createHash('sha256').update(token, 'utf8').digest('hex')
-- SQL:  encode(digest(token, 'sha256'), 'hex')
create unique index workspace_members_invite_hash_idx
  on public.workspace_members (invite_token_hash)
  where invite_token_hash is not null;

create index workspace_members_user_idx
  on public.workspace_members (user_id)
  where status = 'active';

create index workspace_members_workspace_idx
  on public.workspace_members (workspace_id);

create table public.bots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  name text not null,
  website_url text,
  status text not null default 'draft',
  persona text not null default '',
  tone text not null default 'friendly',
  welcome_message text not null default 'Hi, how can I help?',
  fallback_message text not null default 'I do not know that yet. Share your contact details and the team will follow up.',
  suggested_questions jsonb not null default '[]'::jsonb,
  primary_color text not null default '#115e59',
  position text not null default 'right',
  avatar_url text,
  launcher_text text not null default 'Chat',
  show_branding boolean not null default true,
  custom_logo_url text,
  widget_host text,
  allowed_domains text[] not null default '{}',
  lead_capture_enabled boolean not null default false,
  lead_after_messages int not null default 3,
  lead_intent_keywords text[] not null default '{pricing,price,book,booking,contact,demo,quote}',
  lead_fields jsonb not null default '[
    {"key":"name","label":"Name","type":"text","required":true},
    {"key":"email","label":"Email","type":"email","required":true},
    {"key":"phone","label":"Phone","type":"tel","required":false}
  ]'::jsonb,
  lead_webhook_url text,
  is_demo boolean not null default false,
  demo_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bots_name_len check (char_length(name) between 1 and 80),
  constraint bots_status_check check (status in ('draft', 'crawling', 'ready', 'error', 'paused')),
  constraint bots_position_check check (position in ('left', 'right')),
  constraint bots_lead_after_check check (lead_after_messages between 1 and 50),
  constraint bots_demo_workspace_check check (
    (is_demo and workspace_id is null) or (not is_demo and workspace_id is not null)
  )
);

create index bots_workspace_idx on public.bots (workspace_id);

create table public.sources (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  bot_id uuid not null references public.bots (id) on delete cascade,
  kind text not null,
  url text,
  title text not null,
  storage_path text,
  status text not null default 'pending',
  error text,
  content_hash text,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sources_kind_check check (kind in ('url', 'pdf', 'docx', 'qa')),
  constraint sources_status_check check (status in ('pending', 'fetching', 'ready', 'error', 'skipped')),
  constraint sources_title_len check (char_length(title) between 1 and 300)
);

create index sources_bot_idx on public.sources (bot_id);
create index sources_workspace_kind_idx on public.sources (workspace_id, kind, status);

create table public.chunks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  bot_id uuid not null references public.bots (id) on delete cascade,
  source_id uuid not null references public.sources (id) on delete cascade,
  chunk_index int not null,
  content text not null,
  token_count int not null,
  embedding vector(1536),
  source_url text,
  title text,
  created_at timestamptz not null default now(),
  constraint chunks_source_index_key unique (source_id, chunk_index),
  constraint chunks_content_len check (char_length(content) > 0),
  constraint chunks_token_count_check check (token_count > 0),
  constraint chunks_index_check check (chunk_index >= 0)
);

create index chunks_bot_id_idx on public.chunks (bot_id);
create index chunks_source_id_idx on public.chunks (source_id);

-- HNSW is the production index (pgvector >= 0.5, which Supabase provides).
-- If an older database rejects it, drop this index and use IVFFlat instead:
-- create index chunks_embedding_ivfflat on public.chunks
--   using ivfflat (embedding vector_cosine_ops) with (lists = 100);
create index chunks_embedding_hnsw
  on public.chunks
  using hnsw (embedding vector_cosine_ops);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  bot_id uuid not null references public.bots (id) on delete cascade,
  channel text not null,
  visitor_id text,
  visitor_token_hash text,
  external_id text,
  status text not null default 'open',
  human_takeover boolean not null default false,
  taken_over_by uuid references auth.users (id),
  message_count int not null default 0,
  lead_prompted boolean not null default false,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint conversations_channel_check check (channel in ('web', 'whatsapp', 'demo', 'playground')),
  constraint conversations_status_check check (status in ('open', 'closed')),
  constraint conversations_message_count_check check (message_count >= 0)
);

create index conversations_inbox_idx
  on public.conversations (workspace_id, last_message_at desc);

create index conversations_bot_idx on public.conversations (bot_id, last_message_at desc);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  workspace_id uuid references public.workspaces (id) on delete cascade,
  bot_id uuid not null references public.bots (id) on delete cascade,
  role text not null,
  content text not null,
  citations jsonb not null default '[]'::jsonb,
  confidence numeric,
  model text,
  prompt_tokens int,
  completion_tokens int,
  created_at timestamptz not null default now(),
  constraint messages_role_check check (role in ('user', 'assistant', 'agent')),
  constraint messages_content_len check (char_length(content) > 0)
);

create index messages_conversation_idx
  on public.messages (conversation_id, created_at);

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  bot_id uuid not null references public.bots (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete set null,
  channel text not null,
  name text,
  email text,
  phone text,
  custom_fields jsonb not null default '{}'::jsonb,
  trigger text not null,
  created_at timestamptz not null default now(),
  constraint leads_channel_check check (channel in ('web', 'whatsapp', 'demo', 'playground')),
  constraint leads_trigger_check check (trigger in ('after_n', 'intent', 'fallback', 'limit', 'manual'))
);

create index leads_workspace_created_idx
  on public.leads (workspace_id, created_at desc);

create table public.unanswered_questions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  bot_id uuid not null references public.bots (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete set null,
  question text not null,
  status text not null default 'open',
  trained_source_id uuid references public.sources (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint unanswered_status_check check (status in ('open', 'trained', 'dismissed')),
  constraint unanswered_question_len check (char_length(question) between 1 and 4000)
);

create index unanswered_workspace_status_idx
  on public.unanswered_questions (workspace_id, status, created_at desc);

create table public.usage_counters (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  period_start date not null,
  messages_count int not null default 0,
  limit_notified_at timestamptz,
  primary key (workspace_id, period_start),
  constraint usage_counters_messages_check check (messages_count >= 0)
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces (id) on delete cascade,
  provider text not null default 'none',
  provider_customer_id text,
  provider_subscription_id text,
  plan text not null default 'free',
  billing_interval text not null default 'none',
  status text not null default 'free',
  currency text not null default 'usd',
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subscriptions_provider_check check (provider in ('none', 'stripe', 'razorpay')),
  constraint subscriptions_plan_check check (plan in ('free', 'starter', 'pro', 'agency')),
  constraint subscriptions_interval_check check (billing_interval in ('none', 'month', 'year')),
  constraint subscriptions_status_check check (status in ('free', 'active', 'past_due', 'canceled', 'incomplete')),
  constraint subscriptions_currency_check check (currency in ('usd', 'inr'))
);

create unique index subscriptions_provider_subscription_idx
  on public.subscriptions (provider, provider_subscription_id)
  where provider_subscription_id is not null;

create table public.whatsapp_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  bot_id uuid not null unique references public.bots (id) on delete cascade,
  phone_number_id text not null,
  waba_id text not null,
  display_phone text not null,
  access_token_ciphertext text not null,
  access_token_iv text not null,
  status text not null default 'connected',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint whatsapp_status_check check (status in ('connected', 'disabled', 'error'))
);

create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  key_prefix text not null,
  key_hash text not null,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  constraint api_keys_hash_key unique (key_hash),
  constraint api_keys_name_len check (char_length(name) between 1 and 80)
);

create index api_keys_workspace_idx on public.api_keys (workspace_id);

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  actor_id uuid references auth.users (id),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_log_workspace_idx
  on public.audit_log (workspace_id, created_at desc);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  bot_id uuid references public.bots (id) on delete cascade,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued',
  attempts int not null default 0,
  max_attempts int not null default 5,
  run_after timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint jobs_kind_check check (kind in (
    'discover', 'fetch_page', 'embed_source', 'resync_source', 'recrawl_all', 'demo_expire'
  )),
  constraint jobs_status_check check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  constraint jobs_attempts_check check (attempts >= 0 and max_attempts between 1 and 20)
);

create index jobs_claim_idx on public.jobs (status, run_after, created_at);

create table public.llm_calls (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  bot_id uuid references public.bots (id) on delete set null,
  purpose text not null,
  model text not null,
  prompt_tokens int not null default 0,
  completion_tokens int not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  latency_ms int not null,
  status text not null,
  error text,
  created_at timestamptz not null default now(),
  constraint llm_calls_purpose_check check (purpose in ('embed', 'chat')),
  constraint llm_calls_status_check check (status in ('ok', 'error')),
  constraint llm_calls_tokens_check check (prompt_tokens >= 0 and completion_tokens >= 0),
  constraint llm_calls_latency_check check (latency_ms >= 0)
);

create index llm_calls_workspace_created_idx
  on public.llm_calls (workspace_id, created_at desc);

create table public.rate_limits (
  bucket_key text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (bucket_key, window_start),
  constraint rate_limits_count_check check (count >= 0)
);

-- ---------------------------------------------------------------------------
-- Plan numbers live here and in lib/billing/plans.ts. Keep both in sync.
-- Agency page cap is 10,000 (the product spec omitted it).
-- ---------------------------------------------------------------------------

create or replace function public.plan_caps(p_plan text)
returns table (bot_limit int, message_limit int, page_limit int)
language sql
immutable
set search_path = public
as $$
  select limits.bot_limit, limits.message_limit, limits.page_limit
  from (
    values
      ('free'::text, 1, 100, 50),
      ('starter', 1, 1500, 500),
      ('pro', 3, 5000, 2000),
      ('agency', 15, 20000, 10000)
  ) as limits(plan_name, bot_limit, message_limit, page_limit)
  where limits.plan_name = coalesce(p_plan, 'free');
$$;

create or replace function public.is_workspace_member(wid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.workspace_members as member
    where member.workspace_id = wid
      and member.user_id = auth.uid()
      and member.status = 'active'
  );
$$;

create or replace function public.is_workspace_owner(wid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.workspace_members as member
    where member.workspace_id = wid
      and member.user_id = auth.uid()
      and member.role = 'owner'
      and member.status = 'active'
  );
$$;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger workspaces_set_updated_at
  before update on public.workspaces
  for each row execute function public.set_updated_at();

create trigger bots_set_updated_at
  before update on public.bots
  for each row execute function public.set_updated_at();

create trigger sources_set_updated_at
  before update on public.sources
  for each row execute function public.set_updated_at();

create trigger subscriptions_set_updated_at
  before update on public.subscriptions
  for each row execute function public.set_updated_at();

create trigger whatsapp_set_updated_at
  before update on public.whatsapp_connections
  for each row execute function public.set_updated_at();

create trigger jobs_set_updated_at
  before update on public.jobs
  for each row execute function public.set_updated_at();

-- Blocks client updates of plan and slug even if an update policy is added later.
-- security invoker so current_user stays "authenticated" for user requests.
create or replace function public.protect_workspace_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user = 'authenticated' then
    if new.plan is distinct from old.plan then
      raise exception 'plan cannot be changed from the client';
    end if;
    if new.slug is distinct from old.slug then
      raise exception 'slug cannot be changed from the client';
    end if;
  end if;
  return new;
end;
$$;

create trigger workspaces_protect_fields
  before update on public.workspaces
  for each row execute function public.protect_workspace_fields();

create or replace function public.protect_member_row()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  remaining_owners int;
begin
  if tg_op = 'DELETE' then
    if old.role = 'owner' and old.status = 'active' then
      select count(*) into remaining_owners
      from public.workspace_members
      where workspace_id = old.workspace_id
        and role = 'owner'
        and status = 'active'
        and id <> old.id;
      if remaining_owners = 0 then
        raise exception 'workspace must keep an active owner';
      end if;
    end if;
    return old;
  end if;

  if current_user = 'authenticated' then
    if old.user_id is not null and new.user_id is distinct from old.user_id then
      raise exception 'member account cannot be reassigned';
    end if;
    if old.status = 'active' and new.email is distinct from old.email then
      raise exception 'active member email cannot be changed';
    end if;
  end if;

  if old.role = 'owner' and old.status = 'active'
     and (new.role <> 'owner' or new.status <> 'active') then
    select count(*) into remaining_owners
    from public.workspace_members
    where workspace_id = old.workspace_id
      and role = 'owner'
      and status = 'active'
      and id <> old.id;
    if remaining_owners = 0 then
      raise exception 'workspace must keep an active owner';
    end if;
  end if;

  return new;
end;
$$;

create trigger workspace_members_protect
  before update or delete on public.workspace_members
  for each row execute function public.protect_member_row();

-- Free workspaces cannot turn off the badge or enable paid-only bot fields.
-- Higher plans drop the fields they have not paid for. Bot and page caps are
-- enforced on insert so a later client cannot bypass them.
create or replace function public.enforce_bot_plan_limits()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_plan text;
  v_caps record;
  v_bots int;
begin
  if new.workspace_id is null then
    return new;
  end if;

  select plan into v_plan from public.workspaces where id = new.workspace_id;
  select * into v_caps from public.plan_caps(coalesce(v_plan, 'free'));

  if coalesce(v_plan, 'free') = 'free' then
    new.show_branding := true;
    new.custom_logo_url := null;
    new.widget_host := null;
    new.lead_capture_enabled := false;
    new.lead_webhook_url := null;
  elsif v_plan = 'starter' then
    new.custom_logo_url := null;
    new.widget_host := null;
    new.lead_webhook_url := null;
  elsif v_plan = 'pro' then
    new.custom_logo_url := null;
    new.widget_host := null;
  end if;

  if tg_op = 'INSERT' and not new.is_demo then
    select count(*) into v_bots
    from public.bots
    where workspace_id = new.workspace_id
      and not is_demo;
    if v_bots >= v_caps.bot_limit then
      raise exception 'bot limit reached';
    end if;
  end if;

  return new;
end;
$$;

create trigger bots_enforce_plan
  before insert or update on public.bots
  for each row execute function public.enforce_bot_plan_limits();

create or replace function public.enforce_page_cap()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_plan text;
  v_caps record;
  v_pages int;
  entering boolean;
begin
  if new.workspace_id is null or new.kind <> 'url' then
    return new;
  end if;

  entering := new.status in ('pending', 'fetching', 'ready')
    and (
      tg_op = 'INSERT'
      or old.kind <> 'url'
      or old.status not in ('pending', 'fetching', 'ready')
      or old.workspace_id is distinct from new.workspace_id
    );

  if not entering then
    return new;
  end if;

  select plan into v_plan from public.workspaces where id = new.workspace_id;
  select * into v_caps from public.plan_caps(coalesce(v_plan, 'free'));

  select count(*) into v_pages
  from public.sources
  where workspace_id = new.workspace_id
    and kind = 'url'
    and status in ('pending', 'fetching', 'ready')
    and id <> new.id;

  if v_pages >= v_caps.page_limit then
    raise exception 'page limit reached';
  end if;

  return new;
end;
$$;

create trigger sources_enforce_page_cap
  before insert or update on public.sources
  for each row execute function public.enforce_page_cap();

create or replace function public.create_workspace(p_name text, p_slug text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_email text;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  v_email := lower(coalesce(auth.jwt() ->> 'email', ''));
  if v_email = '' then
    raise exception 'account email is required';
  end if;

  if p_name is null or char_length(trim(p_name)) < 2 or char_length(trim(p_name)) > 80 then
    raise exception 'invalid workspace name';
  end if;

  if p_slug is null or p_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' or char_length(p_slug) > 60 then
    raise exception 'invalid workspace slug';
  end if;

  insert into public.workspaces (name, slug)
  values (trim(p_name), p_slug)
  returning id into v_id;

  insert into public.workspace_members (workspace_id, user_id, email, role, status, accepted_at)
  values (v_id, auth.uid(), v_email, 'owner', 'active', now());

  insert into public.subscriptions (workspace_id, provider, plan, billing_interval, status, currency)
  values (v_id, 'none', 'free', 'none', 'free', 'usd');

  insert into public.audit_log (workspace_id, actor_id, action, entity_type, entity_id)
  values (v_id, auth.uid(), 'workspace.created', 'workspace', v_id);

  return v_id;
end;
$$;

create or replace function public.rename_workspace(p_workspace_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if not public.is_workspace_owner(p_workspace_id) then
    raise exception 'not allowed';
  end if;
  if p_name is null or char_length(trim(p_name)) < 2 or char_length(trim(p_name)) > 80 then
    raise exception 'invalid workspace name';
  end if;

  update public.workspaces
  set name = trim(p_name)
  where id = p_workspace_id;

  insert into public.audit_log (workspace_id, actor_id, action, entity_type, entity_id, metadata)
  values (
    p_workspace_id,
    auth.uid(),
    'workspace.renamed',
    'workspace',
    p_workspace_id,
    jsonb_build_object('name', trim(p_name))
  );
end;
$$;

create or replace function public.accept_invite(p_token text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_member public.workspace_members%rowtype;
  v_hash text;
  v_email text;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if p_token is null or char_length(p_token) < 20 or char_length(p_token) > 200 then
    raise exception 'invite not found';
  end if;

  v_email := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_hash := encode(digest(p_token, 'sha256'), 'hex');

  select * into v_member
  from public.workspace_members
  where invite_token_hash = v_hash
    and status = 'invited'
  for update;

  if not found then
    raise exception 'invite not found';
  end if;

  if lower(v_member.email) <> v_email then
    raise exception 'invite email does not match signed-in account';
  end if;

  update public.workspace_members
  set user_id = auth.uid(),
      status = 'active',
      accepted_at = now(),
      invite_token_hash = null
  where id = v_member.id;

  insert into public.audit_log (workspace_id, actor_id, action, entity_type, entity_id)
  values (v_member.workspace_id, auth.uid(), 'member.accepted', 'workspace_member', v_member.id);

  return v_member.workspace_id;
end;
$$;

create or replace function public.workspace_usage(p_workspace_id uuid)
returns table (
  plan text,
  bots int,
  pages int,
  messages int,
  bot_cap int,
  page_cap int,
  message_cap int
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_plan text;
  v_caps record;
  v_period date := (date_trunc('month', (now() at time zone 'utc')))::date;
begin
  if auth.uid() is null or not public.is_workspace_member(p_workspace_id) then
    raise exception 'not allowed';
  end if;

  select w.plan into v_plan from public.workspaces as w where w.id = p_workspace_id;
  select * into v_caps from public.plan_caps(coalesce(v_plan, 'free'));

  return query
  select
    coalesce(v_plan, 'free'),
    (
      select count(*)::int
      from public.bots as bot
      where bot.workspace_id = p_workspace_id
        and not bot.is_demo
    ),
    (
      select count(*)::int
      from public.sources as source
      where source.workspace_id = p_workspace_id
        and source.kind = 'url'
        and source.status in ('pending', 'fetching', 'ready')
    ),
    coalesce((
      select counter.messages_count
      from public.usage_counters as counter
      where counter.workspace_id = p_workspace_id
        and counter.period_start = v_period
    ), 0)::int,
    v_caps.bot_limit,
    v_caps.page_limit,
    v_caps.message_limit;
end;
$$;

-- Increments the monthly message counter. Returns allowed=false when the
-- workspace is already at the cap and does not increment past it.
-- auth.role() is used because security definer changes current_user.
create or replace function public.consume_message(p_workspace_id uuid)
returns table (allowed boolean, messages int, message_cap int)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan text;
  v_caps record;
  v_period date := (date_trunc('month', (now() at time zone 'utc')))::date;
  v_count int;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and session_user not in ('postgres', 'supabase_admin') then
    raise exception 'not allowed';
  end if;

  select plan into v_plan from public.workspaces where id = p_workspace_id;
  if v_plan is null then
    raise exception 'workspace not found';
  end if;
  select * into v_caps from public.plan_caps(v_plan);

  insert into public.usage_counters (workspace_id, period_start, messages_count)
  values (p_workspace_id, v_period, 0)
  on conflict (workspace_id, period_start) do nothing;

  select counter.messages_count into v_count
  from public.usage_counters as counter
  where counter.workspace_id = p_workspace_id
    and counter.period_start = v_period
  for update;

  if v_count >= v_caps.message_limit then
    return query select false, v_count, v_caps.message_limit;
    return;
  end if;

  update public.usage_counters as counter
  set messages_count = counter.messages_count + 1
  where counter.workspace_id = p_workspace_id
    and counter.period_start = v_period
  returning counter.messages_count into v_count;

  return query select true, v_count, v_caps.message_limit;
end;
$$;

-- True only for the first caller in the UTC month, so the limit email sends once.
create or replace function public.claim_limit_notification(p_workspace_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period date := (date_trunc('month', (now() at time zone 'utc')))::date;
  v_updated int;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and session_user not in ('postgres', 'supabase_admin') then
    raise exception 'not allowed';
  end if;

  insert into public.usage_counters (workspace_id, period_start, messages_count)
  values (p_workspace_id, v_period, 0)
  on conflict (workspace_id, period_start) do nothing;

  update public.usage_counters
  set limit_notified_at = now()
  where workspace_id = p_workspace_id
    and period_start = v_period
    and limit_notified_at is null;

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

create or replace function public.match_chunks(
  p_bot_id uuid,
  p_query vector(1536),
  p_match_count int,
  p_min_similarity float
)
returns table (
  id uuid,
  content text,
  source_url text,
  title text,
  similarity float
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select
    chunk.id,
    chunk.content,
    chunk.source_url,
    chunk.title,
    (1 - (chunk.embedding <=> p_query))::float as similarity
  from public.chunks as chunk
  where chunk.bot_id = p_bot_id
    and chunk.embedding is not null
    and (1 - (chunk.embedding <=> p_query)) >= p_min_similarity
  order by chunk.embedding <=> p_query
  limit greatest(1, least(coalesce(p_match_count, 5), 20));
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- Public functions are exposed by PostgREST. Revoke the default public grant
-- and hand back only what each role needs.
-- ---------------------------------------------------------------------------

revoke all on function public.plan_caps(text) from public, anon;
grant execute on function public.plan_caps(text) to authenticated, service_role;

revoke all on function public.is_workspace_member(uuid) from public, anon;
grant execute on function public.is_workspace_member(uuid) to authenticated, service_role;

revoke all on function public.is_workspace_owner(uuid) from public, anon;
grant execute on function public.is_workspace_owner(uuid) to authenticated, service_role;

revoke all on function public.create_workspace(text, text) from public, anon;
grant execute on function public.create_workspace(text, text) to authenticated, service_role;

revoke all on function public.rename_workspace(uuid, text) from public, anon;
grant execute on function public.rename_workspace(uuid, text) to authenticated, service_role;

revoke all on function public.accept_invite(text) from public, anon;
grant execute on function public.accept_invite(text) to authenticated, service_role;

revoke all on function public.workspace_usage(uuid) from public, anon;
grant execute on function public.workspace_usage(uuid) to authenticated, service_role;

revoke all on function public.consume_message(uuid) from public, anon, authenticated;
grant execute on function public.consume_message(uuid) to service_role;

revoke all on function public.claim_limit_notification(uuid) from public, anon, authenticated;
grant execute on function public.claim_limit_notification(uuid) to service_role;

revoke all on function public.match_chunks(uuid, vector, int, float) from public, anon, authenticated;
grant execute on function public.match_chunks(uuid, vector, int, float) to service_role;

-- ---------------------------------------------------------------------------
-- Row level security
-- The service role bypasses RLS and is the only path for webhooks, the job
-- worker, demo bots, and WhatsApp token writes.
-- ---------------------------------------------------------------------------

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.bots enable row level security;
alter table public.sources enable row level security;
alter table public.chunks enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.leads enable row level security;
alter table public.unanswered_questions enable row level security;
alter table public.usage_counters enable row level security;
alter table public.subscriptions enable row level security;
alter table public.whatsapp_connections enable row level security;
alter table public.api_keys enable row level security;
alter table public.audit_log enable row level security;
alter table public.jobs enable row level security;
alter table public.llm_calls enable row level security;
alter table public.rate_limits enable row level security;

create policy workspaces_select on public.workspaces
  for select to authenticated
  using (public.is_workspace_member(id));

create policy workspaces_delete on public.workspaces
  for delete to authenticated
  using (public.is_workspace_owner(id));

create policy members_select on public.workspace_members
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

create policy members_insert on public.workspace_members
  for insert to authenticated
  with check (
    public.is_workspace_owner(workspace_id)
    and status = 'invited'
    and role = 'member'
    and user_id is null
  );

create policy members_update on public.workspace_members
  for update to authenticated
  using (public.is_workspace_owner(workspace_id))
  with check (public.is_workspace_owner(workspace_id));

create policy members_delete on public.workspace_members
  for delete to authenticated
  using (public.is_workspace_owner(workspace_id));

create policy bots_member_all on public.bots
  for all to authenticated
  using (workspace_id is not null and public.is_workspace_member(workspace_id))
  with check (workspace_id is not null and public.is_workspace_member(workspace_id));

create policy sources_member_all on public.sources
  for all to authenticated
  using (workspace_id is not null and public.is_workspace_member(workspace_id))
  with check (workspace_id is not null and public.is_workspace_member(workspace_id));

create policy chunks_member_all on public.chunks
  for all to authenticated
  using (workspace_id is not null and public.is_workspace_member(workspace_id))
  with check (workspace_id is not null and public.is_workspace_member(workspace_id));

create policy conversations_member_all on public.conversations
  for all to authenticated
  using (workspace_id is not null and public.is_workspace_member(workspace_id))
  with check (workspace_id is not null and public.is_workspace_member(workspace_id));

create policy messages_member_all on public.messages
  for all to authenticated
  using (workspace_id is not null and public.is_workspace_member(workspace_id))
  with check (workspace_id is not null and public.is_workspace_member(workspace_id));

create policy leads_member_all on public.leads
  for all to authenticated
  using (workspace_id is not null and public.is_workspace_member(workspace_id))
  with check (workspace_id is not null and public.is_workspace_member(workspace_id));

create policy unanswered_member_all on public.unanswered_questions
  for all to authenticated
  using (workspace_id is not null and public.is_workspace_member(workspace_id))
  with check (workspace_id is not null and public.is_workspace_member(workspace_id));

create policy usage_select on public.usage_counters
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

create policy subscriptions_select on public.subscriptions
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

create policy whatsapp_select on public.whatsapp_connections
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

create policy api_keys_owner_select on public.api_keys
  for select to authenticated
  using (public.is_workspace_owner(workspace_id));

create policy audit_select on public.audit_log
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

create policy audit_insert on public.audit_log
  for insert to authenticated
  with check (
    public.is_workspace_member(workspace_id)
    and actor_id = auth.uid()
  );

-- jobs, llm_calls, and rate_limits have no policies. Authenticated and anon
-- cannot read them. The service role bypasses RLS.

revoke all on table public.jobs from anon, authenticated;
revoke all on table public.llm_calls from anon, authenticated;
revoke all on table public.rate_limits from anon, authenticated;

-- Token ciphertext never goes to the browser. Phase 6 writes it with the service role.
revoke all on table public.whatsapp_connections from anon, authenticated;
grant select (
  id,
  workspace_id,
  bot_id,
  phone_number_id,
  waba_id,
  display_phone,
  status,
  created_at,
  updated_at
) on public.whatsapp_connections to authenticated;
