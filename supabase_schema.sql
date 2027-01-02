-- Wavella — Production Supabase Schema (Zero Public Access — Hashed Secrets + Verified RPCs)

-- 1. Profiles (NO public SELECT/INSERT/UPDATE/DELETE; NO device_secret column)
create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  nick text not null unique,
  current_title text not null default '',
  current_artist text not null default '',
  current_art text not null default '',
  video_id text not null default '',
  position_sec integer not null default 0,
  duration_sec integer not null default 0,
  is_playing boolean not null default false,
  share_activity boolean not null default true,
  updated_at timestamptz not null default now()
);

-- 2. Private hashed secrets table (unreachable from anon/authenticated)
create table if not exists public.profile_secrets (
  nick text not null references public.profiles(nick) on delete cascade,
  device_id text not null default '',
  secret_hash text not null,
  created_at timestamptz not null default now(),
  primary key (nick, device_id)
);

-- 3. Friendships (NO public SELECT/INSERT/UPDATE/DELETE; strictly via RPCs)
create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_nick text not null references public.profiles(nick) on delete cascade,
  addressee_nick text not null references public.profiles(nick) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  unique (requester_nick, addressee_nick)
);

-- 4. Pro licenses (unreachable directly; verified strictly via RPCs; after profiles for FK)
create table if not exists public.pro_licenses (
  id uuid primary key default gen_random_uuid(),
  license_key text not null unique,
  note text not null default '',
  max_activations integer not null default 1 check (max_activations >= 1),
  activated_devices jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  is_comp boolean not null default false,
  nick text unique references public.profiles(nick) on delete set null,
  moved_at timestamptz,
  created_at timestamptz not null default now(),
  activated_at timestamptz
);

-- 5. Shopier orders (service role / Edge Function only)
create table if not exists public.shopier_orders (
  order_id text primary key,
  buyer_email text not null default '',
  buyer_name text not null default '',
  product_id text not null default '',
  license_key text not null,
  email_sent boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.profile_secrets enable row level security;
alter table public.friendships enable row level security;
alter table public.pro_licenses enable row level security;
alter table public.shopier_orders enable row level security;

revoke all on table public.profiles from public, anon, authenticated;
revoke all on table public.profile_secrets from public, anon, authenticated;
revoke all on table public.friendships from public, anon, authenticated;
revoke all on table public.pro_licenses from public, anon, authenticated;
revoke all on table public.shopier_orders from public, anon, authenticated;

drop policy if exists profiles_public_select on public.profiles;
drop policy if exists friendships_public_select on public.friendships;

-- Internal SHA-256 verification helper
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

-- Pro license activation (a full license can move to a new PC once every 30 days)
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

  return jsonb_build_object(
    'ok', true,
    'valid', (v_row.activated_devices ? v_dev),
    'is_comp', v_row.is_comp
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

-- Friends write RPCs

create or replace function public.update_presence(
  p_nick text, p_secret text,
  p_title text default '', p_artist text default '', p_art text default '',
  p_video_id text default '', p_pos integer default 0, p_dur integer default 0,
  p_playing boolean default false, p_share boolean default true, p_offline boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  if p_offline then
    update public.profiles
    set is_playing = false, updated_at = '1970-01-01T00:00:00Z'::timestamptz
    where nick = v_nick;
  else
    update public.profiles
    set current_title = case when p_share then left(coalesce(p_title, ''), 300) else '' end,
        current_artist = case when p_share then left(coalesce(p_artist, ''), 300) else '' end,
        current_art = case
          when p_share
            and length(coalesce(p_art, '')) <= 500
            and coalesce(p_art, '') ~ '^https://([a-z0-9-]+\.)*(googleusercontent\.com|ytimg\.com|ggpht\.com)/'
          then p_art
          else ''
        end,
        video_id = case when p_share then left(coalesce(p_video_id, ''), 20) else '' end,
        position_sec = case when p_share then greatest(0, coalesce(p_pos, 0)) else 0 end,
        duration_sec = case when p_share then greatest(0, coalesce(p_dur, 0)) else 0 end,
        is_playing = case when p_share then coalesce(p_playing, false) else false end,
        share_activity = coalesce(p_share, true),
        updated_at = now()
    where nick = v_nick;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.send_friend_request(p_nick text, p_secret text, p_target text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_target text := lower(btrim(coalesce(p_target, '')));
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  if v_target = '' or v_target = v_nick then
    return jsonb_build_object('ok', false, 'error', 'invalid_target');
  end if;
  if not exists (select 1 from public.profiles where nick = v_target) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if exists (
    select 1 from public.friendships
    where (requester_nick = v_nick and addressee_nick = v_target)
       or (requester_nick = v_target and addressee_nick = v_nick)
  ) then
    return jsonb_build_object('ok', false, 'error', 'already_exists');
  end if;
  insert into public.friendships (requester_nick, addressee_nick, status)
  values (v_nick, v_target, 'pending');
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.respond_friend_request(p_nick text, p_secret text, p_id uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  if p_accept then
    update public.friendships set status = 'accepted'
    where id = p_id and addressee_nick = v_nick and status = 'pending';
  else
    delete from public.friendships
    where id = p_id and (addressee_nick = v_nick or requester_nick = v_nick);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.delete_friendship(p_nick text, p_secret text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  delete from public.friendships
  where id = p_id and (requester_nick = v_nick or addressee_nick = v_nick);
  return jsonb_build_object('ok', true);
end;
$$;

-- Friends private read RPCs
create or replace function public.get_my_friends(p_nick text, p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_friendships jsonb;
  v_profiles jsonb;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', f.id, 'requester_nick', f.requester_nick, 'addressee_nick', f.addressee_nick,
    'status', f.status, 'created_at', f.created_at
  )), '[]'::jsonb)
  into v_friendships
  from public.friendships f
  where f.requester_nick = v_nick or f.addressee_nick = v_nick;

  select coalesce(jsonb_agg(jsonb_build_object(
    'nick', p.nick, 'current_title', p.current_title, 'current_artist', p.current_artist,
    'current_art', p.current_art, 'video_id', p.video_id, 'position_sec', p.position_sec,
    'duration_sec', p.duration_sec, 'is_playing', p.is_playing,
    'share_activity', p.share_activity, 'updated_at', p.updated_at
  )), '[]'::jsonb)
  into v_profiles
  from public.profiles p
  where exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester_nick = v_nick and f.addressee_nick = p.nick)
        or (f.addressee_nick = v_nick and f.requester_nick = p.nick))
  );

  return jsonb_build_object('ok', true, 'friendships', v_friendships, 'profiles', v_profiles);
end;
$$;

create or replace function public.get_friend_sync(p_nick text, p_secret text, p_target text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_target text := lower(btrim(coalesce(p_target, '')));
  v_profile jsonb;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  if not exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester_nick = v_nick and f.addressee_nick = v_target)
        or (f.addressee_nick = v_nick and f.requester_nick = v_target))
  ) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  select jsonb_build_object(
    'nick', p.nick, 'video_id', p.video_id, 'position_sec', p.position_sec,
    'duration_sec', p.duration_sec, 'is_playing', p.is_playing,
    'share_activity', p.share_activity, 'updated_at', p.updated_at
  )
  into v_profile
  from public.profiles p
  where p.nick = v_target;
  return jsonb_build_object('ok', true, 'profile', v_profile);
end;
$$;

revoke all on function public.activate_pro_license(text, text) from public;
revoke all on function public.verify_pro_license(text, text) from public;
revoke all on function public.nick_session(text, text, text, text, boolean) from public;
revoke all on function public.update_presence(text, text, text, text, text, text, integer, integer, boolean, boolean, boolean) from public;
revoke all on function public.send_friend_request(text, text, text) from public;
revoke all on function public.respond_friend_request(text, text, uuid, boolean) from public;
revoke all on function public.delete_friendship(text, text, uuid) from public;
revoke all on function public.get_my_friends(text, text) from public;
revoke all on function public.get_friend_sync(text, text, text) from public;

grant execute on function public.activate_pro_license(text, text) to anon, authenticated;
grant execute on function public.verify_pro_license(text, text) to anon, authenticated;
grant execute on function public.nick_session(text, text, text, text, boolean) to anon, authenticated;
grant execute on function public.update_presence(text, text, text, text, text, text, integer, integer, boolean, boolean, boolean) to anon, authenticated;
grant execute on function public.send_friend_request(text, text, text) to anon, authenticated;
grant execute on function public.respond_friend_request(text, text, uuid, boolean) to anon, authenticated;
grant execute on function public.delete_friendship(text, text, uuid) to anon, authenticated;
grant execute on function public.get_my_friends(text, text) to anon, authenticated;
grant execute on function public.get_friend_sync(text, text, text) to anon, authenticated;

-- v1.7.0: Listen Together. A host invites friends; everyone who joins follows the host's player.

create table if not exists public.listen_rooms (
  id uuid primary key default gen_random_uuid(),
  host_nick text not null unique references public.profiles(nick) on delete cascade,
  video_id text not null default '',
  title text not null default '',
  artist text not null default '',
  art text not null default '',
  position_sec double precision not null default 0,
  is_playing boolean not null default false,
  state_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);

create table if not exists public.listen_members (
  room_id uuid not null references public.listen_rooms(id) on delete cascade,
  nick text not null references public.profiles(nick) on delete cascade,
  status text not null default 'invited' check (status in ('invited', 'joined', 'declined')),
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  primary key (room_id, nick)
);
-- Nobody can follow two hosts at once
create unique index if not exists listen_members_one_room on public.listen_members (nick) where status = 'joined';

alter table public.listen_rooms enable row level security;
alter table public.listen_members enable row level security;
revoke all on table public.listen_rooms from public, anon, authenticated;
revoke all on table public.listen_members from public, anon, authenticated;

-- Removing a friend also ends listening together
create or replace function public._friendship_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.listen_members m
  using public.listen_rooms r
  where m.room_id = r.id
    and ((r.host_nick = old.requester_nick and m.nick = old.addressee_nick)
      or (r.host_nick = old.addressee_nick and m.nick = old.requester_nick));
  return old;
end;
$$;
revoke all on function public._friendship_removed() from public, anon, authenticated;
drop trigger if exists friendship_removed on public.friendships;
create trigger friendship_removed after delete on public.friendships
  for each row execute function public._friendship_removed();

-- Drops people whose app is gone, old invites and rooms nobody is left in
create or replace function public._listen_cleanup()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.listen_members
  where (status = 'joined' and seen_at < now() - interval '90 seconds')
     or (status = 'invited' and created_at < now() - interval '10 minutes')
     or (status = 'declined' and created_at < now() - interval '1 minute');
  delete from public.listen_rooms r
  where r.seen_at < now() - interval '90 seconds'
     or not exists (select 1 from public.listen_members m where m.room_id = r.id);
$$;
revoke all on function public._listen_cleanup() from public, anon, authenticated;

