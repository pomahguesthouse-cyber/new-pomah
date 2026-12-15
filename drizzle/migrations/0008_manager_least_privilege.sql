-- 1. Helper: manager without admin/staff role
create or replace function public.is_restricted_manager(_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = _user_id and role::text = 'manager'
  ) and not exists (
    select 1 from public.user_roles
    where user_id = _user_id and role::text in ('admin', 'staff')
  )
$$;
revoke execute on function public.is_restricted_manager(uuid) from public, anon;
grant execute on function public.is_restricted_manager(uuid) to authenticated, service_role;

-- 2. Restrictive policies (AND-ed with the existing staff policies)
do $$
declare
  t text;
  deny_write text[] := array[
    'ai_intent_rules','competitor_prices','expenses','explore_items','guest_complaints',
    'guest_structured_memory','media_folders','page_elements','page_sections','property_managers',
    'room_blocks','room_daily_rates','room_types','rooms','seo_agent_logs','seo_ai_visibility',
    'seo_article_schedules','seo_faq_insights','seo_generated_articles','seo_generated_pages',
    'seo_internal_links','seo_keywords','seo_landing_briefs','seo_landing_pages','seo_landmarks',
    'seo_pages','seo_review_analysis','seo_schema_registry','seo_slug_redirects','sop_chunks',
    'sop_documents','user_modes','wa_booking_states','wa_correction_dataset','wa_correction_sessions',
    'wa_identity_aliases','wa_training_ignored_threads','walkthrough_hotspots','walkthrough_scenes',
    'walkthrough_tours','chatbot_training_suggestions'
  ];
  deny_delete text[] := array[
    'bookings','booking_rooms','guests','invoices','whatsapp_threads','whatsapp_messages',
    'ai_conversation_logs','notification_logs'
  ];
begin
  foreach t in array deny_write loop
    execute format('drop policy if exists "manager cannot insert" on public.%I', t);
    execute format('drop policy if exists "manager cannot update" on public.%I', t);
    execute format('drop policy if exists "manager cannot delete" on public.%I', t);
    execute format('create policy "manager cannot insert" on public.%I as restrictive for insert to authenticated with check (not (select public.is_restricted_manager((select auth.uid()))))', t);
    execute format('create policy "manager cannot update" on public.%I as restrictive for update to authenticated using (not (select public.is_restricted_manager((select auth.uid()))))', t);
    execute format('create policy "manager cannot delete" on public.%I as restrictive for delete to authenticated using (not (select public.is_restricted_manager((select auth.uid()))))', t);
  end loop;
  foreach t in array deny_delete loop
    execute format('drop policy if exists "manager cannot delete" on public.%I', t);
    execute format('create policy "manager cannot delete" on public.%I as restrictive for delete to authenticated using (not (select public.is_restricted_manager((select auth.uid()))))', t);
  end loop;
end $$;

drop policy if exists "manager cannot read expenses" on public.expenses;
create policy "manager cannot read expenses" on public.expenses
  as restrictive for select to authenticated
  using (not (select public.is_restricted_manager((select auth.uid()))));

-- 3. Storage: manager may only add WhatsApp reply attachments
drop policy if exists "manager cannot delete objects" on storage.objects;
create policy "manager cannot delete objects" on storage.objects
  as restrictive for delete to authenticated
  using (not (select public.is_restricted_manager((select auth.uid()))));
drop policy if exists "manager cannot update objects" on storage.objects;
create policy "manager cannot update objects" on storage.objects
  as restrictive for update to authenticated
  using (not (select public.is_restricted_manager((select auth.uid()))));
drop policy if exists "manager insert only wa-outbound" on storage.objects;
create policy "manager insert only wa-outbound" on storage.objects
  as restrictive for insert to authenticated
  with check (bucket_id = 'wa-outbound' or not (select public.is_restricted_manager((select auth.uid()))));

-- 4. Safe property profile for signed-in team members (no keys/tokens)
create or replace function public.get_staff_property_profile()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.is_staff(auth.uid()) or coalesce(auth.role(), '') = 'service_role' then (
      select public.get_public_property() || jsonb_build_object(
        'payment_bank_name', p.payment_bank_name,
        'payment_account_number', p.payment_account_number,
        'payment_account_holder', p.payment_account_holder
      )
      from public.properties p
      order by p.created_at asc
      limit 1
    )
    else null
  end
$$;
revoke execute on function public.get_staff_property_profile() from public, anon;
grant execute on function public.get_staff_property_profile() to authenticated, service_role;

