create or replace function public.guard_manager_booking_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_allowed text[] := array[
    'payment_status','paid_amount','payment_method','internal_notes','special_requests',
    'guest_id','updated_at','status','expires_at'
  ];
begin
  -- Hanya perubahan langsung dari pemanggil; perubahan dari trigger lain dilewati.
  if pg_trigger_depth() > 1 or v_uid is null or not public.is_restricted_manager(v_uid) then
    return new;
  end if;
  if (to_jsonb(new) - v_allowed) is distinct from (to_jsonb(old) - v_allowed) then
    raise exception 'Manager hanya dapat mengubah status pembayaran booking.' using errcode = '42501';
  end if;
  if new.status is distinct from old.status
     and not (old.status::text = 'pending' and new.status::text = 'confirmed') then
    raise exception 'Manager hanya dapat mengonfirmasi booking yang masih pending.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists aa_guard_manager_booking_update on public.bookings;
create trigger aa_guard_manager_booking_update
  before update on public.bookings
  for each row execute function public.guard_manager_booking_update();

create or replace function public.guard_manager_booking_room_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if pg_trigger_depth() > 1 or v_uid is null or not public.is_restricted_manager(v_uid) then
    return new;
  end if;
  raise exception 'Manager tidak dapat mengubah kamar atau harga booking.' using errcode = '42501';
end;
$$;

drop trigger if exists aa_guard_manager_booking_room_update on public.booking_rooms;
create trigger aa_guard_manager_booking_room_update
  before update on public.booking_rooms
  for each row execute function public.guard_manager_booking_room_update();