create or replace function public.listen_invite(p_nick text, p_secret text, p_target text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_target text := lower(btrim(coalesce(p_target, '')));
  v_room uuid;
  v_status text;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  if not exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester_nick = v_nick and f.addressee_nick = v_target)
        or (f.addressee_nick = v_nick and f.requester_nick = v_target))
  ) then
    return jsonb_build_object('ok', false, 'error', 'not_friend');
  end if;
  perform public._listen_cleanup();

  -- Hosting and following at the same time would make two players chase each other
  delete from public.listen_members where nick = v_nick and status = 'joined';

  insert into public.listen_rooms (host_nick) values (v_nick)
  on conflict (host_nick) do update set seen_at = now()
  returning id into v_room;

  select status into v_status from public.listen_members where room_id = v_room and nick = v_target;
  if v_status = 'declined' then
    return jsonb_build_object('ok', false, 'error', 'cooldown');
  end if;
  if v_status is null then
    if (select count(*) from public.listen_members where room_id = v_room and status <> 'declined') >= 5 then
      return jsonb_build_object('ok', false, 'error', 'full');
    end if;
    insert into public.listen_members (room_id, nick) values (v_room, v_target) on conflict do nothing;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.listen_respond(p_nick text, p_secret text, p_room uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  perform public._listen_cleanup();
  if not exists (
    select 1 from public.listen_members where room_id = p_room and nick = v_nick and status = 'invited'
  ) then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  if coalesce(p_accept, false) then
    delete from public.listen_rooms where host_nick = v_nick;
    delete from public.listen_members where nick = v_nick and status = 'joined';
    update public.listen_members set status = 'joined', seen_at = now()
    where room_id = p_room and nick = v_nick;
  else
    update public.listen_members set status = 'declined', created_at = now()
    where room_id = p_room and nick = v_nick;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- The host ends the room, a guest only leaves it
create or replace function public.listen_leave(p_nick text, p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  delete from public.listen_rooms where host_nick = v_nick;
  delete from public.listen_members where nick = v_nick and status = 'joined';
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.listen_kick(p_nick text, p_secret text, p_target text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  delete from public.listen_members m
  using public.listen_rooms r
  where m.room_id = r.id and r.host_nick = v_nick and m.nick = lower(btrim(coalesce(p_target, '')));
  return jsonb_build_object('ok', true);
end;
$$;

-- One heartbeat for everybody: stores the host's player state and returns the room and invites.
-- age_ms is measured by the server, so different PC clocks do not shift the position.
create or replace function public.listen_sync(p_nick text, p_secret text, p_state jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_role text := 'none';
  v_art text := coalesce(p_state->>'art', '');
  v_room public.listen_rooms%rowtype;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  update public.listen_rooms set seen_at = now() where host_nick = v_nick;
  update public.listen_members set seen_at = now() where nick = v_nick and status = 'joined';
  perform public._listen_cleanup();

  select * into v_room from public.listen_rooms where host_nick = v_nick;
  if found then
    v_role := 'host';
    if coalesce(p_state->>'video_id', '') ~ '^[A-Za-z0-9_-]{6,20}$' then
      update public.listen_rooms
      set video_id = p_state->>'video_id',
          title = left(coalesce(p_state->>'title', ''), 300),
          artist = left(coalesce(p_state->>'artist', ''), 300),
          art = case
            when length(v_art) <= 500
              and v_art ~ '^https://([a-z0-9-]+\.)*(googleusercontent\.com|ytimg\.com|ggpht\.com)/'
            then v_art else '' end,
          position_sec = greatest(0, least(86400, coalesce((p_state->>'position_sec')::double precision, 0))),
          is_playing = coalesce((p_state->>'is_playing')::boolean, false),
          state_at = now()
      where id = v_room.id
      returning * into v_room;
    end if;
  else
    select r.* into v_room
    from public.listen_rooms r
    join public.listen_members m on m.room_id = r.id
    where m.nick = v_nick and m.status = 'joined';
    if found then
      v_role := 'guest';
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'role', v_role,
    'room', case when v_role = 'none' then null else jsonb_build_object(
      'id', v_room.id, 'host', v_room.host_nick, 'video_id', v_room.video_id,
      'title', v_room.title, 'artist', v_room.artist, 'art', v_room.art,
      'position_sec', v_room.position_sec, 'is_playing', v_room.is_playing,
      'age_ms', round(extract(epoch from now() - v_room.state_at) * 1000)
    ) end,
    'members', case when v_role = 'none' then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nick', m.nick, 'status', m.status, 'online', m.seen_at > now() - interval '30 seconds'
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      where m.room_id = v_room.id and m.status <> 'declined'
    ) end,
    'invites', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'room', r.id, 'host', r.host_nick, 'title', r.title, 'artist', r.artist, 'art', r.art
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      join public.listen_rooms r on r.id = m.room_id
      where m.nick = v_nick and m.status = 'invited'
    )
  );
end;
$$;

revoke all on function public.listen_invite(text, text, text) from public;
revoke all on function public.listen_respond(text, text, uuid, boolean) from public;
revoke all on function public.listen_leave(text, text) from public;
revoke all on function public.listen_kick(text, text, text) from public;
revoke all on function public.listen_sync(text, text, jsonb) from public;
grant execute on function public.listen_invite(text, text, text) to anon, authenticated;
grant execute on function public.listen_respond(text, text, uuid, boolean) to anon, authenticated;
grant execute on function public.listen_leave(text, text) to anon, authenticated;
grant execute on function public.listen_kick(text, text, text) to anon, authenticated;
grant execute on function public.listen_sync(text, text, jsonb) to anon, authenticated;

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

-- Wavella — Operations migration (safe to run multiple times)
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

-- v2.1.0: Listen Together room join codes for free guests (no Pro, trial, nick or friend request needed).
-- Hosts still require a live Pro license (paid or trial). Installed v1.7-v2.0 clients keep working.

alter table public.listen_rooms
  add column if not exists join_code text unique;

create table if not exists public.listen_guests (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.listen_rooms(id) on delete cascade,
  name text not null,
  secret_hash text not null,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);

create unique index if not exists listen_guests_room_secret
  on public.listen_guests (room_id, secret_hash);

create index if not exists listen_guests_room_created
  on public.listen_guests (room_id, created_at);

create table if not exists public.listen_meta (
  id boolean primary key default true check (id),
  cleaned_at timestamptz not null default '1970-01-01T00:00:00Z'::timestamptz
);

insert into public.listen_meta (id) values (true) on conflict do nothing;

alter table public.listen_guests enable row level security;
alter table public.listen_meta enable row level security;
revoke all on table public.listen_guests from public, anon, authenticated;
revoke all on table public.listen_meta from public, anon, authenticated;

-- Generates a random 6-character code from 23456789ABCDEFGHJKMNPQRSTUVWXYZ (31 chars, no 0/1/I/L/O)
create or replace function public._gen_join_code()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_code text := '';
  v_bytes bytea;
  v_b integer;
  v_i integer;
begin
  while length(v_code) < 6 loop
    v_bytes := extensions.gen_random_bytes(16);
    for v_i in 0..15 loop
      v_b := get_byte(v_bytes, v_i);
      if v_b < 248 then -- 31 * 8, avoids modulo bias
        v_code := v_code || substr(v_alphabet, (v_b % 31) + 1, 1);
        exit when length(v_code) = 6;
      end if;
    end loop;
  end loop;
  return v_code;
end;
$$;
revoke all on function public._gen_join_code() from public, anon, authenticated;

-- Drops stale members, stale code guests, old invites and dead/empty rooms.
-- Throttled to run at most about once every 30 seconds so hot sync calls stay cheap.
create or replace function public._listen_cleanup()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1
  from public.listen_meta
  where id = true and cleaned_at < now() - interval '30 seconds'
  for update skip locked;

  if not found then
    return;
  end if;

  update public.listen_meta set cleaned_at = now() where id = true;

  delete from public.listen_members
  where (status = 'joined' and seen_at < now() - interval '90 seconds')
     or (status = 'invited' and created_at < now() - interval '10 minutes')
     or (status = 'declined' and created_at < now() - interval '1 minute');

  delete from public.listen_guests
  where seen_at < now() - interval '90 seconds';

  delete from public.listen_rooms r
  where r.seen_at < now() - interval '90 seconds'
     or (
       r.join_code is null
       and not exists (select 1 from public.listen_members m where m.room_id = r.id)
       and not exists (select 1 from public.listen_guests g where g.room_id = r.id)
     );
end;
$$;
revoke all on function public._listen_cleanup() from public, anon, authenticated;

-- Host only (valid Pro): creates the room if missing (same as listen_invite) and returns its join code
create or replace function public.listen_code(p_nick text, p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_room public.listen_rooms%rowtype;
  v_code text;
  v_try integer;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  perform public._listen_cleanup();

  -- Match listen_invite: hosting and following at the same time would make two players chase each other
  delete from public.listen_members where nick = v_nick and status = 'joined';

  insert into public.listen_rooms (host_nick) values (v_nick)
  on conflict (host_nick) do update set seen_at = now()
  returning * into v_room;

  if v_room.join_code is not null then
    return jsonb_build_object('ok', true, 'code', v_room.join_code);
  end if;

  for v_try in 1..10 loop
    v_code := public._gen_join_code();
    begin
      update public.listen_rooms
      set join_code = v_code
      where id = v_room.id and join_code is null
      returning join_code into v_code;
      if found and v_code is not null then
        return jsonb_build_object('ok', true, 'code', v_code);
      end if;
      -- Another concurrent call may have already assigned a code to this room
      select join_code into v_code from public.listen_rooms where id = v_room.id;
      if v_code is not null then
        return jsonb_build_object('ok', true, 'code', v_code);
      end if;
    exception when unique_violation then
      -- Collision with another room's code; retry
    end;
  end loop;

  return jsonb_build_object('ok', false, 'error', 'code_unavailable');
end;
$$;

-- Free guest join by room code: no Pro, trial, nick or friend request required
create or replace function public.listen_guest_join(p_code text, p_name text, p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[\s-]+', '', 'g'));
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]+', '', 'g'));
  v_secret text := btrim(coalesce(p_secret, ''));
  v_hash text;
  v_room public.listen_rooms%rowtype;
  v_guest public.listen_guests%rowtype;
begin
  if v_code !~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if length(v_name) not between 1 and 24 then
    return jsonb_build_object('ok', false, 'error', 'invalid_name');
  end if;
  if length(v_secret) not between 12 and 200 then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;

  v_hash := encode(extensions.digest(v_secret, 'sha256'), 'hex');
  perform public._listen_cleanup();

  select * into v_room
  from public.listen_rooms
  where join_code = v_code
  for update;

  if not found or v_room.seen_at < now() - interval '90 seconds' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  select * into v_guest
  from public.listen_guests
  where room_id = v_room.id and secret_hash = v_hash;

  if found then
    update public.listen_guests
    set name = v_name, seen_at = now()
    where id = v_guest.id;
    return jsonb_build_object('ok', true, 'guest', v_guest.id, 'host', v_room.host_nick);
  end if;

  -- Drop expired seats in this room before enforcing the cap (global cleanup is throttled)
  delete from public.listen_guests
  where room_id = v_room.id and seen_at < now() - interval '90 seconds';

  if (select count(*) from public.listen_guests where room_id = v_room.id) >= 5 then
    return jsonb_build_object('ok', false, 'error', 'full');
  end if;

  insert into public.listen_guests (room_id, name, secret_hash)
  values (v_room.id, v_name, v_hash)
  returning * into v_guest;

  return jsonb_build_object('ok', true, 'guest', v_guest.id, 'host', v_room.host_nick);
end;
$$;

-- Heartbeat for a free code guest; returns the same room/playback shape as listen_sync
create or replace function public.listen_guest_sync(p_guest uuid, p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text := btrim(coalesce(p_secret, ''));
  v_hash text;
  v_guest public.listen_guests%rowtype;
  v_room public.listen_rooms%rowtype;
begin
  if p_guest is null or length(v_secret) not between 12 and 200 then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  v_hash := encode(extensions.digest(v_secret, 'sha256'), 'hex');
  perform public._listen_cleanup();

  select * into v_guest from public.listen_guests where id = p_guest;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;
  if v_guest.secret_hash <> v_hash then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  select * into v_room from public.listen_rooms where id = v_guest.room_id;
  if not found or v_room.seen_at < now() - interval '90 seconds' then
    delete from public.listen_guests where id = v_guest.id;
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;

  update public.listen_guests set seen_at = now() where id = v_guest.id;

  return jsonb_build_object(
    'ok', true,
    'role', 'guest',
    'room', jsonb_build_object(
      'id', v_room.id, 'host', v_room.host_nick, 'video_id', v_room.video_id,
      'title', v_room.title, 'artist', v_room.artist, 'art', v_room.art,
      'position_sec', v_room.position_sec, 'is_playing', v_room.is_playing,
      'age_ms', round(extract(epoch from now() - v_room.state_at) * 1000)
    ),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nick', m.nick, 'status', m.status, 'online', m.seen_at > now() - interval '30 seconds'
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      where m.room_id = v_room.id and m.status <> 'declined'
    ),
    'guests', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'online', g.seen_at > now() - interval '30 seconds'
      ) order by g.created_at), '[]'::jsonb)
      from public.listen_guests g
      where g.room_id = v_room.id and g.seen_at >= now() - interval '90 seconds'
    ),
    'invites', '[]'::jsonb
  );
