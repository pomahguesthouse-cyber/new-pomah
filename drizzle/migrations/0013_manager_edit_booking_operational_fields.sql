CREATE OR REPLACE FUNCTION public.manager_edit_booking(p_actor uuid, p_edit jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_booking public.bookings%rowtype;
  v_id uuid := (p_edit->>'id')::uuid;
  v_in date := (p_edit->>'check_in')::date;
  v_out date := (p_edit->>'check_out')::date;
  v_adults integer := (p_edit->>'adults')::integer;
  v_children integer := (p_edit->>'children')::integer;
  v_under integer := coalesce((p_edit->>'children_under_5')::integer,0);
  v_paid numeric := (p_edit->>'paid_amount')::numeric;
  v_status public.booking_status := (p_edit->>'status')::public.booking_status;
  v_rooms jsonb := '[]'::jsonb;
  v_item jsonb;
  v_room record;
  v_old public.booking_rooms%rowtype;
  v_rate numeric;
  v_eb integer;
  v_eb_rate numeric;
  v_capacity integer := 0;
  v_total numeric := 0;
  v_same boolean;
  v_payment public.payment_status;
BEGIN
  IF coalesce(auth.role(),'') <> 'service_role' OR NOT coalesce(public.is_restricted_manager(p_actor),false) THEN
    RAISE EXCEPTION 'Akses ditolak.' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_booking FROM public.bookings WHERE id=v_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Booking tidak ditemukan.'; END IF;
  IF v_out <= v_in OR v_in IS NULL OR v_out IS NULL THEN RAISE EXCEPTION 'Tanggal check-out harus setelah check-in.'; END IF;
  IF v_adults IS NULL OR v_children IS NULL OR v_adults NOT BETWEEN 1 AND 20 OR v_children NOT BETWEEN 0 AND 20 OR v_under NOT BETWEEN 0 AND v_children THEN
    RAISE EXCEPTION 'Jumlah tamu tidak valid.';
  END IF;
  IF v_paid IS NULL OR v_paid < 0 OR v_paid::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'Nominal pembayaran tidak valid.'; END IF;
  IF p_edit->>'source' IS DISTINCT FROM v_booking.source::text THEN RAISE EXCEPTION 'Manager tidak dapat mengubah sumber booking.'; END IF;
  IF v_status IS NULL OR (v_status IS DISTINCT FROM v_booking.status AND NOT (v_booking.status='pending' AND v_status='confirmed')) THEN
    RAISE EXCEPTION 'Manager hanya dapat mengonfirmasi booking yang masih pending.';
  END IF;
  IF jsonb_typeof(p_edit->'rooms') IS DISTINCT FROM 'array' OR jsonb_array_length(p_edit->'rooms') NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'Pilih minimal satu kamar.'; END IF;
  IF (SELECT count(DISTINCT x->>'room_id') FROM jsonb_array_elements(p_edit->'rooms') x) <> jsonb_array_length(p_edit->'rooms') THEN RAISE EXCEPTION 'Kamar tidak boleh dipilih dua kali.'; END IF;
  -- Kunci kamar dalam urutan tetap untuk mencegah konflik antar penyimpanan.
  PERFORM r.id FROM public.rooms r WHERE r.id IN (SELECT (x->>'room_id')::uuid FROM jsonb_array_elements(p_edit->'rooms') x) ORDER BY r.id FOR UPDATE;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_edit->'rooms') LOOP
    SELECT r.id, r.room_type_id, rt.property_id, rt.base_rate, rt.extrabed_rate, rt.capacity, rt.extrabed_capacity
      INTO v_room FROM public.rooms r JOIN public.room_types rt ON rt.id=r.room_type_id WHERE r.id=(v_item->>'room_id')::uuid;
    IF NOT FOUND OR v_room.property_id IS DISTINCT FROM v_booking.property_id THEN RAISE EXCEPTION 'Kamar tidak valid untuk properti booking ini.'; END IF;
    SELECT * INTO v_old FROM public.booking_rooms WHERE booking_id=v_id AND room_id=v_room.id;
    IF FOUND THEN
      v_rate := v_old.nightly_rate; v_eb := coalesce(v_old.extra_bed_count,0); v_eb_rate := coalesce(v_old.extra_bed_rate,0);
    ELSE
      v_rate := v_room.base_rate; v_eb := 0; v_eb_rate := coalesce(v_room.extrabed_rate,0);
    END IF;
    IF v_rate IS NULL OR v_rate < 0 OR v_rate::text IN ('NaN','Infinity','-Infinity') OR v_eb > coalesce(v_room.extrabed_capacity,0) THEN RAISE EXCEPTION 'Tarif atau kapasitas extra bed tidak valid.'; END IF;
    IF EXISTS (SELECT 1 FROM public.booking_rooms br JOIN public.bookings b ON b.id=br.booking_id WHERE br.room_id=v_room.id AND b.id<>v_id AND b.status IN ('pending','confirmed','checked_in') AND b.check_in<v_out AND b.check_out>v_in) THEN
      RAISE EXCEPTION 'Kamar sudah terpakai pada tanggal tersebut. Pilih kamar atau tanggal lain.' USING ERRCODE='23P01';
    END IF;
    v_capacity := v_capacity + coalesce(v_room.capacity,0) + v_eb;
    v_total := v_total + (v_rate + v_eb*v_eb_rate)*(v_out-v_in);
    v_rooms := v_rooms || jsonb_build_array(jsonb_build_object('room_id',v_room.id,'room_type_id',v_room.room_type_id,'nightly_rate',v_rate,'extra_bed_count',v_eb,'extra_bed_rate',v_eb_rate));
  END LOOP;
  IF v_adults + v_children - v_under > v_capacity THEN RAISE EXCEPTION 'Jumlah tamu melebihi kapasitas kamar yang dipilih.'; END IF;
  v_same := v_in=v_booking.check_in AND v_out=v_booking.check_out AND
    (SELECT array_agg((x->>'room_id')::uuid ORDER BY x->>'room_id') FROM jsonb_array_elements(v_rooms) x) IS NOT DISTINCT FROM
    (SELECT array_agg(room_id ORDER BY room_id::text) FROM public.booking_rooms WHERE booking_id=v_id);
  IF v_same THEN v_total := v_booking.total_amount; END IF;
  v_payment := CASE WHEN v_paid<=0 THEN 'unpaid'::public.payment_status WHEN v_paid>=v_total THEN 'paid'::public.payment_status ELSE 'partial'::public.payment_status END;
  IF NOT v_same THEN DELETE FROM public.booking_rooms WHERE booking_id=v_id; END IF;
  UPDATE public.bookings SET check_in=v_in,check_out=v_out,nights=v_out-v_in,adults=v_adults,children=v_children,status=v_status,total_amount=v_total,paid_amount=v_paid,payment_status=v_payment,
    guest_id=(p_edit->>'guest_id')::uuid,special_requests=p_edit->>'special_requests',internal_notes=p_edit->>'internal_notes' WHERE id=v_id;
  IF NOT v_same THEN
    INSERT INTO public.booking_rooms(booking_id,room_id,room_type_id,nightly_rate,extra_bed_count,extra_bed_rate)
    SELECT v_id,(x->>'room_id')::uuid,(x->>'room_type_id')::uuid,(x->>'nightly_rate')::numeric,(x->>'extra_bed_count')::integer,(x->>'extra_bed_rate')::numeric FROM jsonb_array_elements(v_rooms) x;
  END IF;
  RETURN jsonb_build_object('total',v_total,'paid',v_paid,'status',v_payment);
END;
$$;
REVOKE ALL ON FUNCTION public.manager_edit_booking(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.manager_edit_booking(uuid,jsonb) TO service_role;