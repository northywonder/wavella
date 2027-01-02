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