end;
$$;

create or replace function public.listen_guest_leave(p_guest uuid, p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text := btrim(coalesce(p_secret, ''));
  v_hash text;
begin
  if p_guest is null or length(v_secret) not between 12 and 200 then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  v_hash := encode(extensions.digest(v_secret, 'sha256'), 'hex');
  delete from public.listen_guests where id = p_guest and secret_hash = v_hash;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.listen_guest_kick(p_nick text, p_secret text, p_guest uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  delete from public.listen_guests g
  using public.listen_rooms r
  where g.room_id = r.id and r.host_nick = v_nick and g.id = p_guest;
  return jsonb_build_object('ok', true);
end;
$$;

-- Updated listen_sync: keeps exact signature and all existing fields for v1.7-v2.0 clients,
-- and additionally returns active code guests (and the room code for the host).
create or replace function public.listen_sync(p_nick text, p_secret text, p_state jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_role text := 'none';
  v_art text := coalesce(p_state->>'art', '');
  v_room public.listen_rooms%rowtype;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  update public.listen_rooms set seen_at = now() where host_nick = v_nick;
  update public.listen_members set seen_at = now() where nick = v_nick and status = 'joined';
  perform public._listen_cleanup();

  select * into v_room from public.listen_rooms where host_nick = v_nick;
  if found then
    v_role := 'host';
    if coalesce(p_state->>'video_id', '') ~ '^[A-Za-z0-9_-]{6,20}$' then
      update public.listen_rooms
      set video_id = p_state->>'video_id',
          title = left(coalesce(p_state->>'title', ''), 300),
          artist = left(coalesce(p_state->>'artist', ''), 300),
          art = case
            when length(v_art) <= 500
              and v_art ~ '^https://([a-z0-9-]+\.)*(googleusercontent\.com|ytimg\.com|ggpht\.com)/'
            then v_art else '' end,
          position_sec = greatest(0, least(86400, coalesce((p_state->>'position_sec')::double precision, 0))),
          is_playing = coalesce((p_state->>'is_playing')::boolean, false),
          state_at = now()
      where id = v_room.id
      returning * into v_room;
    end if;
  else
    select r.* into v_room
    from public.listen_rooms r
    join public.listen_members m on m.room_id = r.id
    where m.nick = v_nick and m.status = 'joined';
    if found then
      v_role := 'guest';
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'role', v_role,
    'code', case when v_role = 'host' then v_room.join_code else null end,
    'room', case when v_role = 'none' then null else jsonb_build_object(
      'id', v_room.id, 'host', v_room.host_nick, 'video_id', v_room.video_id,
      'title', v_room.title, 'artist', v_room.artist, 'art', v_room.art,
      'position_sec', v_room.position_sec, 'is_playing', v_room.is_playing,
      'age_ms', round(extract(epoch from now() - v_room.state_at) * 1000)
    ) end,
    'members', case when v_role = 'none' then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nick', m.nick, 'status', m.status, 'online', m.seen_at > now() - interval '30 seconds'
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      where m.room_id = v_room.id and m.status <> 'declined'
    ) end,
    'guests', case when v_role = 'none' then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'online', g.seen_at > now() - interval '30 seconds'
      ) order by g.created_at), '[]'::jsonb)
      from public.listen_guests g
      where g.room_id = v_room.id and g.seen_at >= now() - interval '90 seconds'
    ) end,
    'invites', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'room', r.id, 'host', r.host_nick, 'title', r.title, 'artist', r.artist, 'art', r.art
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      join public.listen_rooms r on r.id = m.room_id
      where m.nick = v_nick and m.status = 'invited'
    )
  );
end;
$$;

revoke all on function public.listen_code(text, text) from public;
revoke all on function public.listen_guest_join(text, text, text) from public;
revoke all on function public.listen_guest_sync(uuid, text) from public;
revoke all on function public.listen_guest_leave(uuid, text) from public;
revoke all on function public.listen_guest_kick(text, text, uuid) from public;
revoke all on function public.listen_sync(text, text, jsonb) from public;

grant execute on function public.listen_code(text, text) to anon, authenticated;
grant execute on function public.listen_guest_join(text, text, text) to anon, authenticated;
grant execute on function public.listen_guest_sync(uuid, text) to anon, authenticated;
grant execute on function public.listen_guest_leave(uuid, text) to anon, authenticated;
grant execute on function public.listen_guest_kick(text, text, uuid) to anon, authenticated;
grant execute on function public.listen_sync(text, text, jsonb) to anon, authenticated;


-- v4.2.0: Shared playback control for Listen Together (mirrored from 20261229_listen_shared_control.sql).
-- Everyone in a room (nick members and free join-code guests) can change track,
-- pause, resume and seek when the host supports shared_control.
-- Installed v1.7-v4.1.1 clients keep working unchanged.

alter table public.listen_rooms
  add column if not exists control_seq bigint not null default 0,
  add column if not exists control_by text not null default '',
  add column if not exists shared_control boolean not null default false,
  add column if not exists control_window_at timestamptz not null default '1970-01-01T00:00:00Z'::timestamptz,
  add column if not exists control_window_count integer not null default 0;

-- Internal validator shared by listen_sync, listen_control and listen_guest_control.
-- Returns {ok:false,error:'invalid_input'} on bad JSON types instead of raising.
create or replace function public._listen_validate_state(p_state jsonb)
returns jsonb
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  v_video_id text;
  v_title text := '';
  v_artist text := '';
  v_art text := '';
  v_pos double precision := 0;
  v_playing boolean := false;
begin
  if p_state is null or jsonb_typeof(p_state) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;

  if not (p_state ? 'video_id') or jsonb_typeof(p_state->'video_id') <> 'string' then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;
  v_video_id := p_state->>'video_id';
  if v_video_id !~ '^[A-Za-z0-9_-]{6,20}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;

  if p_state ? 'title' and jsonb_typeof(p_state->'title') <> 'null' then
    if jsonb_typeof(p_state->'title') <> 'string' then
      return jsonb_build_object('ok', false, 'error', 'invalid_input');
    end if;
    v_title := left(p_state->>'title', 300);
  end if;

  if p_state ? 'artist' and jsonb_typeof(p_state->'artist') <> 'null' then
    if jsonb_typeof(p_state->'artist') <> 'string' then
      return jsonb_build_object('ok', false, 'error', 'invalid_input');
    end if;
    v_artist := left(p_state->>'artist', 300);
  end if;

  if p_state ? 'art' and jsonb_typeof(p_state->'art') <> 'null' then
    if jsonb_typeof(p_state->'art') <> 'string' then
      return jsonb_build_object('ok', false, 'error', 'invalid_input');
    end if;
    v_art := p_state->>'art';
    if length(v_art) > 500
       or v_art !~ '^https://([a-z0-9-]+\.)*(googleusercontent\.com|ytimg\.com|ggpht\.com)/' then
      v_art := '';
    end if;
  end if;

  if p_state ? 'position_sec' and jsonb_typeof(p_state->'position_sec') <> 'null' then
    if jsonb_typeof(p_state->'position_sec') <> 'number' then
      return jsonb_build_object('ok', false, 'error', 'invalid_input');
    end if;
    begin
      v_pos := (p_state->>'position_sec')::double precision;
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'invalid_input');
    end;
    if v_pos <> v_pos then -- NaN guard
      v_pos := 0;
    end if;
    v_pos := greatest(0, least(86400, v_pos));
  end if;

  if p_state ? 'is_playing' and jsonb_typeof(p_state->'is_playing') <> 'null' then
    if jsonb_typeof(p_state->'is_playing') <> 'boolean' then
      return jsonb_build_object('ok', false, 'error', 'invalid_input');
    end if;
    v_playing := (p_state->>'is_playing')::boolean;
  end if;

  return jsonb_build_object(
    'ok', true,
    'video_id', v_video_id,
    'title', v_title,
    'artist', v_artist,
    'art', v_art,
    'position_sec', v_pos,
    'is_playing', v_playing
  );
end;
$$;
revoke all on function public._listen_validate_state(jsonb) from public, anon, authenticated;

-- Internal helper to serialize listen_rooms consistently across sync and control RPCs.
create or replace function public._listen_room_json(p_room public.listen_rooms)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_room.id,
    'host', p_room.host_nick,
    'video_id', p_room.video_id,
    'title', p_room.title,
    'artist', p_room.artist,
    'art', p_room.art,
    'position_sec', p_room.position_sec,
    'is_playing', p_room.is_playing,
    'age_ms', round(extract(epoch from now() - p_room.state_at) * 1000),
    'control_seq', p_room.control_seq,
    'control_by', p_room.control_by,
    'shared_control', p_room.shared_control
  );
$$;
revoke all on function public._listen_room_json(public.listen_rooms) from public, anon, authenticated;

