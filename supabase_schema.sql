-- YT Wave Music — Production Supabase Schema (Zero Public Access — Hashed Secrets + Verified RPCs)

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
