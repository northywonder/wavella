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