-- Playback control for joined nick members.
create or replace function public.listen_control(p_nick text, p_secret text, p_state jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_state jsonb;
  v_room public.listen_rooms%rowtype;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  v_state := public._listen_validate_state(p_state);
  if coalesce((v_state->>'ok')::boolean, false) is not true then
    return v_state;
  end if;

  perform public._listen_cleanup();

  select r.* into v_room
  from public.listen_rooms r
  join public.listen_members m on m.room_id = r.id
  where m.nick = v_nick and m.status = 'joined'
  for update of r;

  if not found or v_room.seen_at < now() - interval '90 seconds' then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;

  update public.listen_members
  set seen_at = now()
  where room_id = v_room.id and nick = v_nick and status = 'joined';

  if not v_room.shared_control then
    return jsonb_build_object('ok', false, 'error', 'unsupported');
  end if;

  if v_room.control_window_at >= now() - interval '1 second'
     and v_room.control_window_count >= 5 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  update public.listen_rooms
  set video_id = v_state->>'video_id',
      title = v_state->>'title',
      artist = v_state->>'artist',
      art = v_state->>'art',
      position_sec = (v_state->>'position_sec')::double precision,
      is_playing = (v_state->>'is_playing')::boolean,
      state_at = now(),
      control_seq = control_seq + 1,
      control_by = v_nick,
      control_window_at = case
        when control_window_at < now() - interval '1 second' then now()
        else control_window_at
      end,
      control_window_count = case
        when control_window_at < now() - interval '1 second' then 1
        else control_window_count + 1
      end
  where id = v_room.id
  returning * into v_room;

  return jsonb_build_object(
    'ok', true,
    'seq', v_room.control_seq,
    'room', public._listen_room_json(v_room)
  );
end;
$$;

-- Playback control for free join-code guests.
create or replace function public.listen_guest_control(p_guest uuid, p_secret text, p_state jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text := btrim(coalesce(p_secret, ''));
  v_hash text;
  v_state jsonb;
  v_guest public.listen_guests%rowtype;
  v_room public.listen_rooms%rowtype;
begin
  if p_guest is null or length(v_secret) not between 12 and 200 then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  v_hash := encode(extensions.digest(v_secret, 'sha256'), 'hex');

  v_state := public._listen_validate_state(p_state);
  if coalesce((v_state->>'ok')::boolean, false) is not true then
    return v_state;
  end if;

  perform public._listen_cleanup();

  select * into v_guest from public.listen_guests where id = p_guest;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;
  if v_guest.secret_hash <> v_hash then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  select * into v_room
  from public.listen_rooms
  where id = v_guest.room_id
  for update;

  if not found or v_room.seen_at < now() - interval '90 seconds' then
    delete from public.listen_guests where id = v_guest.id;
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;

  update public.listen_guests set seen_at = now() where id = v_guest.id;

  if not v_room.shared_control then
    return jsonb_build_object('ok', false, 'error', 'unsupported');
  end if;

  if v_room.control_window_at >= now() - interval '1 second'
     and v_room.control_window_count >= 5 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  update public.listen_rooms
  set video_id = v_state->>'video_id',
      title = v_state->>'title',
      artist = v_state->>'artist',
      art = v_state->>'art',
      position_sec = (v_state->>'position_sec')::double precision,
      is_playing = (v_state->>'is_playing')::boolean,
      state_at = now(),
      control_seq = control_seq + 1,
      control_by = v_guest.name,
      control_window_at = case
        when control_window_at < now() - interval '1 second' then now()
        else control_window_at
      end,
      control_window_count = case
        when control_window_at < now() - interval '1 second' then 1
        else control_window_count + 1
      end
  where id = v_room.id
  returning * into v_room;

  return jsonb_build_object(
    'ok', true,
    'seq', v_room.control_seq,
    'room', public._listen_room_json(v_room)
  );
end;
$$;

-- Updated listen_guest_sync: keeps exact signature and adds control_seq, control_by, shared_control.
create or replace function public.listen_guest_sync(p_guest uuid, p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text := btrim(coalesce(p_secret, ''));
  v_hash text;
  v_guest public.listen_guests%rowtype;
  v_room public.listen_rooms%rowtype;
begin
  if p_guest is null or length(v_secret) not between 12 and 200 then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  v_hash := encode(extensions.digest(v_secret, 'sha256'), 'hex');
  perform public._listen_cleanup();

  select * into v_guest from public.listen_guests where id = p_guest;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;
  if v_guest.secret_hash <> v_hash then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  select * into v_room from public.listen_rooms where id = v_guest.room_id;
  if not found or v_room.seen_at < now() - interval '90 seconds' then
    delete from public.listen_guests where id = v_guest.id;
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;

  update public.listen_guests set seen_at = now() where id = v_guest.id;

  return jsonb_build_object(
    'ok', true,
    'role', 'guest',
    'room', public._listen_room_json(v_room),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nick', m.nick, 'status', m.status, 'online', m.seen_at > now() - interval '30 seconds'
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      where m.room_id = v_room.id and m.status <> 'declined'
    ),
    'guests', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'online', g.seen_at > now() - interval '30 seconds'
      ) order by g.created_at), '[]'::jsonb)
      from public.listen_guests g
      where g.room_id = v_room.id and g.seen_at >= now() - interval '90 seconds'
    ),
    'invites', '[]'::jsonb
  );
end;
$$;

-- Updated listen_sync: keeps exact signature and all existing fields for v1.7-v4.1.1 clients.
-- A new host passes "ack" (last control_seq it applied) in p_state, enabling shared_control
-- and protecting concurrent guest controls atomically in the UPDATE.
create or replace function public.listen_sync(p_nick text, p_secret text, p_state jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_role text := 'none';
  v_has_ack boolean := false;
  v_ack bigint := 0;
  v_has_state boolean := false;
  v_state jsonb;
  v_room public.listen_rooms%rowtype;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  update public.listen_rooms set seen_at = now() where host_nick = v_nick;
  update public.listen_members set seen_at = now() where nick = v_nick and status = 'joined';
  perform public._listen_cleanup();

  select * into v_room from public.listen_rooms where host_nick = v_nick;
  if found then
    v_role := 'host';
    if p_state is not null and jsonb_typeof(p_state) = 'object' then
      if p_state ? 'ack' then
        if jsonb_typeof(p_state->'ack') <> 'number'
           or (p_state->>'ack') !~ '^[0-9]{1,18}$' then
          return jsonb_build_object('ok', false, 'error', 'invalid_input');
        end if;
        v_has_ack := true;
        v_ack := (p_state->>'ack')::bigint;
      end if;

      if p_state ? 'video_id' and jsonb_typeof(p_state->'video_id') <> 'null' then
        v_state := public._listen_validate_state(p_state);
        if coalesce((v_state->>'ok')::boolean, false) is true then
          v_has_state := true;
        elsif v_has_ack then
          return v_state;
        end if;
      end if;

      if v_has_ack then
        update public.listen_rooms
        set shared_control = true,
            video_id = case when v_has_state and control_seq = v_ack then v_state->>'video_id' else video_id end,
            title = case when v_has_state and control_seq = v_ack then v_state->>'title' else title end,
            artist = case when v_has_state and control_seq = v_ack then v_state->>'artist' else artist end,
            art = case when v_has_state and control_seq = v_ack then v_state->>'art' else art end,
            position_sec = case when v_has_state and control_seq = v_ack then (v_state->>'position_sec')::double precision else position_sec end,
            is_playing = case when v_has_state and control_seq = v_ack then (v_state->>'is_playing')::boolean else is_playing end,
            state_at = case when v_has_state and control_seq = v_ack then now() else state_at end
        where id = v_room.id
        returning * into v_room;
      elsif v_has_state then
        update public.listen_rooms
        set shared_control = false,
            video_id = v_state->>'video_id',
            title = v_state->>'title',
            artist = v_state->>'artist',
            art = v_state->>'art',
            position_sec = (v_state->>'position_sec')::double precision,
            is_playing = (v_state->>'is_playing')::boolean,
            state_at = now()
        where id = v_room.id
        returning * into v_room;
      end if;
    elsif p_state is not null and jsonb_typeof(p_state) <> 'null' then
      return jsonb_build_object('ok', false, 'error', 'invalid_input');
    end if;
  else
    select r.* into v_room
    from public.listen_rooms r
    join public.listen_members m on m.room_id = r.id
    where m.nick = v_nick and m.status = 'joined';
    if found then
      v_role := 'guest';
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'role', v_role,
    'code', case when v_role = 'host' then v_room.join_code else null end,
    'room', case when v_role = 'none' then null else public._listen_room_json(v_room) end,
    'members', case when v_role = 'none' then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nick', m.nick, 'status', m.status, 'online', m.seen_at > now() - interval '30 seconds'
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      where m.room_id = v_room.id and m.status <> 'declined'
    ) end,
    'guests', case when v_role = 'none' then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'online', g.seen_at > now() - interval '30 seconds'
      ) order by g.created_at), '[]'::jsonb)
      from public.listen_guests g
      where g.room_id = v_room.id and g.seen_at >= now() - interval '90 seconds'
    ) end,
    'invites', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'room', r.id, 'host', r.host_nick, 'title', r.title, 'artist', r.artist, 'art', r.art
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      join public.listen_rooms r on r.id = m.room_id
      where m.nick = v_nick and m.status = 'invited'
    )
  );
end;
$$;

revoke all on function public.listen_control(text, text, jsonb) from public;
revoke all on function public.listen_guest_control(uuid, text, jsonb) from public;
revoke all on function public.listen_guest_sync(uuid, text) from public;
revoke all on function public.listen_sync(text, text, jsonb) from public;

grant execute on function public.listen_control(text, text, jsonb) to anon, authenticated;
grant execute on function public.listen_guest_control(uuid, text, jsonb) to anon, authenticated;
grant execute on function public.listen_guest_sync(uuid, text) to anon, authenticated;
grant execute on function public.listen_sync(text, text, jsonb) to anon, authenticated;

-- v4.2.1: every member and code guest reports its app version, so the room can show who
-- still runs a version that cannot control playback. Older clients keep working unchanged.

alter table public.listen_members add column if not exists client text not null default '';
alter table public.listen_guests add column if not exists client text not null default '';

create or replace function public._listen_client(p_client text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_client ~ '^[0-9]{1,3}(\.[0-9]{1,3}){1,3}$' then p_client else '' end;
$$;
revoke all on function public._listen_client(text) from public, anon, authenticated;

-- The new parameter has a default, so calls from older versions still match
drop function if exists public.listen_guest_sync(uuid, text);
create or replace function public.listen_guest_sync(p_guest uuid, p_secret text, p_client text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text := btrim(coalesce(p_secret, ''));
  v_hash text;
  v_guest public.listen_guests%rowtype;
  v_room public.listen_rooms%rowtype;
begin
  if p_guest is null or length(v_secret) not between 12 and 200 then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  v_hash := encode(extensions.digest(v_secret, 'sha256'), 'hex');
  perform public._listen_cleanup();

  select * into v_guest from public.listen_guests where id = p_guest;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;
  if v_guest.secret_hash <> v_hash then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  select * into v_room from public.listen_rooms where id = v_guest.room_id;
  if not found or v_room.seen_at < now() - interval '90 seconds' then
    delete from public.listen_guests where id = v_guest.id;
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;

  update public.listen_guests
  set seen_at = now(), client = public._listen_client(p_client)
  where id = v_guest.id;

  return jsonb_build_object(
    'ok', true,
    'role', 'guest',
    'room', public._listen_room_json(v_room),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nick', m.nick, 'status', m.status, 'online', m.seen_at > now() - interval '30 seconds', 'client', m.client
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      where m.room_id = v_room.id and m.status <> 'declined'
    ),
    'guests', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'online', g.seen_at > now() - interval '30 seconds', 'client', g.client
      ) order by g.created_at), '[]'::jsonb)
      from public.listen_guests g
      where g.room_id = v_room.id and g.seen_at >= now() - interval '90 seconds'
    ),
    'invites', '[]'::jsonb
  );
end;
$$;

