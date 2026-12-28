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
