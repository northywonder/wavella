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