-- listen_sync: same signature; a member now sends {"client":"4.2.1"} in p_state.
-- A new host passes "ack" (last control_seq it applied) in p_state, enabling shared_control
-- and protecting concurrent guest controls atomically in the UPDATE.
create or replace function public.listen_sync(p_nick text, p_secret text, p_state jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_role text := 'none';
  v_has_ack boolean := false;
  v_ack bigint := 0;
  v_has_state boolean := false;
  v_state jsonb;
  v_room public.listen_rooms%rowtype;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  update public.listen_rooms set seen_at = now() where host_nick = v_nick;
  update public.listen_members
  set seen_at = now(), client = public._listen_client(p_state->>'client')
  where nick = v_nick and status = 'joined';
  perform public._listen_cleanup();

  select * into v_room from public.listen_rooms where host_nick = v_nick;
  if found then
    v_role := 'host';
    if p_state is not null and jsonb_typeof(p_state) = 'object' then
      if p_state ? 'ack' then
        if jsonb_typeof(p_state->'ack') <> 'number'
           or (p_state->>'ack') !~ '^[0-9]{1,18}$' then
          return jsonb_build_object('ok', false, 'error', 'invalid_input');
        end if;
        v_has_ack := true;
        v_ack := (p_state->>'ack')::bigint;
      end if;

      if p_state ? 'video_id' and jsonb_typeof(p_state->'video_id') <> 'null' then
        v_state := public._listen_validate_state(p_state);
        if coalesce((v_state->>'ok')::boolean, false) is true then
          v_has_state := true;
        elsif v_has_ack then
          return v_state;
        end if;
      end if;

      if v_has_ack then
        update public.listen_rooms
        set shared_control = true,
            video_id = case when v_has_state and control_seq = v_ack then v_state->>'video_id' else video_id end,
            title = case when v_has_state and control_seq = v_ack then v_state->>'title' else title end,
            artist = case when v_has_state and control_seq = v_ack then v_state->>'artist' else artist end,
            art = case when v_has_state and control_seq = v_ack then v_state->>'art' else art end,
            position_sec = case when v_has_state and control_seq = v_ack then (v_state->>'position_sec')::double precision else position_sec end,
            is_playing = case when v_has_state and control_seq = v_ack then (v_state->>'is_playing')::boolean else is_playing end,
            state_at = case when v_has_state and control_seq = v_ack then now() else state_at end
        where id = v_room.id
        returning * into v_room;
      elsif v_has_state then
        update public.listen_rooms
        set shared_control = false,
            video_id = v_state->>'video_id',
            title = v_state->>'title',
            artist = v_state->>'artist',
            art = v_state->>'art',
            position_sec = (v_state->>'position_sec')::double precision,
            is_playing = (v_state->>'is_playing')::boolean,
            state_at = now()
        where id = v_room.id
        returning * into v_room;
      end if;
    elsif p_state is not null and jsonb_typeof(p_state) <> 'null' then
      return jsonb_build_object('ok', false, 'error', 'invalid_input');
    end if;
  else
    select r.* into v_room
    from public.listen_rooms r
    join public.listen_members m on m.room_id = r.id
    where m.nick = v_nick and m.status = 'joined';
    if found then
      v_role := 'guest';
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'role', v_role,
    'code', case when v_role = 'host' then v_room.join_code else null end,
    'room', case when v_role = 'none' then null else public._listen_room_json(v_room) end,
    'members', case when v_role = 'none' then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nick', m.nick, 'status', m.status, 'online', m.seen_at > now() - interval '30 seconds', 'client', m.client
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      where m.room_id = v_room.id and m.status <> 'declined'
    ) end,
    'guests', case when v_role = 'none' then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'online', g.seen_at > now() - interval '30 seconds', 'client', g.client
      ) order by g.created_at), '[]'::jsonb)
      from public.listen_guests g
      where g.room_id = v_room.id and g.seen_at >= now() - interval '90 seconds'
    ) end,
    'invites', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'room', r.id, 'host', r.host_nick, 'title', r.title, 'artist', r.artist, 'art', r.art
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      join public.listen_rooms r on r.id = m.room_id
      where m.nick = v_nick and m.status = 'invited'
    )
  );
end;
$$;

revoke all on function public.listen_guest_sync(uuid, text, text) from public;
revoke all on function public.listen_sync(text, text, jsonb) from public;
grant execute on function public.listen_guest_sync(uuid, text, text) to anon, authenticated;
grant execute on function public.listen_sync(text, text, jsonb) to anon, authenticated;


-- v4.3.0: Listen Together referral reward (+7 days Pro for new guest & trial host).
-- Existing v1.7-v4.2.1 clients keep working unchanged (same RPC signatures, additive JSON fields).

-- Lifetime referral records (no personal data, no host_nick).
create table if not exists public.listen_referrals (
  guest_machine text primary key check (guest_machine ~ '^[0-9a-f]{64}$'),
  host_license_id uuid references public.pro_licenses(id) on delete set null,
  room_id uuid,
  host_awarded boolean not null default false,
  guest_claimed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists listen_referrals_host_awarded
  on public.listen_referrals (host_license_id)
  where host_awarded = true;

alter table public.listen_referrals enable row level security;
revoke all on table public.listen_referrals from public, anon, authenticated;

-- Server-side shared listening progress on code-guest rows.
alter table public.listen_guests
  add column if not exists play_sec integer not null default 0,
  add column if not exists play_tick_at timestamptz,
  add column if not exists ref_done boolean not null default false;

-- Updated listen_guest_sync: keeps exact signature (uuid, text, text default '').
-- Accumulates real server-side shared playback time when the room is alive (90s threshold)
-- and playing, capping each heartbeat increment to 65s to tolerate hidden-window throttling.
create or replace function public.listen_guest_sync(p_guest uuid, p_secret text, p_client text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text := btrim(coalesce(p_secret, ''));
  v_hash text;
  v_guest public.listen_guests%rowtype;
  v_room public.listen_rooms%rowtype;
  v_delta integer := 0;
  v_play_sec integer := 0;
  v_tick timestamptz := null;
begin
  if p_guest is null or length(v_secret) not between 12 and 200 then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  v_hash := encode(extensions.digest(v_secret, 'sha256'), 'hex');
  perform public._listen_cleanup();

  select * into v_guest from public.listen_guests where id = p_guest;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;
  if v_guest.secret_hash <> v_hash then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  select * into v_room from public.listen_rooms where id = v_guest.room_id;
  if not found or v_room.seen_at < now() - interval '90 seconds' then
    delete from public.listen_guests where id = v_guest.id;
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;

  if v_room.is_playing and coalesce(v_room.video_id, '') <> '' then
    if v_guest.play_tick_at is not null and v_guest.play_tick_at >= now() - interval '90 seconds' then
      v_delta := least(65, greatest(0, floor(extract(epoch from now() - v_guest.play_tick_at))::integer));
    end if;
    v_play_sec := least(3600, coalesce(v_guest.play_sec, 0) + v_delta);
    v_tick := now();
  else
    v_play_sec := coalesce(v_guest.play_sec, 0);
    v_tick := null;
  end if;

  update public.listen_guests
  set seen_at = now(),
      client = public._listen_client(p_client),
      play_sec = v_play_sec,
      play_tick_at = v_tick
  where id = v_guest.id;

  return jsonb_build_object(
    'ok', true,
    'role', 'guest',
    'room', public._listen_room_json(v_room),
    'ref_sec', v_play_sec,
    'ref_ready', (v_play_sec >= 120 and not coalesce(v_guest.ref_done, false)),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nick', m.nick, 'status', m.status, 'online', m.seen_at > now() - interval '30 seconds', 'client', m.client
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      where m.room_id = v_room.id and m.status <> 'declined'
    ),
    'guests', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'online', g.seen_at > now() - interval '30 seconds', 'client', g.client
      ) order by g.created_at), '[]'::jsonb)
      from public.listen_guests g
      where g.room_id = v_room.id and g.seen_at >= now() - interval '90 seconds'
    ),
    'invites', '[]'::jsonb
  );
end;
$$;

-- Updated listen_sync: keeps exact signature (text, text, jsonb default null).
-- Adds additive host referral fields: ref_count, ref_cap, ref_paid, ref_trial_ends.
create or replace function public.listen_sync(p_nick text, p_secret text, p_state jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_role text := 'none';
  v_has_ack boolean := false;
  v_ack bigint := 0;
  v_has_state boolean := false;
  v_state jsonb;
  v_room public.listen_rooms%rowtype;
  v_ref_count integer := 0;
  v_ref_paid boolean := false;
  v_ref_trial_ends bigint := 0;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  update public.listen_rooms set seen_at = now() where host_nick = v_nick;
  update public.listen_members
  set seen_at = now(), client = public._listen_client(p_state->>'client')
  where nick = v_nick and status = 'joined';
  perform public._listen_cleanup();

  select * into v_room from public.listen_rooms where host_nick = v_nick;
  if found then
    v_role := 'host';
    if p_state is not null and jsonb_typeof(p_state) = 'object' then
      if p_state ? 'ack' then
        if jsonb_typeof(p_state->'ack') <> 'number'
           or (p_state->>'ack') !~ '^[0-9]{1,18}$' then
          return jsonb_build_object('ok', false, 'error', 'invalid_input');
        end if;
        v_has_ack := true;
        v_ack := (p_state->>'ack')::bigint;
      end if;

      if p_state ? 'video_id' and jsonb_typeof(p_state->'video_id') <> 'null' then
        v_state := public._listen_validate_state(p_state);
        if coalesce((v_state->>'ok')::boolean, false) is true then
          v_has_state := true;
        elsif v_has_ack then
          return v_state;
        end if;
      end if;

      if v_has_ack then
        update public.listen_rooms
        set shared_control = true,
            video_id = case when v_has_state and control_seq = v_ack then v_state->>'video_id' else video_id end,
            title = case when v_has_state and control_seq = v_ack then v_state->>'title' else title end,
            artist = case when v_has_state and control_seq = v_ack then v_state->>'artist' else artist end,
            art = case when v_has_state and control_seq = v_ack then v_state->>'art' else art end,
            position_sec = case when v_has_state and control_seq = v_ack then (v_state->>'position_sec')::double precision else position_sec end,
            is_playing = case when v_has_state and control_seq = v_ack then (v_state->>'is_playing')::boolean else is_playing end,
            state_at = case when v_has_state and control_seq = v_ack then now() else state_at end
        where id = v_room.id
        returning * into v_room;
      elsif v_has_state then
        update public.listen_rooms
        set shared_control = false,
            video_id = v_state->>'video_id',
            title = v_state->>'title',
            artist = v_state->>'artist',
            art = v_state->>'art',
            position_sec = (v_state->>'position_sec')::double precision,
            is_playing = (v_state->>'is_playing')::boolean,
            state_at = now()
        where id = v_room.id
        returning * into v_room;
      end if;
    elsif p_state is not null and jsonb_typeof(p_state) <> 'null' then
      return jsonb_build_object('ok', false, 'error', 'invalid_input');
    end if;

    select count(*)::integer into v_ref_count
    from public.listen_referrals r
    join public.pro_licenses l on l.id = r.host_license_id
    where l.nick = v_nick and r.host_awarded = true;

    select (l.trial_ends_at is null),
           coalesce(extract(epoch from l.trial_ends_at)::bigint, 0)
    into v_ref_paid, v_ref_trial_ends
    from public.pro_licenses l
    where l.nick = v_nick
    limit 1;
  else
    select r.* into v_room
    from public.listen_rooms r
    join public.listen_members m on m.room_id = r.id
    where m.nick = v_nick and m.status = 'joined';
    if found then
      v_role := 'guest';
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'role', v_role,
    'code', case when v_role = 'host' then v_room.join_code else null end,
    'room', case when v_role = 'none' then null else public._listen_room_json(v_room) end,
    'ref_count', case when v_role = 'host' then v_ref_count else 0 end,
    'ref_cap', 3,
    'ref_paid', case when v_role = 'host' then coalesce(v_ref_paid, false) else false end,
    'ref_trial_ends', case when v_role = 'host' then coalesce(v_ref_trial_ends, 0) else 0 end,
    'members', case when v_role = 'none' then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nick', m.nick, 'status', m.status, 'online', m.seen_at > now() - interval '30 seconds', 'client', m.client
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      where m.room_id = v_room.id and m.status <> 'declined'
    ) end,
    'guests', case when v_role = 'none' then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'online', g.seen_at > now() - interval '30 seconds', 'client', g.client
      ) order by g.created_at), '[]'::jsonb)
      from public.listen_guests g
      where g.room_id = v_room.id and g.seen_at >= now() - interval '90 seconds'
    ) end,
    'invites', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'room', r.id, 'host', r.host_nick, 'title', r.title, 'artist', r.artist, 'art', r.art
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      join public.listen_rooms r on r.id = m.room_id
      where m.nick = v_nick and m.status = 'invited'
    )
  );