-- 5. Booking procedures: require a team member
CREATE OR REPLACE FUNCTION public.create_admin_booking_with_lock(p_guest_name text, p_room_id uuid, p_check_in date, p_check_out date, p_nightly_rate numeric, p_status text DEFAULT 'pending'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_guest_id uuid;
  v_booking_id uuid;
  v_room_type_id uuid;
  v_property_id uuid;
  v_nights integer;
  v_conflict record;
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') and not public.is_staff(auth.uid()) then
    raise exception 'Akses ditolak.' using errcode = '42501';
  end if;

  if p_guest_name is null or length(trim(p_guest_name)) < 2 then
    raise exception 'Nama tamu wajib diisi.' using errcode = '22023';
  end if;

  if p_room_id is null then
    raise exception 'Room ID wajib diisi.' using errcode = '22023';
  end if;

  if p_check_in is null or p_check_out is null then
    raise exception 'Tanggal check-in dan check-out wajib diisi.' using errcode = '22023';
  end if;

  if p_check_out <= p_check_in then
    raise exception 'Tanggal check-out harus setelah tanggal check-in.' using errcode = '22023';
  end if;

  if p_nightly_rate is null or p_nightly_rate < 0 then
    raise exception 'Harga kamar tidak boleh negatif.' using errcode = '22023';
  end if;

  if p_status not in ('pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'expired') then
    raise exception 'Status booking tidak valid: %', p_status using errcode = '22023';
  end if;

  v_nights := greatest(1, p_check_out - p_check_in);

  select r.room_type_id, rt.property_id
    into v_room_type_id, v_property_id
  from public.rooms r
  join public.room_types rt on rt.id = r.room_type_id
  where r.id = p_room_id
  for update of r;

  if v_room_type_id is null or v_property_id is null then
    raise exception 'Data kamar tidak ditemukan atau belum terhubung ke property.' using errcode = 'P0002';
  end if;

  select b.id, b.reference_code, b.check_in, b.check_out, b.status
    into v_conflict
  from public.booking_rooms br
  join public.bookings b on b.id = br.booking_id
  where br.room_id = p_room_id
    and b.status in ('pending', 'confirmed', 'checked_in')
    and b.check_in < p_check_out
    and b.check_out > p_check_in
  order by b.check_in asc
  limit 1;

  if found then
    raise exception 'Kamar sudah terpakai pada % sampai %. Pilih kamar atau tanggal lain.',
      v_conflict.check_in,
      v_conflict.check_out
      using errcode = '23P01';
  end if;

  insert into public.guests (full_name)
  values (trim(p_guest_name))
  returning id into v_guest_id;

  insert into public.bookings (
    property_id,
    guest_id,
    check_in,
    check_out,
    nights,
    status,
    total_amount,
    source,
    expires_at
  )
  values (
    v_property_id,
    v_guest_id,
    p_check_in,
    p_check_out,
    v_nights,
    p_status::public.booking_status,
    p_nightly_rate * v_nights,
    'direct'::public.booking_source,
    now() + interval '1 hour'
  )
  returning id into v_booking_id;

  insert into public.booking_rooms (
    booking_id,
    room_id,
    room_type_id,
    nightly_rate
  )
  values (
    v_booking_id,
    p_room_id,
    v_room_type_id,
    p_nightly_rate
  );

  return v_booking_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_booking_room_with_lock(p_booking_id uuid, p_booking_room_id uuid, p_room_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_check_in date;
  v_check_out date;
  v_room_type_id uuid;
  v_conflict record;
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated')
     and (not public.is_staff(auth.uid()) or public.is_restricted_manager(auth.uid())) then
    raise exception 'Akses ditolak.' using errcode = '42501';
  end if;

  if p_booking_id is null then
    raise exception 'Booking ID wajib diisi.' using errcode = '22023';
  end if;

  if p_status not in ('pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'expired') then
    raise exception 'Status booking tidak valid: %', p_status using errcode = '22023';
  end if;

  select b.check_in, b.check_out
    into v_check_in, v_check_out
  from public.bookings b
  where b.id = p_booking_id
  for update;

  if v_check_in is null or v_check_out is null then
    raise exception 'Booking tidak ditemukan.' using errcode = 'P0002';
  end if;

  if p_booking_room_id is not null then
    perform 1
    from public.booking_rooms br
    where br.id = p_booking_room_id
      and br.booking_id = p_booking_id
    for update;

    if not found then
      raise exception 'Booking room tidak ditemukan atau tidak sesuai dengan booking.' using errcode = 'P0002';
    end if;
  end if;

  if p_room_id is not null then
    select r.room_type_id
      into v_room_type_id
    from public.rooms r
    where r.id = p_room_id
    for update;

    if v_room_type_id is null then
      raise exception 'Kamar tidak ditemukan.' using errcode = 'P0002';
    end if;

    select b.id, b.reference_code, b.check_in, b.check_out, b.status
      into v_conflict
    from public.booking_rooms br
    join public.bookings b on b.id = br.booking_id
    where br.room_id = p_room_id
      and b.id <> p_booking_id
      and b.status in ('pending', 'confirmed', 'checked_in')
      and b.check_in < v_check_out
      and b.check_out > v_check_in
    order by b.check_in asc
    limit 1;

    if found then
      raise exception 'Kamar sudah terpakai pada % sampai %. Pilih kamar atau tanggal lain.',
        v_conflict.check_in,
        v_conflict.check_out
        using errcode = '23P01';
    end if;
  end if;

  update public.bookings
  set status = p_status
  where id = p_booking_id;

  if p_booking_room_id is not null then
    update public.booking_rooms
    set
      room_id = p_room_id,
      room_type_id = coalesce(v_room_type_id, room_type_id)
    where id = p_booking_room_id
      and booking_id = p_booking_id;
  end if;
end;
$function$;

revoke execute on function public.create_admin_booking_with_lock(text, uuid, date, date, numeric, text) from public, anon;
grant execute on function public.create_admin_booking_with_lock(text, uuid, date, date, numeric, text) to authenticated, service_role;
revoke execute on function public.update_booking_room_with_lock(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.update_booking_room_with_lock(uuid, uuid, uuid, text) to authenticated, service_role;