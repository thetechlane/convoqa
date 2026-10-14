-- Phase 2 crawl support. Run this after 0001_init.sql.
-- Adds the page body used for re-sync, a per-bot URL uniqueness guard,
-- and service-role functions the cron worker uses to claim jobs.

alter table public.sources
  add column if not exists body text;

alter table public.sources
  drop constraint if exists sources_body_len;

alter table public.sources
  add constraint sources_body_len check (body is null or char_length(body) between 1 and 500000);

create unique index if not exists sources_bot_url_key
  on public.sources (bot_id, url)
  where kind = 'url' and url is not null;

-- Claim a few queued jobs. SKIP LOCKED lets overlapping cron runs share the queue.
-- Jobs left running after a crashed invocation are requeued once the lock is stale.
create or replace function public.claim_jobs(p_limit int, p_workspace_id uuid default null)
returns setof public.jobs
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'service_role'
     and session_user not in ('postgres', 'supabase_admin') then
    raise exception 'not allowed';
  end if;

  if p_limit is null or p_limit < 1 or p_limit > 10 then
    raise exception 'invalid claim limit';
  end if;

  update public.jobs
  set status = case when attempts >= max_attempts then 'failed' else 'queued' end,
      last_error = coalesce(last_error, 'worker stopped before finishing'),
      locked_at = null,
      run_after = now(),
      updated_at = now()
  where status = 'running'
    and locked_at < now() - interval '10 minutes'
    and (p_workspace_id is null or workspace_id = p_workspace_id);

  return query
  with picked as (
    select id
    from public.jobs
    where status = 'queued'
      and run_after <= now()
      and (p_workspace_id is null or workspace_id = p_workspace_id)
    order by created_at
    for update skip locked
    limit p_limit
  )
  update public.jobs as job
  set status = 'running',
      locked_at = now(),
      attempts = job.attempts + 1,
      updated_at = now()
  from picked
  where job.id = picked.id
  returning job.*;
end;
$$;

-- Serialized counter updates for a discover job. Parallel page fetches must not
-- lose each other's increments.
create or replace function public.bump_crawl_progress(
  p_job_id uuid,
  p_found int,
  p_done int,
  p_failed int,
  p_current_url text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payload jsonb;
begin
  if auth.role() is distinct from 'service_role'
     and session_user not in ('postgres', 'supabase_admin') then
    raise exception 'not allowed';
  end if;

  select payload into v_payload
  from public.jobs
  where id = p_job_id
  for update;

  if v_payload is null then
    return;
  end if;

  update public.jobs
  set payload = v_payload || jsonb_build_object(
        'pagesFound', coalesce((v_payload ->> 'pagesFound')::int, 0) + coalesce(p_found, 0),
        'pagesDone', coalesce((v_payload ->> 'pagesDone')::int, 0) + coalesce(p_done, 0),
        'pagesFailed', coalesce((v_payload ->> 'pagesFailed')::int, 0) + coalesce(p_failed, 0),
        'currentUrl', coalesce(p_current_url, v_payload ->> 'currentUrl')
      ),
      updated_at = now()
  where id = p_job_id;
end;
$$;

revoke all on function public.claim_jobs(int, uuid) from public, anon, authenticated;
revoke all on function public.bump_crawl_progress(uuid, int, int, int, text) from public, anon, authenticated;
grant execute on function public.claim_jobs(int, uuid) to service_role;
grant execute on function public.bump_crawl_progress(uuid, int, int, int, text) to service_role;

-- Original PDF and DOCX files. The service role uploads them. Signed-in users
-- do not get a storage policy; the worker reads the file back itself.
insert into storage.buckets (id, name, public)
values ('bot-sources', 'bot-sources', false)
on conflict (id) do nothing;