end;
$$;

-- Called only when the guest explicitly clicks "+7 days Pro".
-- Machine hash is sent exclusively by Rust, never exposed to JS.
-- Lock order: advisory(host_license_id) -> pro_licenses ORDER BY id -> listen_referrals.
create or replace function public.listen_referral_claim(
  p_guest uuid,
  p_secret text,
  p_machine text,
  p_device_id text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text := btrim(coalesce(p_secret, ''));
  v_machine text := lower(btrim(coalesce(p_machine, '')));
  v_dev text := btrim(coalesce(p_device_id, ''));
  v_hash text;
  v_guest public.listen_guests%rowtype;
  v_room public.listen_rooms%rowtype;
  v_host_lic_id uuid;
  v_host_lic public.pro_licenses%rowtype;
  v_guest_lic public.pro_licenses%rowtype;
  v_has_guest_lic boolean := false;
  v_host_awards integer := 0;
  v_host_awarded boolean := false;
  v_guest_new_ends timestamptz := null;
  v_inserted_machine text;
  v_status text := 'pending_trial';
begin
  if p_guest is null or length(v_secret) not between 12 and 200 or v_machine !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;

  v_hash := encode(extensions.digest(v_secret, 'sha256'), 'hex');

  select * into v_guest from public.listen_guests where id = p_guest;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;
  if v_guest.secret_hash <> v_hash then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  select * into v_room from public.listen_rooms where id = v_guest.room_id;
  if not found or v_room.seen_at < now() - interval '90 seconds' then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;

  if coalesce(v_guest.play_sec, 0) < 120 then
    return jsonb_build_object('ok', true, 'status', 'not_ready', 'play_sec', coalesce(v_guest.play_sec, 0));
  end if;

  select id into v_host_lic_id from public.pro_licenses where nick = v_room.host_nick limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;

  -- Serialize claims per host license to keep the lifetime cap exact.
  perform pg_advisory_xact_lock(hashtext('listen_ref:' || v_host_lic_id::text));

  -- Lock all involved pro_licenses rows in deterministic id order (no deadlocks).
  perform 1
  from public.pro_licenses
  where id = v_host_lic_id or trial_machine = v_machine
  order by id asc
  for update;

  select * into v_host_lic from public.pro_licenses where id = v_host_lic_id;
  if not found or not public._license_live(v_host_lic.is_active, v_host_lic.trial_ends_at) then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;

  -- Self-invite check against host's trial machine hash or known device IDs.
  if (v_host_lic.trial_machine is not null and v_host_lic.trial_machine = v_machine)
     or (v_dev <> '' and v_host_lic.activated_devices ? v_dev) then
    update public.listen_guests set ref_done = true where id = v_guest.id;
    return jsonb_build_object('ok', true, 'status', 'self');
  end if;

  -- Already claimed / rewarded on this PC?
  if exists (select 1 from public.listen_referrals where guest_machine = v_machine) then
    update public.listen_guests set ref_done = true where id = v_guest.id;
    return jsonb_build_object('ok', true, 'status', 'already');
  end if;

  -- Existing license on this PC opened before this guest session, or not live (expired/revoked)?
  select * into v_guest_lic from public.pro_licenses where trial_machine = v_machine limit 1;
  v_has_guest_lic := found;
  if v_has_guest_lic and (
    v_guest_lic.created_at < v_guest.created_at
    or not public._license_live(v_guest_lic.is_active, v_guest_lic.trial_ends_at)
  ) then
    update public.listen_guests set ref_done = true where id = v_guest.id;
    return jsonb_build_object('ok', true, 'status', 'not_new');
  end if;
  if v_dev <> '' and exists (
    select 1 from public.pro_licenses
    where activated_devices ? v_dev and created_at < v_guest.created_at
  ) then
    update public.listen_guests set ref_done = true where id = v_guest.id;
    return jsonb_build_object('ok', true, 'status', 'not_new');
  end if;

  -- Paid host license is never modified or shortened; guest still receives +7 days.
  if v_host_lic.trial_ends_at is not null then
    select count(*)::integer into v_host_awards
    from public.listen_referrals
    where host_license_id = v_host_lic.id and host_awarded = true;
    if v_host_awards < 3 then
      v_host_awarded := true;
    end if;
  end if;

  insert into public.listen_referrals (guest_machine, host_license_id, room_id, host_awarded, guest_claimed_at)
  values (
    v_machine,
    v_host_lic.id,
    v_room.id,
    v_host_awarded,
    case when v_has_guest_lic then now() else null end
  )
  on conflict (guest_machine) do nothing
  returning guest_machine into v_inserted_machine;

  if v_inserted_machine is null then
    update public.listen_guests set ref_done = true where id = v_guest.id;
    return jsonb_build_object('ok', true, 'status', 'already');
  end if;

  if v_host_awarded then
    update public.pro_licenses
    set trial_ends_at = greatest(now(), trial_ends_at) + interval '7 days'
    where id = v_host_lic.id
      and trial_ends_at is not null
      and public._license_live(is_active, trial_ends_at);
  end if;

  if v_has_guest_lic and v_guest_lic.trial_ends_at is not null
     and public._license_live(v_guest_lic.is_active, v_guest_lic.trial_ends_at) then
    update public.pro_licenses
    set trial_ends_at = greatest(now(), trial_ends_at) + interval '7 days'
    where id = v_guest_lic.id
      and trial_ends_at is not null
      and public._license_live(is_active, trial_ends_at)
    returning trial_ends_at into v_guest_new_ends;
    v_status := 'awarded';
  else
    v_status := 'pending_trial';
  end if;

  update public.listen_guests set ref_done = true where id = v_guest.id;

  return jsonb_build_object(
    'ok', true,
    'status', v_status,
    'bonus_days', 7,
    'host_awarded', v_host_awarded,
    'host_cap_reached', (v_host_lic.trial_ends_at is not null and not v_host_awarded),
    'trial_ends', case when v_guest_new_ends is not null then extract(epoch from v_guest_new_ends)::bigint else null end
  );
end;
$$;

-- Updated start_pro_trial: grants 37 days (30 + 7) if this PC has an unclaimed listen_referrals credit.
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
  v_bonus_days integer := 0;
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

  perform 1 from public.listen_referrals
  where guest_machine = v_machine and guest_claimed_at is null
  for update;
  if found then
    v_bonus_days := 7;
  end if;

  select g.license_key into v_key from public.generate_pro_keys(1, 'Trial', false, 1) g;
  update public.pro_licenses
  set trial_machine = v_machine,
      trial_ends_at = now() + make_interval(days => 30 + v_bonus_days),
      activated_devices = jsonb_build_array(v_dev),
      activated_at = now()
  where license_key = v_key and trial_machine is null and activated_at is null
  returning * into v_row;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'trial_busy');
  end if;

  if v_bonus_days > 0 then
    update public.listen_referrals
    set guest_claimed_at = now()
    where guest_machine = v_machine and guest_claimed_at is null;
  end if;

  return jsonb_build_object(
    'ok', true, 'key', v_row.license_key,
    'trial_ends', extract(epoch from v_row.trial_ends_at)::bigint
  );
end;
$$;

revoke all on function public.listen_guest_sync(uuid, text, text) from public;
revoke all on function public.listen_sync(text, text, jsonb) from public;
revoke all on function public.listen_referral_claim(uuid, text, text, text) from public;
revoke all on function public.start_pro_trial(text, text) from public;

grant execute on function public.listen_guest_sync(uuid, text, text) to anon, authenticated;
grant execute on function public.listen_sync(text, text, jsonb) to anon, authenticated;
grant execute on function public.listen_referral_claim(uuid, text, text, text) to anon, authenticated;
grant execute on function public.start_pro_trial(text, text) to anon, authenticated;

-- v4.5.0 hardening:
--   a. Remember kicked members and code guests for 5 minutes so listen_sync / listen_guest_sync
--      return {"removed": true} once to the kicked person only.
--   b. listen_referral_claim: lock listen_guests row FOR UPDATE and return 'already' if ref_done
--      is already set before granting anything.
--   c. start_pro_trial: 5 new trials/hour per cf-connecting-ip (salted SHA-256 hash only, purged
--      after 24 h) and raise global fuse to 1000/hour. Existing trials still return without counting.
--   d. Missing indexes on friendships and pro_licenses (none on the small, often updated listen tables).

-- ---------------------------------------------------------------------------
-- a. Kick notices (short-lived, RLS on, no grants to anon/authenticated)
-- ---------------------------------------------------------------------------

create table if not exists public.listen_kicks (
  kind text not null check (kind in ('member', 'guest')),
  target_key text not null,
  room_id uuid,
  secret_hash text,
  kicked_at timestamptz not null default now(),
  primary key (kind, target_key)
);

alter table public.listen_kicks enable row level security;
revoke all on table public.listen_kicks from public, anon, authenticated;

create or replace function public._listen_cleanup()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1
  from public.listen_meta
  where id = true and cleaned_at < now() - interval '30 seconds'
  for update skip locked;

  if not found then
    return;
  end if;

  update public.listen_meta set cleaned_at = now() where id = true;

  delete from public.listen_members
  where (status = 'joined' and seen_at < now() - interval '90 seconds')
     or (status = 'invited' and created_at < now() - interval '10 minutes')
     or (status = 'declined' and created_at < now() - interval '1 minute');

  delete from public.listen_guests
  where seen_at < now() - interval '90 seconds';

  delete from public.listen_kicks
  where kicked_at < now() - interval '5 minutes';

  delete from public.listen_rooms r
  where r.seen_at < now() - interval '90 seconds'
     or (
       r.join_code is null
       and not exists (select 1 from public.listen_members m where m.room_id = r.id)
       and not exists (select 1 from public.listen_guests g where g.room_id = r.id)
     );
end;
$$;
revoke all on function public._listen_cleanup() from public, anon, authenticated;

