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
