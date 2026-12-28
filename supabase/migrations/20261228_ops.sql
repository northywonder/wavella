-- YT Wave Music — Operations migration (safe to run multiple times)
--
-- 1. Daily in-database backup via pg_cron into a private schema.
--    IMPORTANT: This protects against wrong deletes or accidental updates inside
--    the database, NOT against losing the whole Supabase project.
--    Personal data deleted by request lives in private.daily_backups for at most 14 days.
-- 2. Daily pg_cron job that deletes profiles of trials ended > 90 days ago.
-- 3. revoke_shopier_order / restore_shopier_order for refunds and mistakes.
-- 4. delete_customer_data for privacy requests (license keeps working).
-- 5. One-time clean-up of " (email)" from existing Shopier license notes.

create extension if not exists pg_cron;

-- 1. Private backup schema and table (never snapshots profile_secrets)
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.daily_backups (
  backup_day date not null,
  table_name text not null,
  rows jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  primary key (backup_day, table_name)
);

alter table private.daily_backups enable row level security;
revoke all on table private.daily_backups from public, anon, authenticated;

create or replace function private.take_daily_backup()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'UTC')::date;
begin
  -- Replaces today's snapshot if run again. Never includes profile_secrets.
  insert into private.daily_backups (backup_day, table_name, rows, created_at)
  values (
    v_day,
    'pro_licenses',
    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.pro_licenses t),
    now()
  )
  on conflict (backup_day, table_name)
  do update set rows = excluded.rows, created_at = excluded.created_at;

  insert into private.daily_backups (backup_day, table_name, rows, created_at)
  values (
    v_day,
    'shopier_orders',
    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.shopier_orders t),
    now()
  )
  on conflict (backup_day, table_name)
  do update set rows = excluded.rows, created_at = excluded.created_at;

  insert into private.daily_backups (backup_day, table_name, rows, created_at)
  values (
    v_day,
    'profiles',
    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.profiles t),
    now()
  )
  on conflict (backup_day, table_name)
  do update set rows = excluded.rows, created_at = excluded.created_at;

  insert into private.daily_backups (backup_day, table_name, rows, created_at)
  values (
    v_day,
    'friendships',
    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.friendships t),
    now()
  )
  on conflict (backup_day, table_name)
  do update set rows = excluded.rows, created_at = excluded.created_at;

  -- Keeps at most 14 daily snapshots (personal data deleted by request expires within 14 days).
  delete from private.daily_backups
  where backup_day <= v_day - 14;
end;
$$;
revoke all on function private.take_daily_backup() from public, anon, authenticated;

-- 2. Purge profiles of trials that ended more than 90 days ago
create or replace function private.purge_expired_trial_profiles()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer := 0;
begin
  delete from public.profiles p
  using public.pro_licenses l
  where l.nick = p.nick
    and l.trial_ends_at < now() - interval '90 days';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
revoke all on function private.purge_expired_trial_profiles() from public, anon, authenticated;

-- Schedule jobs (cron.schedule with a job name replaces any existing job with that name)
select cron.schedule(
  'ytwave-daily-backup',
  '15 3 * * *',
  $$select private.take_daily_backup()$$
);

select cron.schedule(
  'ytwave-purge-expired-trials',
  '30 3 * * *',
  $$select private.purge_expired_trial_profiles()$$
);

-- 3. Refund / mistake helpers (postgres and service_role only)
create or replace function public.revoke_shopier_order(p_order_id text, p_reason text default '')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_id text := btrim(coalesce(p_order_id, ''));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_raw_keys text;
  v_keys text[];
  v_tag text;
  v_count integer := 0;
begin
  if v_order_id = '' then
    return 0;
  end if;

  select license_key into v_raw_keys
  from public.shopier_orders
  where order_id = v_order_id;

  if not found or coalesce(btrim(v_raw_keys), '') = '' then
    return 0;
  end if;

  select array_agg(upper(btrim(k)))
  into v_keys
  from unnest(string_to_array(v_raw_keys, ',')) as k
  where btrim(k) <> '';

  if v_keys is null or array_length(v_keys, 1) is null then
    return 0;
  end if;

  v_tag := format(
    '[revoked %s%s]',
    to_char(now() at time zone 'UTC', 'YYYY-MM-DD'),
    case when v_reason <> '' then ': ' || v_reason else '' end
  );

  update public.pro_licenses
  set is_active = false,
      note = case when note = '' then v_tag else note || ' ' || v_tag end
  where license_key = any(v_keys)
    and is_active = true;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.revoke_shopier_order(text, text) from public, anon, authenticated;
grant execute on function public.revoke_shopier_order(text, text) to service_role;

create or replace function public.restore_shopier_order(p_order_id text, p_reason text default '')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_id text := btrim(coalesce(p_order_id, ''));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_raw_keys text;
  v_keys text[];
  v_tag text;
  v_count integer := 0;
begin
  if v_order_id = '' then
    return 0;
  end if;

  select license_key into v_raw_keys
  from public.shopier_orders
  where order_id = v_order_id;

  if not found or coalesce(btrim(v_raw_keys), '') = '' then
    return 0;
  end if;

  select array_agg(upper(btrim(k)))
  into v_keys
  from unnest(string_to_array(v_raw_keys, ',')) as k
  where btrim(k) <> '';

  if v_keys is null or array_length(v_keys, 1) is null then
    return 0;
  end if;

  v_tag := format(
    '[restored %s%s]',
    to_char(now() at time zone 'UTC', 'YYYY-MM-DD'),
    case when v_reason <> '' then ': ' || v_reason else '' end
  );

  update public.pro_licenses
  set is_active = true,
      note = case when note = '' then v_tag else note || ' ' || v_tag end
  where license_key = any(v_keys)
    and is_active = false;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.restore_shopier_order(text, text) from public, anon, authenticated;
grant execute on function public.restore_shopier_order(text, text) to service_role;

-- 4. Privacy request helper (blanks buyer info, strips email from license note, keeps license active)
create or replace function public.delete_customer_data(p_order_id text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_id text := btrim(coalesce(p_order_id, ''));
  v_raw_keys text;
  v_keys text[];
  v_count integer := 0;
begin
  if v_order_id = '' then
    return 0;
  end if;

  select license_key into v_raw_keys
  from public.shopier_orders
  where order_id = v_order_id;

  if not found then
    return 0;
  end if;

  update public.shopier_orders
  set buyer_name = '',
      buyer_email = ''
  where order_id = v_order_id
    and (buyer_name <> '' or buyer_email <> '');

  if coalesce(btrim(v_raw_keys), '') <> '' then
    select array_agg(upper(btrim(k)))
    into v_keys
    from unnest(string_to_array(v_raw_keys, ',')) as k
    where btrim(k) <> '';

    if v_keys is not null and array_length(v_keys, 1) is not null then
      update public.pro_licenses
      set note = regexp_replace(note, '\s*\([^()]*@[^()]*\)', '', 'g')
      where license_key = any(v_keys)
        and note ~ '\([^()]*@[^()]*\)';
      get diagnostics v_count = row_count;
    end if;
  end if;

  return v_count;
end;
$$;
revoke all on function public.delete_customer_data(text) from public, anon, authenticated;
grant execute on function public.delete_customer_data(text) to service_role;

-- 5. One-time clean-up: remove " (email)" from existing Shopier license notes
update public.pro_licenses
set note = regexp_replace(note, ' \([^()]*@[^()]*\)', '', 'g')
where note like 'Shopier #%'
  and note ~ ' \([^()]*@[^()]*\)';