create or replace function public.listen_invite(p_nick text, p_secret text, p_target text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_target text := lower(btrim(coalesce(p_target, '')));
  v_room uuid;
  v_status text;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  if not exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester_nick = v_nick and f.addressee_nick = v_target)
        or (f.addressee_nick = v_nick and f.requester_nick = v_target))
  ) then
    return jsonb_build_object('ok', false, 'error', 'not_friend');
  end if;
  perform public._listen_cleanup();

  -- Clear any old kick flag so a newly invited member never sees it
  delete from public.listen_kicks where kind = 'member' and target_key = v_target;

  -- Hosting and following at the same time would make two players chase each other
  delete from public.listen_members where nick = v_nick and status = 'joined';

  insert into public.listen_rooms (host_nick) values (v_nick)
  on conflict (host_nick) do update set seen_at = now()
  returning id into v_room;

  select status into v_status from public.listen_members where room_id = v_room and nick = v_target;
  if v_status = 'declined' then
    return jsonb_build_object('ok', false, 'error', 'cooldown');
  end if;
  if v_status is null then
    if (select count(*) from public.listen_members where room_id = v_room and status <> 'declined') >= 5 then
      return jsonb_build_object('ok', false, 'error', 'full');
    end if;
    insert into public.listen_members (room_id, nick) values (v_room, v_target) on conflict do nothing;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.listen_respond(p_nick text, p_secret text, p_room uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  perform public._listen_cleanup();
  if not exists (
    select 1 from public.listen_members where room_id = p_room and nick = v_nick and status = 'invited'
  ) then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  if coalesce(p_accept, false) then
    delete from public.listen_kicks where kind = 'member' and target_key = v_nick;
    delete from public.listen_rooms where host_nick = v_nick;
    delete from public.listen_members where nick = v_nick and status = 'joined';
    update public.listen_members set status = 'joined', seen_at = now()
    where room_id = p_room and nick = v_nick;
  else
    update public.listen_members set status = 'declined', created_at = now()
    where room_id = p_room and nick = v_nick;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.listen_kick(p_nick text, p_secret text, p_target text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_target text := lower(btrim(coalesce(p_target, '')));
  v_room_id uuid;
  v_prev_status text;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  delete from public.listen_members m
  using public.listen_rooms r
  where m.room_id = r.id and r.host_nick = v_nick and m.nick = v_target
  returning m.room_id, m.status into v_room_id, v_prev_status;

  if v_room_id is not null and v_prev_status = 'joined' then
    insert into public.listen_kicks (kind, target_key, room_id, secret_hash, kicked_at)
    values ('member', v_target, v_room_id, null, now())
    on conflict (kind, target_key) do update
      set room_id = excluded.room_id,
          secret_hash = null,
          kicked_at = excluded.kicked_at;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.listen_guest_kick(p_nick text, p_secret text, p_guest uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_room_id uuid;
  v_secret_hash text;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  delete from public.listen_guests g
  using public.listen_rooms r
  where g.room_id = r.id and r.host_nick = v_nick and g.id = p_guest
  returning g.room_id, g.secret_hash into v_room_id, v_secret_hash;

  if v_room_id is not null then
    insert into public.listen_kicks (kind, target_key, room_id, secret_hash, kicked_at)
    values ('guest', p_guest::text, v_room_id, v_secret_hash, now())
    on conflict (kind, target_key) do update
      set room_id = excluded.room_id,
          secret_hash = excluded.secret_hash,
          kicked_at = excluded.kicked_at;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Updated listen_guest_sync: keeps exact signature (uuid, text, text default '').
-- Adds "removed": true once when the kicked guest presents the matching secret.
create or replace function public.listen_guest_sync(p_guest uuid, p_secret text, p_client text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text := btrim(coalesce(p_secret, ''));
  v_hash text;
  v_guest public.listen_guests%rowtype;
  v_room public.listen_rooms%rowtype;
  v_delta integer := 0;
  v_play_sec integer := 0;
  v_tick timestamptz := null;
  v_kicked_hash text;
begin
  if p_guest is null or length(v_secret) not between 12 and 200 then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  v_hash := encode(extensions.digest(v_secret, 'sha256'), 'hex');
  perform public._listen_cleanup();

  select * into v_guest from public.listen_guests where id = p_guest;
  if not found then
    delete from public.listen_kicks
    where kind = 'guest'
      and target_key = p_guest::text
      and secret_hash = v_hash
      and kicked_at >= now() - interval '5 minutes'
    returning secret_hash into v_kicked_hash;

    if v_kicked_hash is not null then
      return jsonb_build_object('ok', false, 'error', 'ended', 'removed', true);
    end if;
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;
  if v_guest.secret_hash <> v_hash then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  select * into v_room from public.listen_rooms where id = v_guest.room_id;
  if not found or v_room.seen_at < now() - interval '90 seconds' then
    delete from public.listen_guests where id = v_guest.id;
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;

  if v_room.is_playing and coalesce(v_room.video_id, '') <> '' then
    if v_guest.play_tick_at is not null and v_guest.play_tick_at >= now() - interval '90 seconds' then
      v_delta := least(65, greatest(0, floor(extract(epoch from now() - v_guest.play_tick_at))::integer));
    end if;
    v_play_sec := least(3600, coalesce(v_guest.play_sec, 0) + v_delta);
    v_tick := now();
  else
    v_play_sec := coalesce(v_guest.play_sec, 0);
    v_tick := null;
  end if;

  update public.listen_guests
  set seen_at = now(),
      client = public._listen_client(p_client),
      play_sec = v_play_sec,
      play_tick_at = v_tick
  where id = v_guest.id;

  return jsonb_build_object(
    'ok', true,
    'role', 'guest',
    'room', public._listen_room_json(v_room),
    'ref_sec', v_play_sec,
    'ref_ready', (v_play_sec >= 120 and not coalesce(v_guest.ref_done, false)),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nick', m.nick, 'status', m.status, 'online', m.seen_at > now() - interval '30 seconds', 'client', m.client
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      where m.room_id = v_room.id and m.status <> 'declined'
    ),
    'guests', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'online', g.seen_at > now() - interval '30 seconds', 'client', g.client
      ) order by g.created_at), '[]'::jsonb)
      from public.listen_guests g
      where g.room_id = v_room.id and g.seen_at >= now() - interval '90 seconds'
    ),
    'invites', '[]'::jsonb
  );
end;
$$;

-- Updated listen_sync: keeps exact signature (text, text, jsonb default null).
-- Adds "removed": true once to a kicked member when their role is 'none'.
create or replace function public.listen_sync(p_nick text, p_secret text, p_state jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nick text := lower(btrim(coalesce(p_nick, '')));
  v_role text := 'none';
  v_has_ack boolean := false;
  v_ack bigint := 0;
  v_has_state boolean := false;
  v_state jsonb;
  v_room public.listen_rooms%rowtype;
  v_ref_count integer := 0;
  v_ref_paid boolean := false;
  v_ref_trial_ends bigint := 0;
  v_removed boolean := false;
  v_kicked_key text;
begin
  if not public._verify_profile_secret(v_nick, p_secret) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  update public.listen_rooms set seen_at = now() where host_nick = v_nick;
  update public.listen_members
  set seen_at = now(), client = public._listen_client(p_state->>'client')
  where nick = v_nick and status = 'joined';
  perform public._listen_cleanup();

  select * into v_room from public.listen_rooms where host_nick = v_nick;
  if found then
    v_role := 'host';
    if p_state is not null and jsonb_typeof(p_state) = 'object' then
      if p_state ? 'ack' then
        if jsonb_typeof(p_state->'ack') <> 'number'
           or (p_state->>'ack') !~ '^[0-9]{1,18}$' then
          return jsonb_build_object('ok', false, 'error', 'invalid_input');
        end if;
        v_has_ack := true;
        v_ack := (p_state->>'ack')::bigint;
      end if;

      if p_state ? 'video_id' and jsonb_typeof(p_state->'video_id') <> 'null' then
        v_state := public._listen_validate_state(p_state);
        if coalesce((v_state->>'ok')::boolean, false) is true then
          v_has_state := true;
        elsif v_has_ack then
          return v_state;
        end if;
      end if;

      if v_has_ack then
        update public.listen_rooms
        set shared_control = true,
            video_id = case when v_has_state and control_seq = v_ack then v_state->>'video_id' else video_id end,
            title = case when v_has_state and control_seq = v_ack then v_state->>'title' else title end,
            artist = case when v_has_state and control_seq = v_ack then v_state->>'artist' else artist end,
            art = case when v_has_state and control_seq = v_ack then v_state->>'art' else art end,
            position_sec = case when v_has_state and control_seq = v_ack then (v_state->>'position_sec')::double precision else position_sec end,
            is_playing = case when v_has_state and control_seq = v_ack then (v_state->>'is_playing')::boolean else is_playing end,
            state_at = case when v_has_state and control_seq = v_ack then now() else state_at end
        where id = v_room.id
        returning * into v_room;
      elsif v_has_state then
        update public.listen_rooms
        set shared_control = false,
            video_id = v_state->>'video_id',
            title = v_state->>'title',
            artist = v_state->>'artist',
            art = v_state->>'art',
            position_sec = (v_state->>'position_sec')::double precision,
            is_playing = (v_state->>'is_playing')::boolean,
            state_at = now()
        where id = v_room.id
        returning * into v_room;
      end if;
    elsif p_state is not null and jsonb_typeof(p_state) <> 'null' then
      return jsonb_build_object('ok', false, 'error', 'invalid_input');
    end if;

    select count(*)::integer into v_ref_count
    from public.listen_referrals r
    join public.pro_licenses l on l.id = r.host_license_id
    where l.nick = v_nick and r.host_awarded = true;

    select (l.trial_ends_at is null),
           coalesce(extract(epoch from l.trial_ends_at)::bigint, 0)
    into v_ref_paid, v_ref_trial_ends
    from public.pro_licenses l
    where l.nick = v_nick
    limit 1;
  else
    select r.* into v_room
    from public.listen_rooms r
    join public.listen_members m on m.room_id = r.id
    where m.nick = v_nick and m.status = 'joined';
    if found then
      v_role := 'guest';
    else
      delete from public.listen_kicks
      where kind = 'member'
        and target_key = v_nick
        and kicked_at >= now() - interval '5 minutes'
      returning target_key into v_kicked_key;
      v_removed := (v_kicked_key is not null);
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'role', v_role,
    'code', case when v_role = 'host' then v_room.join_code else null end,
    'room', case when v_role = 'none' then null else public._listen_room_json(v_room) end,
    'ref_count', case when v_role = 'host' then v_ref_count else 0 end,
    'ref_cap', 3,
    'ref_paid', case when v_role = 'host' then coalesce(v_ref_paid, false) else false end,
    'ref_trial_ends', case when v_role = 'host' then coalesce(v_ref_trial_ends, 0) else 0 end,
    'members', case when v_role = 'none' then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nick', m.nick, 'status', m.status, 'online', m.seen_at > now() - interval '30 seconds', 'client', m.client
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      where m.room_id = v_room.id and m.status <> 'declined'
    ) end,
    'guests', case when v_role = 'none' then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'online', g.seen_at > now() - interval '30 seconds', 'client', g.client
      ) order by g.created_at), '[]'::jsonb)
      from public.listen_guests g
      where g.room_id = v_room.id and g.seen_at >= now() - interval '90 seconds'
    ) end,
    'invites', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'room', r.id, 'host', r.host_nick, 'title', r.title, 'artist', r.artist, 'art', r.art
      ) order by m.created_at), '[]'::jsonb)
      from public.listen_members m
      join public.listen_rooms r on r.id = m.room_id
      where m.nick = v_nick and m.status = 'invited'
    )
  ) || case when v_removed then jsonb_build_object('removed', true) else '{}'::jsonb end;
end;
$$;

-- ---------------------------------------------------------------------------
-- b. listen_referral_claim: lock listen_guests FOR UPDATE and bail if ref_done
-- ---------------------------------------------------------------------------
-- Lock order: listen_guests -> advisory(listen_ref:<host_license_id>) -> pro_licenses ORDER BY id -> listen_referrals.

