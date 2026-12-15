DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'ai_intent_rules','ai_retry_audit','competitor_prices','property_managers',
    'chatbot_training_examples','chatbot_training_suggestions','manager_test_modes',
    'media_folders','page_elements','page_sections','seo_agent_logs','seo_ai_visibility',
    'seo_article_schedules','seo_faq_insights','seo_generated_pages','seo_internal_links',
    'seo_keywords','seo_landing_briefs','seo_review_analysis','seo_schema_registry',
    'sop_chunks','sop_documents','user_modes','wa_booking_states','wa_conversation_queue',
    'wa_correction_dataset','wa_correction_sessions','wa_identity_aliases','wa_training_ignored_threads',
    'notification_logs'
  ] LOOP
    EXECUTE format('CREATE POLICY "manager cannot read private configuration" ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (NOT (SELECT public.is_restricted_manager((SELECT auth.uid()))))', t);
  END LOOP;
END $$;