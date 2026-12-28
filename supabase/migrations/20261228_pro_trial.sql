-- v2.0.0: 30-day free Pro trial, one per PC.
-- A trial is a license row with an end date, so every Pro check works the same for both.

alter table public.pro_licenses add column if not exists trial_ends_at timestamptz;
-- SHA-256 made by the app from an app-specific prefix and the Windows machine id
alter table public.pro_licenses add column if not exists trial_machine text unique;

create or replace function public._license_live(p_active boolean, p_trial_ends timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_active and (p_trial_ends is null or p_trial_ends > now());
$$;
revoke all on function public._license_live(boolean, timestamptz) from public, anon, authenticated;

-- Friends access ends as soon as the license is revoked, moved to another PC or its trial is over
create or replace function public._verify_profile_secret(p_nick text, p_secret text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profile_secrets s
    join public.pro_licenses l on l.nick = s.nick
    where s.nick = lower(btrim(coalesce(p_nick, '')))
      and s.secret_hash = encode(extensions.digest(btrim(coalesce(p_secret, '')), 'sha256'), 'hex')
      and public._license_live(l.is_active, l.trial_ends_at)
      and l.activated_devices ? s.device_id
  );
$$;
revoke all on function public._verify_profile_secret(text, text) from public, anon, authenticated;

-- Starts the trial of this PC, or returns the running one (after a reinstall or "Remove")
create or replace function public.start_pro_trial(p_device_id text, p_machine text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dev text := btrim(coalesce(p_device_id, ''));
  v_machine text := lower(btrim(coalesce(p_machine, '')));
  v_key text;
  v_row public.pro_licenses%rowtype;
begin
  if length(v_dev) not between 8 and 64 or v_machine !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;

  -- One at a time: the same PC cannot get two trials and the hourly limit is exact
  perform pg_advisory_xact_lock(hashtext('start_pro_trial'));

  select * into v_row from public.pro_licenses where trial_machine = v_machine for update;
  if found then
    if not public._license_live(v_row.is_active, v_row.trial_ends_at) then
      return jsonb_build_object('ok', false, 'error', 'trial_used');
    end if;
    if not (v_row.activated_devices ? v_dev) then
      update public.pro_licenses set activated_devices = jsonb_build_array(v_dev) where id = v_row.id;
    end if;
    return jsonb_build_object(
      'ok', true, 'key', v_row.license_key,
      'trial_ends', extract(epoch from v_row.trial_ends_at)::bigint
    );
  end if;

  -- Anyone can call this, so a script must not be able to fill the table
  if (select count(*) from public.pro_licenses
      where trial_machine is not null and created_at > now() - interval '1 hour') >= 100 then
    return jsonb_build_object('ok', false, 'error', 'trial_busy');
  end if;

  -- Nicks of trials that ended long ago without a purchase become free again
  delete from public.profiles p
  using public.pro_licenses l
  where l.nick = p.nick and l.trial_ends_at < now() - interval '90 days';

  select g.license_key into v_key from public.generate_pro_keys(1, 'Trial', false, 1) g;
  update public.pro_licenses
  set trial_machine = v_machine,
      trial_ends_at = now() + interval '30 days',
      activated_devices = jsonb_build_array(v_dev),
      activated_at = now()
  where license_key = v_key and trial_machine is null and activated_at is null
  returning * into v_row;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'trial_busy');
  end if;

  return jsonb_build_object(
    'ok', true, 'key', v_row.license_key,
    'trial_ends', extract(epoch from v_row.trial_ends_at)::bigint
  );
end;
$$;

-- A paid license takes over the nick (and so the friends) of the trial used on the same device
create or replace function public._adopt_trial_nick(p_license uuid, p_dev text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trial uuid;
  v_nick text;
begin
  if not exists (
    select 1 from public.pro_licenses where id = p_license and nick is null and trial_ends_at is null
  ) then
    return;
  end if;
  select id, nick into v_trial, v_nick
  from public.pro_licenses
  where trial_ends_at is not null and nick is not null and activated_devices ? p_dev
  order by trial_ends_at desc
  limit 1
  for update;
  if not found then
    return;
  end if;
  -- The nick is unique: it has to leave the trial first
  update public.pro_licenses set nick = null where id = v_trial;
  update public.pro_licenses set nick = v_nick where id = p_license;
end;
$$;
revoke all on function public._adopt_trial_nick(uuid, text) from public, anon, authenticated;

-- Pro license activation (a full license can move to a new PC once every 30 days, a trial cannot)
create or replace function public.activate_pro_license(p_key text, p_device_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := upper(btrim(coalesce(p_key, '')));
  v_dev text := btrim(coalesce(p_device_id, ''));
  v_row public.pro_licenses%rowtype;
begin
  if v_key = '' or v_dev = '' then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;

  select * into v_row
  from public.pro_licenses
  where license_key = v_key
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if not v_row.is_active then
    return jsonb_build_object('ok', false, 'error', 'revoked');
  end if;

  if v_row.trial_ends_at is not null then
    if v_row.trial_ends_at <= now() then
      return jsonb_build_object('ok', false, 'error', 'trial_ended');
    end if;
    if not (v_row.activated_devices ? v_dev) then
      return jsonb_build_object('ok', false, 'error', 'max_activations_reached');
    end if;
  end if;

  if v_row.activated_devices ? v_dev then
    perform public._adopt_trial_nick(v_row.id, v_dev);
    return jsonb_build_object(
      'ok', true, 'status', 'already_active', 'is_comp', v_row.is_comp,
      'trial_ends', extract(epoch from v_row.trial_ends_at)::bigint
    );
  end if;

  if jsonb_array_length(v_row.activated_devices) >= v_row.max_activations then
    if v_row.moved_at > now() - interval '30 days' then
      return jsonb_build_object('ok', false, 'error', 'max_activations_reached');
    end if;
    -- The oldest device makes room for the new one
    update public.pro_licenses
    set activated_devices = (activated_devices - 0) || to_jsonb(v_dev),
        moved_at = now()
    where id = v_row.id;
    perform public._adopt_trial_nick(v_row.id, v_dev);
    return jsonb_build_object('ok', true, 'status', 'moved', 'is_comp', v_row.is_comp);
  end if;

  update public.pro_licenses
  set activated_devices = activated_devices || to_jsonb(v_dev),
      activated_at = coalesce(activated_at, now())
  where id = v_row.id;
  perform public._adopt_trial_nick(v_row.id, v_dev);

  return jsonb_build_object('ok', true, 'status', 'activated', 'is_comp', v_row.is_comp);
end;
$$;

-- Asked by the app at startup and once a day
create or replace function public.verify_pro_license(p_key text, p_device_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := upper(btrim(coalesce(p_key, '')));
  v_dev text := btrim(coalesce(p_device_id, ''));
  v_row public.pro_licenses%rowtype;
begin
  if v_key = '' or v_dev = '' then
    return jsonb_build_object('ok', true, 'valid', false);
  end if;

  select * into v_row
  from public.pro_licenses
  where license_key = v_key;

  if not found or not v_row.is_active then
    return jsonb_build_object('ok', true, 'valid', false);
  end if;

  if v_row.trial_ends_at <= now() then
    return jsonb_build_object('ok', true, 'valid', false, 'reason', 'trial_ended');
  end if;

  return jsonb_build_object(
    'ok', true,
    'valid', (v_row.activated_devices ? v_dev),
    'is_comp', v_row.is_comp,
    'trial_ends', extract(epoch from v_row.trial_ends_at)::bigint
  );
end;
$$;

-- Signs this device in to the nick of its license, or claims p_nick if the license has none yet
create or replace function public.nick_session(
  p_key text, p_device_id text, p_secret text, p_nick text default '', p_share boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := upper(btrim(coalesce(p_key, '')));
  v_dev text := btrim(coalesce(p_device_id, ''));
  v_secret text := btrim(coalesce(p_secret, ''));
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_row public.pro_licenses%rowtype;
begin
  if v_key = '' or v_dev = '' or length(v_secret) not between 12 and 200 then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;

  select * into v_row from public.pro_licenses where license_key = v_key for update;
  if not found or not public._license_live(v_row.is_active, v_row.trial_ends_at)
     or not (v_row.activated_devices ? v_dev) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  if v_row.nick is not null then
    v_nick := v_row.nick;
  elsif v_nick = '' then
    return jsonb_build_object('ok', true, 'nick', '');
  elsif v_nick !~ '^[a-z0-9_]{3,24}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  else
    insert into public.profiles (nick, share_activity)
    values (v_nick, coalesce(p_share, true))
    on conflict (nick) do nothing;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'taken');
    end if;
    update public.pro_licenses set nick = v_nick where id = v_row.id;
  end if;

  -- Devices the license has left can no longer be used
  delete from public.profile_secrets
  where nick = v_nick and not (v_row.activated_devices ? device_id);

  insert into public.profile_secrets (nick, device_id, secret_hash)
  values (v_nick, v_dev, encode(extensions.digest(v_secret, 'sha256'), 'hex'))
  on conflict (nick, device_id) do update set secret_hash = excluded.secret_hash;

  return jsonb_build_object('ok', true, 'nick', v_nick);
end;
$$;

revoke all on function public.start_pro_trial(text, text) from public;
revoke all on function public.activate_pro_license(text, text) from public;
revoke all on function public.verify_pro_license(text, text) from public;
revoke all on function public.nick_session(text, text, text, text, boolean) from public;
grant execute on function public.start_pro_trial(text, text) to anon, authenticated;
grant execute on function public.activate_pro_license(text, text) to anon, authenticated;
grant execute on function public.verify_pro_license(text, text) to anon, authenticated;
grant execute on function public.nick_session(text, text, text, text, boolean) to anon, authenticated;
