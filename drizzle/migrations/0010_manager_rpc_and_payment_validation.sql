-- Keep system callers and full staff unchanged; reject restricted managers at the procedure boundary.
DO $$
DECLARE
  f record;
  new_body text;
  definition text;
  guard text := E'BEGIN\n  IF auth.role() = ''authenticated'' AND public.is_restricted_manager(auth.uid()) THEN\n    RAISE EXCEPTION ''Akses ditolak untuk manager.'' USING ERRCODE = ''42501'';\n  END IF;';
BEGIN
  FOR f IN
    SELECT p.oid, p.proname, p.prosrc, l.lanname
    FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
    WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
      AND p.proname IN (
        'create_wa_correction_from_messages','create_wa_correction_session_from_thread',
        'delete_past_city_guide_events','merge_wa_threads_to_canonical_phone',
        'receive_whatsapp_message','save_message_metadata','update_booking_state',
        'update_conversation_topic','update_thread_autoreply_meta',
        'upsert_guest_structured_memory_from_summary','upsert_wa_identity_alias',
        'wa_queue_claim_next','wa_queue_cleanup_zombies','wa_queue_fail',
        'wa_queue_heartbeat','wa_queue_upsert','wa_queue_complete'
      )
  LOOP
    IF f.lanname = 'plpgsql' THEN
      new_body := regexp_replace(f.prosrc, '\mBEGIN\M', guard, 'i');
      IF new_body = f.prosrc THEN
        RAISE EXCEPTION 'Could not guard procedure %', f.proname;
      END IF;
      definition := pg_get_functiondef(f.oid);
      EXECUTE replace(definition, f.prosrc, new_body);
    ELSIF f.proname = 'wa_queue_complete' AND f.lanname = 'sql' THEN
      EXECUTE format(
        'CREATE OR REPLACE FUNCTION public.wa_queue_complete(%s) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS %L',
        pg_get_function_identity_arguments(f.oid),
        guard || E'\n' || f.prosrc || E'\nEND;'
      );
    ELSIF f.proname <> 'receive_whatsapp_message' THEN
      RAISE EXCEPTION 'Unexpected language for %', f.proname;
    END IF;
    -- The SQL receive_whatsapp_message wrapper delegates to a guarded overload.
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.guard_manager_booking_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_allowed text[] := array[
    'payment_status','paid_amount','payment_method','internal_notes','special_requests',
    'guest_id','updated_at','status','expires_at'
  ];
BEGIN
  IF pg_trigger_depth() > 1 OR v_uid IS NULL OR NOT public.is_restricted_manager(v_uid) THEN
    RETURN new;
  END IF;
  IF (to_jsonb(new) - v_allowed) IS DISTINCT FROM (to_jsonb(old) - v_allowed) THEN
    RAISE EXCEPTION 'Manager hanya dapat mengubah status pembayaran booking.' USING ERRCODE = '42501';
  END IF;
  IF new.status IS DISTINCT FROM old.status
     AND NOT (old.status::text = 'pending' AND new.status::text = 'confirmed') THEN
    RAISE EXCEPTION 'Manager hanya dapat mengonfirmasi booking yang masih pending.' USING ERRCODE = '42501';
  END IF;
  IF new.paid_amount IS NULL OR new.paid_amount < 0 OR new.paid_amount::text IN ('NaN','Infinity','-Infinity') THEN
    RAISE EXCEPTION 'Nominal pembayaran tidak valid.' USING ERRCODE = '22023';
  END IF;
  new.payment_status := CASE
    WHEN new.paid_amount <= 0 THEN 'unpaid'::public.payment_status
    WHEN new.paid_amount >= new.total_amount THEN 'paid'::public.payment_status
    ELSE 'partial'::public.payment_status
  END;
  RETURN new;
END;
$$;