create or replace function public.listen_referral_claim(
  p_guest uuid,
  p_secret text,
  p_machine text,
  p_device_id text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text := btrim(coalesce(p_secret, ''));
  v_machine text := lower(btrim(coalesce(p_machine, '')));
  v_dev text := btrim(coalesce(p_device_id, ''));
  v_hash text;
  v_guest public.listen_guests%rowtype;
  v_room public.listen_rooms%rowtype;
  v_host_lic_id uuid;
  v_host_lic public.pro_licenses%rowtype;
  v_guest_lic public.pro_licenses%rowtype;
  v_has_guest_lic boolean := false;
  v_host_awards integer := 0;
  v_host_awarded boolean := false;
  v_guest_new_ends timestamptz := null;
  v_inserted_machine text;
  v_status text := 'pending_trial';
begin
  if p_guest is null or length(v_secret) not between 12 and 200 or v_machine !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;

  v_hash := encode(extensions.digest(v_secret, 'sha256'), 'hex');

  select * into v_guest from public.listen_guests where id = p_guest for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;
  if v_guest.secret_hash <> v_hash then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  if coalesce(v_guest.ref_done, false) then
    return jsonb_build_object('ok', true, 'status', 'already');
  end if;

  select * into v_room from public.listen_rooms where id = v_guest.room_id;
  if not found or v_room.seen_at < now() - interval '90 seconds' then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;

  if coalesce(v_guest.play_sec, 0) < 120 then
    return jsonb_build_object('ok', true, 'status', 'not_ready', 'play_sec', coalesce(v_guest.play_sec, 0));
  end if;

  select id into v_host_lic_id from public.pro_licenses where nick = v_room.host_nick limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;

  -- Serialize claims per host license to keep the lifetime cap exact.
  perform pg_advisory_xact_lock(hashtext('listen_ref:' || v_host_lic_id::text));

  -- Lock all involved pro_licenses rows in deterministic id order (no deadlocks).
  perform 1
  from public.pro_licenses
  where id = v_host_lic_id or trial_machine = v_machine
  order by id asc
  for update;

  select * into v_host_lic from public.pro_licenses where id = v_host_lic_id;
  if not found or not public._license_live(v_host_lic.is_active, v_host_lic.trial_ends_at) then
    return jsonb_build_object('ok', false, 'error', 'ended');
  end if;

  -- Self-invite check against host's trial machine hash or known device IDs.
  if (v_host_lic.trial_machine is not null and v_host_lic.trial_machine = v_machine)
     or (v_dev <> '' and v_host_lic.activated_devices ? v_dev) then
    update public.listen_guests set ref_done = true where id = v_guest.id;
    return jsonb_build_object('ok', true, 'status', 'self');
  end if;

  -- Already claimed / rewarded on this PC?
  if exists (select 1 from public.listen_referrals where guest_machine = v_machine) then
    update public.listen_guests set ref_done = true where id = v_guest.id;
    return jsonb_build_object('ok', true, 'status', 'already');
  end if;

  -- Existing license on this PC opened before this guest session, or not live (expired/revoked)?
  select * into v_guest_lic from public.pro_licenses where trial_machine = v_machine limit 1;
  v_has_guest_lic := found;
  if v_has_guest_lic and (
    v_guest_lic.created_at < v_guest.created_at
    or not public._license_live(v_guest_lic.is_active, v_guest_lic.trial_ends_at)
  ) then
    update public.listen_guests set ref_done = true where id = v_guest.id;
    return jsonb_build_object('ok', true, 'status', 'not_new');
  end if;
  if v_dev <> '' and exists (
    select 1 from public.pro_licenses
    where activated_devices ? v_dev and created_at < v_guest.created_at
  ) then
    update public.listen_guests set ref_done = true where id = v_guest.id;
    return jsonb_build_object('ok', true, 'status', 'not_new');
  end if;

  -- Paid host license is never modified or shortened; guest still receives +7 days.
  if v_host_lic.trial_ends_at is not null then
    select count(*)::integer into v_host_awards
    from public.listen_referrals
    where host_license_id = v_host_lic.id and host_awarded = true;
    if v_host_awards < 3 then
      v_host_awarded := true;
    end if;
  end if;

  insert into public.listen_referrals (guest_machine, host_license_id, room_id, host_awarded, guest_claimed_at)
  values (
    v_machine,
    v_host_lic.id,
    v_room.id,
    v_host_awarded,
    case when v_has_guest_lic then now() else null end
  )
  on conflict (guest_machine) do nothing
  returning guest_machine into v_inserted_machine;

  if v_inserted_machine is null then
    update public.listen_guests set ref_done = true where id = v_guest.id;
    return jsonb_build_object('ok', true, 'status', 'already');
  end if;

  if v_host_awarded then
    update public.pro_licenses
    set trial_ends_at = greatest(now(), trial_ends_at) + interval '7 days'
    where id = v_host_lic.id
      and trial_ends_at is not null
      and public._license_live(is_active, trial_ends_at);
  end if;

  if v_has_guest_lic and v_guest_lic.trial_ends_at is not null
     and public._license_live(v_guest_lic.is_active, v_guest_lic.trial_ends_at) then
    update public.pro_licenses
    set trial_ends_at = greatest(now(), trial_ends_at) + interval '7 days'
    where id = v_guest_lic.id
      and trial_ends_at is not null
      and public._license_live(is_active, trial_ends_at)
    returning trial_ends_at into v_guest_new_ends;
    v_status := 'awarded';
  else
    v_status := 'pending_trial';
  end if;

  update public.listen_guests set ref_done = true where id = v_guest.id;

  return jsonb_build_object(
    'ok', true,
    'status', v_status,
    'bonus_days', 7,
    'host_awarded', v_host_awarded,
    'host_cap_reached', (v_host_lic.trial_ends_at is not null and not v_host_awarded),
    'trial_ends', case when v_guest_new_ends is not null then extract(epoch from v_guest_new_ends)::bigint else null end
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- c. start_pro_trial: per-IP limit (5/h, salted hash, 24h TTL) + global 1000/h
-- ---------------------------------------------------------------------------

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.trial_ip_salt (
  id boolean primary key default true check (id),
  salt text not null,
  created_at timestamptz not null default now()
);
alter table private.trial_ip_salt enable row level security;
revoke all on table private.trial_ip_salt from public, anon, authenticated;

insert into private.trial_ip_salt (id, salt)
values (true, encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (id) do nothing;

create table if not exists private.trial_ip_hits (
  id bigserial primary key,
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index if not exists trial_ip_hits_hash_created
  on private.trial_ip_hits (ip_hash, created_at);
create index if not exists trial_ip_hits_created
  on private.trial_ip_hits (created_at);
alter table private.trial_ip_hits enable row level security;
revoke all on table private.trial_ip_hits from public, anon, authenticated;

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
  v_bonus_days integer := 0;
  v_headers_raw text;
  v_headers jsonb;
  v_ip text;
  v_salt text;
  v_ip_hash text := null;
begin
  if length(v_dev) not between 8 and 64 or v_machine !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_input');
  end if;

  -- One at a time: the same PC cannot get two trials and the hourly limits are exact
  perform pg_advisory_xact_lock(hashtext('start_pro_trial'));

  -- Existing trial on this PC is always returned without counting toward IP/global limits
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

  -- Purge expired rate-limit entries after 24 hours
  delete from private.trial_ip_hits where created_at < now() - interval '24 hours';

  -- Extract cf-connecting-ip only; missing or malformed headers fall back to the global fuse
  begin
    v_headers_raw := current_setting('request.headers', true);
    if v_headers_raw is not null and v_headers_raw <> '' then
      v_headers := v_headers_raw::jsonb;
      if jsonb_typeof(v_headers) = 'object' then
        v_ip := nullif(btrim(coalesce(v_headers->>'cf-connecting-ip', '')), '');
        if v_ip is not null and length(v_ip) between 3 and 64 then
          select salt into v_salt from private.trial_ip_salt where id = true;
          if v_salt is not null and v_salt <> '' then
            v_ip_hash := encode(extensions.digest(v_salt || ':' || v_ip, 'sha256'), 'hex');
          end if;
        end if;
      end if;
    end if;
  exception when others then
    v_ip_hash := null;
  end;

  if v_ip_hash is not null then
    if (select count(*) from private.trial_ip_hits
        where ip_hash = v_ip_hash and created_at > now() - interval '1 hour') >= 5 then
      return jsonb_build_object('ok', false, 'error', 'trial_busy');
    end if;
  end if;

  -- Global fuse raised to 1000/hour so one script cannot block all new users
  if (select count(*) from public.pro_licenses
      where trial_machine is not null and created_at > now() - interval '1 hour') >= 1000 then
    return jsonb_build_object('ok', false, 'error', 'trial_busy');
  end if;

  -- Nicks of trials that ended long ago without a purchase become free again
  delete from public.profiles p
  using public.pro_licenses l
  where l.nick = p.nick and l.trial_ends_at < now() - interval '90 days';

  perform 1 from public.listen_referrals
  where guest_machine = v_machine and guest_claimed_at is null
  for update;
  if found then
    v_bonus_days := 7;
  end if;

  select g.license_key into v_key from public.generate_pro_keys(1, 'Trial', false, 1) g;
  update public.pro_licenses
  set trial_machine = v_machine,
      trial_ends_at = now() + make_interval(days => 30 + v_bonus_days),
      activated_devices = jsonb_build_array(v_dev),
      activated_at = now()
  where license_key = v_key and trial_machine is null and activated_at is null
  returning * into v_row;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'trial_busy');
  end if;

  if v_ip_hash is not null then
    insert into private.trial_ip_hits (ip_hash) values (v_ip_hash);
  end if;

  if v_bonus_days > 0 then
    update public.listen_referrals
    set guest_claimed_at = now()
    where guest_machine = v_machine and guest_claimed_at is null;
  end if;

  return jsonb_build_object(
    'ok', true, 'key', v_row.license_key,
    'trial_ends', extract(epoch from v_row.trial_ends_at)::bigint
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- d. Missing indexes
-- ---------------------------------------------------------------------------

create index if not exists friendships_addressee_nick
  on public.friendships (addressee_nick);

create index if not exists pro_licenses_trial_created_at
  on public.pro_licenses (created_at)
  where trial_machine is not null;

-- Explicit permissions matching existing style
revoke all on function public.listen_invite(text, text, text) from public;
revoke all on function public.listen_respond(text, text, uuid, boolean) from public;
revoke all on function public.listen_kick(text, text, text) from public;
revoke all on function public.listen_guest_kick(text, text, uuid) from public;
revoke all on function public.listen_guest_sync(uuid, text, text) from public;
revoke all on function public.listen_sync(text, text, jsonb) from public;
revoke all on function public.listen_referral_claim(uuid, text, text, text) from public;
revoke all on function public.start_pro_trial(text, text) from public;

grant execute on function public.listen_invite(text, text, text) to anon, authenticated;
grant execute on function public.listen_respond(text, text, uuid, boolean) to anon, authenticated;
grant execute on function public.listen_kick(text, text, text) to anon, authenticated;
grant execute on function public.listen_guest_kick(text, text, uuid) to anon, authenticated;
grant execute on function public.listen_guest_sync(uuid, text, text) to anon, authenticated;
grant execute on function public.listen_sync(text, text, jsonb) to anon, authenticated;
grant execute on function public.listen_referral_claim(uuid, text, text, text) to anon, authenticated;
grant execute on function public.start_pro_trial(text, text) to anon, authenticated;
