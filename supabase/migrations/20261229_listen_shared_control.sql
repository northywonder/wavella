-- Shared playback control for Listen Together.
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
