-- v1.6.0: the Friends nick belongs to the Pro license instead of one PC.
-- Entering the license on a new PC signs the nick back in.

-- Reset: earlier nicks were tied to a random secret on one PC and have no license
delete from public.profiles;

-- Left over from before secrets were hashed. It was NOT NULL without a default,
-- so every create_profile call failed.
alter table public.profiles drop column if exists device_secret;

alter table public.pro_licenses
  add column if not exists nick text unique references public.profiles(nick) on delete set null,
  add column if not exists moved_at timestamptz;

-- One secret per device, so a license with several devices can use its nick on all of them
alter table public.profile_secrets add column if not exists device_id text not null default '';
alter table public.profile_secrets drop constraint if exists profile_secrets_pkey;
alter table public.profile_secrets add constraint profile_secrets_pkey primary key (nick, device_id);

-- Friends access ends as soon as the license is revoked or moved to another PC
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
      and l.is_active
      and l.activated_devices ? s.device_id
  );
$$;
revoke all on function public._verify_profile_secret(text, text) from public, anon, authenticated;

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
  if not found or not v_row.is_active or not (v_row.activated_devices ? v_dev) then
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
revoke all on function public.nick_session(text, text, text, text, boolean) from public;
grant execute on function public.nick_session(text, text, text, text, boolean) to anon, authenticated;

-- Nicks are only created through a license now
revoke all on function public.create_profile(text, text, boolean) from public, anon, authenticated;

-- A full license can move to a new PC once every 30 days (reinstalled Windows, new computer)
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

  if v_row.activated_devices ? v_dev then
    return jsonb_build_object('ok', true, 'status', 'already_active', 'is_comp', v_row.is_comp);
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
    return jsonb_build_object('ok', true, 'status', 'moved', 'is_comp', v_row.is_comp);
  end if;

  update public.pro_licenses
  set activated_devices = activated_devices || to_jsonb(v_dev),
      activated_at = coalesce(activated_at, now())
  where id = v_row.id;

  return jsonb_build_object('ok', true, 'status', 'activated', 'is_comp', v_row.is_comp);
end;
$$;
