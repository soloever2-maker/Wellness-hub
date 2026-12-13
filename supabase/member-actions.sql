-- Align with Enjy — phase 2a: server-side member actions
-- Only ADDS four new functions. Changes no tables, no policies, no rows.
-- The live app keeps working as today; the new app code (test branch) uses these.

-- Freeze my package
create or replace function public.freeze_my_package(p_package_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_client uuid; v_pkg record;
begin
  select id into v_client from users where auth_id = auth.uid() and status = 'approved';
  if v_client is null then return jsonb_build_object('status', 'unauthorized'); end if;

  select id, status into v_pkg from client_packages
   where id = p_package_id and client_id = v_client for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_pkg.status <> 'active' then return jsonb_build_object('status', 'not_active'); end if;

  update client_packages set status = 'frozen', freeze_start = now() where id = p_package_id;
  return jsonb_build_object('status', 'ok', 'freeze_start', now());
end;
$$;

-- Unfreeze my package: extend expiry by the frozen days (capped by max_freeze_days)
create or replace function public.unfreeze_my_package(p_package_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_client uuid; v_pkg record; v_days int; v_max numeric; v_expiry timestamptz;
begin
  select id into v_client from users where auth_id = auth.uid() and status = 'approved';
  if v_client is null then return jsonb_build_object('status', 'unauthorized'); end if;

  select id, status, freeze_start, expiry_date into v_pkg from client_packages
   where id = p_package_id and client_id = v_client for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_pkg.status <> 'frozen' then return jsonb_build_object('status', 'not_frozen'); end if;

  v_days := case when v_pkg.freeze_start is null then 0
                 else ceil(extract(epoch from (now() - v_pkg.freeze_start)) / 86400)::int end;
  select nullif(regexp_replace(value, '[^0-9.]', '', 'g'), '')::numeric into v_max
    from settings where key = 'max_freeze_days';
  if v_max is not null then v_days := least(v_days, v_max::int); end if;
  v_days := greatest(v_days, 0);

  v_expiry := v_pkg.expiry_date + make_interval(days => v_days);
  update client_packages
     set status = 'active', freeze_start = null, freeze_end = now(), expiry_date = v_expiry
   where id = p_package_id;
  return jsonb_build_object('status', 'ok', 'expiry_date', v_expiry);
end;
$$;

-- Cancel (expire) my package
create or replace function public.cancel_my_package(p_package_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_client uuid;
begin
  select id into v_client from users where auth_id = auth.uid() and status = 'approved';
  if v_client is null then return jsonb_build_object('status', 'unauthorized'); end if;

  update client_packages set status = 'expired'
   where id = p_package_id and client_id = v_client and status in ('active', 'frozen');
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  return jsonb_build_object('status', 'ok');
end;
$$;

-- Check in to my booking (same day window as the app: from the start of the
-- class day in Cairo until the end of that day, or 60 minutes after the class)
create or replace function public.check_in_booking(p_booking_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_client uuid; v_b record; v_open timestamptz; v_close timestamptz;
begin
  select id into v_client from users where auth_id = auth.uid() and status = 'approved';
  if v_client is null then return jsonb_build_object('status', 'unauthorized'); end if;

  select b.id, b.status, s.start_time, s.end_time into v_b
    from bookings b join class_sessions s on s.id = b.session_id
   where b.id = p_booking_id and b.client_id = v_client
   for update of b;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_b.status = 'attended' then return jsonb_build_object('status', 'already_attended'); end if;
  if v_b.status <> 'confirmed' then return jsonb_build_object('status', 'not_confirmed'); end if;

  v_open  := date_trunc('day', v_b.start_time at time zone 'Africa/Cairo') at time zone 'Africa/Cairo';
  v_close := greatest(
    coalesce(v_b.end_time, v_b.start_time) + interval '60 minutes',
    (date_trunc('day', coalesce(v_b.end_time, v_b.start_time) at time zone 'Africa/Cairo')
       + interval '1 day' - interval '1 millisecond') at time zone 'Africa/Cairo'
  );
  if now() < v_open or now() > v_close then
    return jsonb_build_object('status', 'outside_window');
  end if;

  update bookings set status = 'attended' where id = p_booking_id;
  return jsonb_build_object('status', 'ok');
end;
$$;

revoke execute on function public.freeze_my_package(uuid)   from public, anon;
revoke execute on function public.unfreeze_my_package(uuid) from public, anon;
revoke execute on function public.cancel_my_package(uuid)   from public, anon;
revoke execute on function public.check_in_booking(uuid)    from public, anon;
grant  execute on function public.freeze_my_package(uuid)   to authenticated;
grant  execute on function public.unfreeze_my_package(uuid) to authenticated;
grant  execute on function public.cancel_my_package(uuid)   to authenticated;
grant  execute on function public.check_in_booking(uuid)    to authenticated;
