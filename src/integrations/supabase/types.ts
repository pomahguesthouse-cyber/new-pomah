export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      _bak_ailab_20261014_properties: {
        Row: {
          ai_lab_config: Json | null
          backed_up_at: string | null
          id: string | null
        }
        ComputedFields: never
        Insert: {
          ai_lab_config?: Json | null
          backed_up_at?: string | null
          id?: string | null
        }
        Update: {
          ai_lab_config?: Json | null
          backed_up_at?: string | null
          id?: string | null
        }
        Relationships: []
      }
      _bak_alertwa_20261207_notification_logs: {
        Row: {
          attachment_url: string | null
          attempts: number | null
          channel: string | null
          created_at: string | null
          dedupe_key: string | null
          error: string | null
          event_type: string | null
          id: string | null
          message: string | null
          provider_message_id: string | null
          recipient_phone: string | null
          recipient_role: string | null
          related_id: string | null
          sent_at: string | null
          status: string | null
        }
        ComputedFields: never
        Insert: {
          attachment_url?: string | null
          attempts?: number | null
          channel?: string | null
          created_at?: string | null
          dedupe_key?: string | null
          error?: string | null
          event_type?: string | null
          id?: string | null
          message?: string | null
          provider_message_id?: string | null
          recipient_phone?: string | null
          recipient_role?: string | null
          related_id?: string | null
          sent_at?: string | null
          status?: string | null
        }
        Update: {
          attachment_url?: string | null
          attempts?: number | null
          channel?: string | null
          created_at?: string | null
          dedupe_key?: string | null
          error?: string | null
          event_type?: string | null
          id?: string | null
          message?: string | null
          provider_message_id?: string | null
          recipient_phone?: string | null
          recipient_role?: string | null
          related_id?: string | null
          sent_at?: string | null
          status?: string | null
        }
        Relationships: []
      }
      _bak_azairul_20261016_booking_rooms: {
        Row: {
          booking_id: string | null
          booking_status: string | null
          check_in: string | null
          check_out: string | null
          created_at: string | null
          extra_bed_count: number | null
          extra_bed_rate: number | null
          id: string | null
          nightly_rate: number | null
          room_id: string | null
          room_type_id: string | null
        }
        ComputedFields: never
        Insert: {
          booking_id?: string | null
          booking_status?: string | null
          check_in?: string | null
          check_out?: string | null
          created_at?: string | null
          extra_bed_count?: number | null
          extra_bed_rate?: number | null
          id?: string | null
          nightly_rate?: number | null
          room_id?: string | null
          room_type_id?: string | null
        }
        Update: {
          booking_id?: string | null
          booking_status?: string | null
          check_in?: string | null
          check_out?: string | null
          created_at?: string | null
          extra_bed_count?: number | null
          extra_bed_rate?: number | null
          id?: string | null
          nightly_rate?: number | null
          room_id?: string | null
          room_type_id?: string | null
        }
        Relationships: []
      }
      _bak_azairul_20261016_bookings: {
        Row: {
          adults: number | null
          check_in: string | null
          check_in_time: string | null
          check_out: string | null
          check_out_time: string | null
          children: number | null
          created_at: string | null
          expires_at: string | null
          guest_id: string | null
          id: string | null
          idempotency_key: string | null
          internal_notes: string | null
          nightly_rate: number | null
          nights: number | null
          paid_amount: number | null
          payment_method: string | null
          payment_status: Database["public"]["Enums"]["payment_status"] | null
          property_id: string | null
          reference_code: string | null
          room_id: string | null
          room_type_id: string | null
          source: Database["public"]["Enums"]["booking_source"] | null
          special_requests: string | null
          status: Database["public"]["Enums"]["booking_status"] | null
          total_amount: number | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          adults?: number | null
          check_in?: string | null
          check_in_time?: string | null
          check_out?: string | null
          check_out_time?: string | null
          children?: number | null
          created_at?: string | null
          expires_at?: string | null
          guest_id?: string | null
          id?: string | null
          idempotency_key?: string | null
          internal_notes?: string | null
          nightly_rate?: number | null
          nights?: number | null
          paid_amount?: number | null
          payment_method?: string | null
          payment_status?: Database["public"]["Enums"]["payment_status"] | null
          property_id?: string | null
          reference_code?: string | null
          room_id?: string | null
          room_type_id?: string | null
          source?: Database["public"]["Enums"]["booking_source"] | null
          special_requests?: string | null
          status?: Database["public"]["Enums"]["booking_status"] | null
          total_amount?: number | null
          updated_at?: string | null
        }
        Update: {
          adults?: number | null
          check_in?: string | null
          check_in_time?: string | null
          check_out?: string | null
          check_out_time?: string | null
          children?: number | null
          created_at?: string | null
          expires_at?: string | null
          guest_id?: string | null
          id?: string | null
          idempotency_key?: string | null
          internal_notes?: string | null
          nightly_rate?: number | null
          nights?: number | null
          paid_amount?: number | null
          payment_method?: string | null
          payment_status?: Database["public"]["Enums"]["payment_status"] | null
          property_id?: string | null
          reference_code?: string | null
          room_id?: string | null
          room_type_id?: string | null
          source?: Database["public"]["Enums"]["booking_source"] | null
          special_requests?: string | null
          status?: Database["public"]["Enums"]["booking_status"] | null
          total_amount?: number | null
          updated_at?: string | null
        }
        Relationships: []
      }
      _bak_azairul_20261016_wa_booking_states: {
        Row: {
          context: Json | null
          last_entity: Json | null
          last_topic: string | null
          phone: string | null
          slots: Json | null
          state: string | null
          topic_updated_at: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          context?: Json | null
          last_entity?: Json | null
          last_topic?: string | null
          phone?: string | null
          slots?: Json | null
          state?: string | null
          topic_updated_at?: string | null
          updated_at?: string | null
        }
        Update: {
          context?: Json | null
          last_entity?: Json | null
          last_topic?: string | null
          phone?: string | null
          slots?: Json | null
          state?: string | null
          topic_updated_at?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      _bak_bayartempat_20261031_sop_chunks: {
        Row: {
          content: string | null
          created_at: string | null
          document_id: string | null
          embedding: string | null
          id: string | null
          source_url: string | null
        }
        ComputedFields: never
        Insert: {
          content?: string | null
          created_at?: string | null
          document_id?: string | null
          embedding?: string | null
          id?: string | null
          source_url?: string | null
        }
        Update: {
          content?: string | null
          created_at?: string | null
          document_id?: string | null
          embedding?: string | null
          id?: string | null
          source_url?: string | null
        }
        Relationships: []
      }
      _bak_bayartempat_20261031_sop_documents: {
        Row: {
          agent_key: string | null
          content: string | null
          created_at: string | null
          doc_category: string | null
          file_path: string | null
          file_type: string | null
          folder: string | null
          folder_id: string | null
          id: string | null
          name: string | null
          property_id: string | null
          source_url: string | null
          storage_bucket: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          agent_key?: string | null
          content?: string | null
          created_at?: string | null
          doc_category?: string | null
          file_path?: string | null
          file_type?: string | null
          folder?: string | null
          folder_id?: string | null
          id?: string | null
          name?: string | null
          property_id?: string | null
          source_url?: string | null
          storage_bucket?: string | null
          updated_at?: string | null
        }
        Update: {
          agent_key?: string | null
          content?: string | null
          created_at?: string | null
          doc_category?: string | null
          file_path?: string | null
          file_type?: string | null
          folder?: string | null
          folder_id?: string | null
          id?: string | null
          name?: string | null
          property_id?: string | null
          source_url?: string | null
          storage_bucket?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      _bak_bayartempat_20261031_training: {
        Row: {
          created_at: string | null
          embedding: string | null
          embedding_updated_at: string | null
          id: string | null
          ideal_assistant_response: string | null
          intent: string | null
          is_active: boolean | null
          language: string | null
          promoted_from_log_id: string | null
          slot_updates: Json | null
          source_file: string | null
          stage: string | null
          state_before: string | null
          training_type: string | null
          updated_at: string | null
          user_message: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string | null
          ideal_assistant_response?: string | null
          intent?: string | null
          is_active?: boolean | null
          language?: string | null
          promoted_from_log_id?: string | null
          slot_updates?: Json | null
          source_file?: string | null
          stage?: string | null
          state_before?: string | null
          training_type?: string | null
          updated_at?: string | null
          user_message?: string | null
        }
        Update: {
          created_at?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string | null
          ideal_assistant_response?: string | null
          intent?: string | null
          is_active?: boolean | null
          language?: string | null
          promoted_from_log_id?: string | null
          slot_updates?: Json | null
          source_file?: string | null
          stage?: string | null
          state_before?: string | null
          training_type?: string | null
          updated_at?: string | null
          user_message?: string | null
        }
        Relationships: []
      }
      _bak_booking_payment_20261108: {
        Row: {
          backed_up_at: string | null
          id: string | null
          paid_amount: number | null
          payment_status: Database["public"]["Enums"]["payment_status"] | null
          total_amount: number | null
        }
        ComputedFields: never
        Insert: {
          backed_up_at?: string | null
          id?: string | null
          paid_amount?: number | null
          payment_status?: Database["public"]["Enums"]["payment_status"] | null
          total_amount?: number | null
        }
        Update: {
          backed_up_at?: string | null
          id?: string | null
          paid_amount?: number | null
          payment_status?: Database["public"]["Enums"]["payment_status"] | null
          total_amount?: number | null
        }
        Relationships: []
      }
      _bak_bsh8p_bookings_20261122: {
        Row: {
          adults: number | null
          check_in: string | null
          check_in_time: string | null
          check_out: string | null
          check_out_time: string | null
          children: number | null
          created_at: string | null
          expires_at: string | null
          guest_id: string | null
          id: string | null
          idempotency_key: string | null
          internal_notes: string | null
          nightly_rate: number | null
          nights: number | null
          paid_amount: number | null
          payment_method: string | null
          payment_status: Database["public"]["Enums"]["payment_status"] | null
          property_id: string | null
          reference_code: string | null
          room_id: string | null
          room_type_id: string | null
          source: Database["public"]["Enums"]["booking_source"] | null
          special_requests: string | null
          status: Database["public"]["Enums"]["booking_status"] | null
          total_amount: number | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          adults?: number | null
          check_in?: string | null
          check_in_time?: string | null
          check_out?: string | null
          check_out_time?: string | null
          children?: number | null
          created_at?: string | null
          expires_at?: string | null
          guest_id?: string | null
          id?: string | null
          idempotency_key?: string | null
          internal_notes?: string | null
          nightly_rate?: number | null
          nights?: number | null
          paid_amount?: number | null
          payment_method?: string | null
          payment_status?: Database["public"]["Enums"]["payment_status"] | null
          property_id?: string | null
          reference_code?: string | null
          room_id?: string | null
          room_type_id?: string | null
          source?: Database["public"]["Enums"]["booking_source"] | null
          special_requests?: string | null
          status?: Database["public"]["Enums"]["booking_status"] | null
          total_amount?: number | null
          updated_at?: string | null
        }
        Update: {
          adults?: number | null
          check_in?: string | null
          check_in_time?: string | null
          check_out?: string | null
          check_out_time?: string | null
          children?: number | null
          created_at?: string | null
          expires_at?: string | null
          guest_id?: string | null
          id?: string | null
          idempotency_key?: string | null
          internal_notes?: string | null
          nightly_rate?: number | null
          nights?: number | null
          paid_amount?: number | null
          payment_method?: string | null
          payment_status?: Database["public"]["Enums"]["payment_status"] | null
          property_id?: string | null
          reference_code?: string | null
          room_id?: string | null
          room_type_id?: string | null
          source?: Database["public"]["Enums"]["booking_source"] | null
          special_requests?: string | null
          status?: Database["public"]["Enums"]["booking_status"] | null
          total_amount?: number | null
          updated_at?: string | null
        }
        Relationships: []
      }
      _bak_bsh8p_guest_20261122: {
        Row: {
          avatar_url: string | null
          country: string | null
          created_at: string | null
          display_name: string | null
          email: string | null
          first_seen_at: string | null
          full_name: string | null
          id: string | null
          last_seen_at: string | null
          merged_into: string | null
          notes: string | null
          phone: string | null
          phone_normalized: string | null
          real_name: string | null
          source: string | null
          tags: string[] | null
          total_bookings: number | null
          total_spent: number | null
          updated_at: string | null
          whatsapp_id: string | null
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          country?: string | null
          created_at?: string | null
          display_name?: string | null
          email?: string | null
          first_seen_at?: string | null
          full_name?: string | null
          id?: string | null
          last_seen_at?: string | null
          merged_into?: string | null
          notes?: string | null
          phone?: string | null
          phone_normalized?: string | null
          real_name?: string | null
          source?: string | null
          tags?: string[] | null
          total_bookings?: number | null
          total_spent?: number | null
          updated_at?: string | null
          whatsapp_id?: string | null
        }
        Update: {
          avatar_url?: string | null
          country?: string | null
          created_at?: string | null
          display_name?: string | null
          email?: string | null
          first_seen_at?: string | null
          full_name?: string | null
          id?: string | null
          last_seen_at?: string | null
          merged_into?: string | null
          notes?: string | null
          phone?: string | null
          phone_normalized?: string | null
          real_name?: string | null
          source?: string | null
          tags?: string[] | null
          total_bookings?: number | null
          total_spent?: number | null
          updated_at?: string | null
          whatsapp_id?: string | null
        }
        Relationships: []
      }
      _bak_bsh8p_rooms_20261122: {
        Row: {
          booking_id: string | null
          booking_status: string | null
          check_in: string | null
          check_out: string | null
          created_at: string | null
          extra_bed_count: number | null
          extra_bed_rate: number | null
          id: string | null
          nightly_rate: number | null
          room_id: string | null
          room_type_id: string | null
        }
        ComputedFields: never
        Insert: {
          booking_id?: string | null
          booking_status?: string | null
          check_in?: string | null
          check_out?: string | null
          created_at?: string | null
          extra_bed_count?: number | null
          extra_bed_rate?: number | null
          id?: string | null
          nightly_rate?: number | null
          room_id?: string | null
          room_type_id?: string | null
        }
        Update: {
          booking_id?: string | null
          booking_status?: string | null
          check_in?: string | null
          check_out?: string | null
          created_at?: string | null
          extra_bed_count?: number | null
          extra_bed_rate?: number | null
          id?: string | null
          nightly_rate?: number | null
          room_id?: string | null
          room_type_id?: string | null
        }
        Relationships: []
      }
      _bak_facility_kb_20261020: {
        Row: {
          checkin_point: string | null
          cooking_tools: string | null
          hairdryer: string | null
          id: string | null
          kitchen: string | null
          maps_url: string | null
          notes: string | null
          room_type_id: string | null
          towels: string | null
          updated_at: string | null
          updated_by: string | null
          wifi_password: string | null
          wifi_password_location: string | null
        }
        ComputedFields: never
        Insert: {
          checkin_point?: string | null
          cooking_tools?: string | null
          hairdryer?: string | null
          id?: string | null
          kitchen?: string | null
          maps_url?: string | null
          notes?: string | null
          room_type_id?: string | null
          towels?: string | null
          updated_at?: string | null
          updated_by?: string | null
          wifi_password?: string | null
          wifi_password_location?: string | null
        }
        Update: {
          checkin_point?: string | null
          cooking_tools?: string | null
          hairdryer?: string | null
          id?: string | null
          kitchen?: string | null
          maps_url?: string | null
          notes?: string | null
          room_type_id?: string | null
          towels?: string | null
          updated_at?: string | null
          updated_by?: string | null
          wifi_password?: string | null
          wifi_password_location?: string | null
        }
        Relationships: []
      }
      _bak_facility_kb_20261020b: {
        Row: {
          checkin_point: string | null
          cooking_tools: string | null
          hairdryer: string | null
          id: string | null
          kitchen: string | null
          maps_url: string | null
          notes: string | null
          room_type_id: string | null
          towels: string | null
          updated_at: string | null
          updated_by: string | null
          wifi_password: string | null
          wifi_password_location: string | null
        }
        ComputedFields: never
        Insert: {
          checkin_point?: string | null
          cooking_tools?: string | null
          hairdryer?: string | null
          id?: string | null
          kitchen?: string | null
          maps_url?: string | null
          notes?: string | null
          room_type_id?: string | null
          towels?: string | null
          updated_at?: string | null
          updated_by?: string | null
          wifi_password?: string | null
          wifi_password_location?: string | null
        }
        Update: {
          checkin_point?: string | null
          cooking_tools?: string | null
          hairdryer?: string | null
          id?: string | null
          kitchen?: string | null
          maps_url?: string | null
          notes?: string | null
          room_type_id?: string | null
          towels?: string | null
          updated_at?: string | null
          updated_by?: string | null
          wifi_password?: string | null
          wifi_password_location?: string | null
        }
        Relationships: []
      }
      _bak_frome_20261019_whatsapp_messages: {
        Row: {
          from_me: boolean | null
          id: string | null
        }
        ComputedFields: never
        Insert: {
          from_me?: boolean | null
          id?: string | null
        }
        Update: {
          from_me?: boolean | null
          id?: string | null
        }
        Relationships: []
      }
      _bak_frome_20261019_whatsapp_threads: {
        Row: {
          id: string | null
          last_message_at: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string | null
          last_message_at?: string | null
        }
        Update: {
          id?: string | null
          last_message_at?: string | null
        }
        Relationships: []
      }
      _bak_invoice_payment_20261108: {
        Row: {
          backed_up_at: string | null
          booking_id: string | null
          id: string | null
          payment_status_snapshot: string | null
          regenerated_at: string | null
        }
        ComputedFields: never
        Insert: {
          backed_up_at?: string | null
          booking_id?: string | null
          id?: string | null
          payment_status_snapshot?: string | null
          regenerated_at?: string | null
        }
        Update: {
          backed_up_at?: string | null
          booking_id?: string | null
          id?: string | null
          payment_status_snapshot?: string | null
          regenerated_at?: string | null
        }
        Relationships: []
      }
      _bak_lunas_20261016_sop_chunks: {
        Row: {
          content: string | null
          created_at: string | null
          document_id: string | null
          embedding: string | null
          id: string | null
          source_url: string | null
        }
        ComputedFields: never
        Insert: {
          content?: string | null
          created_at?: string | null
          document_id?: string | null
          embedding?: string | null
          id?: string | null
          source_url?: string | null
        }
        Update: {
          content?: string | null
          created_at?: string | null
          document_id?: string | null
          embedding?: string | null
          id?: string | null
          source_url?: string | null
        }
        Relationships: []
      }
      _bak_lunas_20261016_sop_documents: {
        Row: {
          agent_key: string | null
          content: string | null
          created_at: string | null
          doc_category: string | null
          file_path: string | null
          file_type: string | null
          folder: string | null
          folder_id: string | null
          id: string | null
          name: string | null
          property_id: string | null
          source_url: string | null
          storage_bucket: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          agent_key?: string | null
          content?: string | null
          created_at?: string | null
          doc_category?: string | null
          file_path?: string | null
          file_type?: string | null
          folder?: string | null
          folder_id?: string | null
          id?: string | null
          name?: string | null
          property_id?: string | null
          source_url?: string | null
          storage_bucket?: string | null
          updated_at?: string | null
        }
        Update: {
          agent_key?: string | null
          content?: string | null
          created_at?: string | null
          doc_category?: string | null
          file_path?: string | null
          file_type?: string | null
          folder?: string | null
          folder_id?: string | null
          id?: string | null
          name?: string | null
          property_id?: string | null
          source_url?: string | null
          storage_bucket?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      _bak_lunas_20261016_training: {
        Row: {
          created_at: string | null
          embedding: string | null
          embedding_updated_at: string | null
          id: string | null
          ideal_assistant_response: string | null
          intent: string | null
          is_active: boolean | null
          language: string | null
          promoted_from_log_id: string | null
          slot_updates: Json | null
          source_file: string | null
          stage: string | null
          state_before: string | null
          training_type: string | null
          updated_at: string | null
          user_message: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string | null
          ideal_assistant_response?: string | null
          intent?: string | null
          is_active?: boolean | null
          language?: string | null
          promoted_from_log_id?: string | null
          slot_updates?: Json | null
          source_file?: string | null
          stage?: string | null
          state_before?: string | null
          training_type?: string | null
          updated_at?: string | null
          user_message?: string | null
        }
        Update: {
          created_at?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string | null
          ideal_assistant_response?: string | null
          intent?: string | null
          is_active?: boolean | null
          language?: string | null
          promoted_from_log_id?: string | null
          slot_updates?: Json | null
          source_file?: string | null
          stage?: string | null
          state_before?: string | null
          training_type?: string | null
          updated_at?: string | null
          user_message?: string | null
        }
        Relationships: []
      }
      _bak_persona_20261019_properties: {
        Row: {
          ai_lab_config: Json | null
          backed_up_at: string | null
          id: string | null
        }
        ComputedFields: never
        Insert: {
          ai_lab_config?: Json | null
          backed_up_at?: string | null
          id?: string | null
        }
        Update: {
          ai_lab_config?: Json | null
          backed_up_at?: string | null
          id?: string | null
        }
        Relationships: []
      }
      _bak_qaharga_20261020: {
        Row: {
          agent_key: string | null
          content: string | null
          created_at: string | null
          doc_category: string | null
          file_path: string | null
          file_type: string | null
          folder: string | null
          folder_id: string | null
          id: string | null
          name: string | null
          property_id: string | null
          source_url: string | null
          storage_bucket: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          agent_key?: string | null
          content?: string | null
          created_at?: string | null
          doc_category?: string | null
          file_path?: string | null
          file_type?: string | null
          folder?: string | null
          folder_id?: string | null
          id?: string | null
          name?: string | null
          property_id?: string | null
          source_url?: string | null
          storage_bucket?: string | null
          updated_at?: string | null
        }
        Update: {
          agent_key?: string | null
          content?: string | null
          created_at?: string | null
          doc_category?: string | null
          file_path?: string | null
          file_type?: string | null
          folder?: string | null
          folder_id?: string | null
          id?: string | null
          name?: string | null
          property_id?: string | null
          source_url?: string | null
          storage_bucket?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      _bak_qaharga_20261020_chunks: {
        Row: {
          content: string | null
          created_at: string | null
          document_id: string | null
          embedding: string | null
          id: string | null
          source_url: string | null
        }
        ComputedFields: never
        Insert: {
          content?: string | null
          created_at?: string | null
          document_id?: string | null
          embedding?: string | null
          id?: string | null
          source_url?: string | null
        }
        Update: {
          content?: string | null
          created_at?: string | null
          document_id?: string | null
          embedding?: string | null
          id?: string | null
          source_url?: string | null
        }
        Relationships: []
      }
      _bak_reviews_20261014_properties: {
        Row: {
          backed_up_at: string | null
          custom_google_rating: number | null
          custom_google_reviews_checked_at: string | null
          custom_google_reviews_json: Json | null
          custom_google_reviews_total: number | null
          id: string | null
          review_source_badges: Json | null
        }
        ComputedFields: never
        Insert: {
          backed_up_at?: string | null
          custom_google_rating?: number | null
          custom_google_reviews_checked_at?: string | null
          custom_google_reviews_json?: Json | null
          custom_google_reviews_total?: number | null
          id?: string | null
          review_source_badges?: Json | null
        }
        Update: {
          backed_up_at?: string | null
          custom_google_rating?: number | null
          custom_google_reviews_checked_at?: string | null
          custom_google_reviews_json?: Json | null
          custom_google_reviews_total?: number | null
          id?: string | null
          review_source_badges?: Json | null
        }
        Relationships: []
      }
      _bak_seo_20261019_properties: {
        Row: {
          homepage_config: Json | null
          id: string | null
        }
        ComputedFields: never
        Insert: {
          homepage_config?: Json | null
          id?: string | null
        }
        Update: {
          homepage_config?: Json | null
          id?: string | null
        }
        Relationships: []
      }
      _bak_seo_20261019_room_types: {
        Row: {
          amenities: string[] | null
          base_rate: number | null
          bathrooms: number | null
          bed_size: string | null
          bed_type: string | null
          bedrooms: number | null
          capacity: number | null
          created_at: string | null
          description: string | null
          extrabed_capacity: number | null
          extrabed_rate: number | null
          floor_info: string | null
          hero_image_url: string | null
          id: string | null
          images: string[] | null
          is_active: boolean | null
          is_published: boolean | null
          max_occupancy: number | null
          meta_description: string | null
          name: string | null
          property_id: string | null
          seo_h1: string | null
          seo_title: string | null
          short_description: string | null
          size_sqm: number | null
          slug: string | null
          total_units: number | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          amenities?: string[] | null
          base_rate?: number | null
          bathrooms?: number | null
          bed_size?: string | null
          bed_type?: string | null
          bedrooms?: number | null
          capacity?: number | null
          created_at?: string | null
          description?: string | null
          extrabed_capacity?: number | null
          extrabed_rate?: number | null
          floor_info?: string | null
          hero_image_url?: string | null
          id?: string | null
          images?: string[] | null
          is_active?: boolean | null
          is_published?: boolean | null
          max_occupancy?: number | null
          meta_description?: string | null
          name?: string | null
          property_id?: string | null
          seo_h1?: string | null
          seo_title?: string | null
          short_description?: string | null
          size_sqm?: number | null
          slug?: string | null
          total_units?: number | null
          updated_at?: string | null
        }
        Update: {
          amenities?: string[] | null
          base_rate?: number | null
          bathrooms?: number | null
          bed_size?: string | null
          bed_type?: string | null
          bedrooms?: number | null
          capacity?: number | null
          created_at?: string | null
          description?: string | null
          extrabed_capacity?: number | null
          extrabed_rate?: number | null
          floor_info?: string | null
          hero_image_url?: string | null
          id?: string | null
          images?: string[] | null
          is_active?: boolean | null
          is_published?: boolean | null
          max_occupancy?: number | null
          meta_description?: string | null
          name?: string | null
          property_id?: string | null
          seo_h1?: string | null
          seo_title?: string | null
          short_description?: string | null
          size_sqm?: number | null
          slug?: string | null
          total_units?: number | null
          updated_at?: string | null
        }
        Relationships: []
      }
      _bak_seo_20261019_seo_landing_pages: {
        Row: {
          body_content: string | null
          brief_id: string | null
          created_at: string | null
          custom_head: string | null
          custom_json_ld: string | null
          custom_robots: string | null
          hero_cta_text: string | null
          hero_cta_url: string | null
          hero_headline: string | null
          hero_subheadline: string | null
          homepage_config: Json | null
          id: string | null
          json_ld_enabled: boolean | null
          meta_description: string | null
          meta_title: string | null
          noindex: boolean | null
          og_image_url: string | null
          property_id: string | null
          published: boolean | null
          related_explore_slugs: string[] | null
          sections: Json | null
          slug: string | null
          target_keyword: string | null
          title: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          body_content?: string | null
          brief_id?: string | null
          created_at?: string | null
          custom_head?: string | null
          custom_json_ld?: string | null
          custom_robots?: string | null
          hero_cta_text?: string | null
          hero_cta_url?: string | null
          hero_headline?: string | null
          hero_subheadline?: string | null
          homepage_config?: Json | null
          id?: string | null
          json_ld_enabled?: boolean | null
          meta_description?: string | null
          meta_title?: string | null
          noindex?: boolean | null
          og_image_url?: string | null
          property_id?: string | null
          published?: boolean | null
          related_explore_slugs?: string[] | null
          sections?: Json | null
          slug?: string | null
          target_keyword?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Update: {
          body_content?: string | null
          brief_id?: string | null
          created_at?: string | null
          custom_head?: string | null
          custom_json_ld?: string | null
          custom_robots?: string | null
          hero_cta_text?: string | null
          hero_cta_url?: string | null
          hero_headline?: string | null
          hero_subheadline?: string | null
          homepage_config?: Json | null
          id?: string | null
          json_ld_enabled?: boolean | null
          meta_description?: string | null
          meta_title?: string | null
          noindex?: boolean | null
          og_image_url?: string | null
          property_id?: string | null
          published?: boolean | null
          related_explore_slugs?: string[] | null
          sections?: Json | null
          slug?: string | null
          target_keyword?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      _bak_sopdapur_20261020_sop_chunks: {
        Row: {
          content: string | null
          created_at: string | null
          document_id: string | null
          embedding: string | null
          id: string | null
          source_url: string | null
        }
        ComputedFields: never
        Insert: {
          content?: string | null
          created_at?: string | null
          document_id?: string | null
          embedding?: string | null
          id?: string | null
          source_url?: string | null
        }
        Update: {
          content?: string | null
          created_at?: string | null
          document_id?: string | null
          embedding?: string | null
          id?: string | null
          source_url?: string | null
        }
        Relationships: []
      }
      _bak_sopdapur_20261020_sop_documents: {
        Row: {
          agent_key: string | null
          content: string | null
          created_at: string | null
          doc_category: string | null
          file_path: string | null
          file_type: string | null
          folder: string | null
          folder_id: string | null
          id: string | null
          name: string | null
          property_id: string | null
          source_url: string | null
          storage_bucket: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          agent_key?: string | null
          content?: string | null
          created_at?: string | null
          doc_category?: string | null
          file_path?: string | null
          file_type?: string | null
          folder?: string | null
          folder_id?: string | null
          id?: string | null
          name?: string | null
          property_id?: string | null
          source_url?: string | null
          storage_bucket?: string | null
          updated_at?: string | null
        }
        Update: {
          agent_key?: string | null
          content?: string | null
          created_at?: string | null
          doc_category?: string | null
          file_path?: string | null
          file_type?: string | null
          folder?: string | null
          folder_id?: string | null
          id?: string | null
          name?: string | null
          property_id?: string | null
          source_url?: string | null
          storage_bucket?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      _bak_sopdapur_20261020_training: {
        Row: {
          created_at: string | null
          embedding: string | null
          embedding_updated_at: string | null
          id: string | null
          ideal_assistant_response: string | null
          intent: string | null
          is_active: boolean | null
          language: string | null
          promoted_from_log_id: string | null
          slot_updates: Json | null
          source_file: string | null
          stage: string | null
          state_before: string | null
          training_type: string | null
          updated_at: string | null
          user_message: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string | null
          ideal_assistant_response?: string | null
          intent?: string | null
          is_active?: boolean | null
          language?: string | null
          promoted_from_log_id?: string | null
          slot_updates?: Json | null
          source_file?: string | null
          stage?: string | null
          state_before?: string | null
          training_type?: string | null
          updated_at?: string | null
          user_message?: string | null
        }
        Update: {
          created_at?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string | null
          ideal_assistant_response?: string | null
          intent?: string | null
          is_active?: boolean | null
          language?: string | null
          promoted_from_log_id?: string | null
          slot_updates?: Json | null
          source_file?: string | null
          stage?: string | null
          state_before?: string | null
          training_type?: string | null
          updated_at?: string | null
          user_message?: string | null
        }
        Relationships: []
      }
      _bak_training_20261011_ai_conversation_logs: {
        Row: {
          ai_response: string | null
          correction: string | null
          created_at: string | null
          effective_answer: string | null
          embedding: string | null
          embedding_updated_at: string | null
          id: string | null
          metadata: Json | null
          rating: string | null
          source: string | null
          thread_id: string | null
          title: string | null
          transcript: Json | null
          used: boolean | null
          user_message: string | null
        }
        ComputedFields: never
        Insert: {
          ai_response?: string | null
          correction?: string | null
          created_at?: string | null
          effective_answer?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string | null
          metadata?: Json | null
          rating?: string | null
          source?: string | null
          thread_id?: string | null
          title?: string | null
          transcript?: Json | null
          used?: boolean | null
          user_message?: string | null
        }
        Update: {
          ai_response?: string | null
          correction?: string | null
          created_at?: string | null
          effective_answer?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string | null
          metadata?: Json | null
          rating?: string | null
          source?: string | null
          thread_id?: string | null
          title?: string | null
          transcript?: Json | null
          used?: boolean | null
          user_message?: string | null
        }
        Relationships: []
      }
      _bak_training_20261011_chatbot_training_examples: {
        Row: {
          created_at: string | null
          embedding: string | null
          embedding_updated_at: string | null
          id: string | null
          ideal_assistant_response: string | null
          intent: string | null
          is_active: boolean | null
          language: string | null
          promoted_from_log_id: string | null
          slot_updates: Json | null
          source_file: string | null
          stage: string | null
          state_before: string | null
          training_type: string | null
          updated_at: string | null
          user_message: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string | null
          ideal_assistant_response?: string | null
          intent?: string | null
          is_active?: boolean | null
          language?: string | null
          promoted_from_log_id?: string | null
          slot_updates?: Json | null
          source_file?: string | null
          stage?: string | null
          state_before?: string | null
          training_type?: string | null
          updated_at?: string | null
          user_message?: string | null
        }
        Update: {
          created_at?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string | null
          ideal_assistant_response?: string | null
          intent?: string | null
          is_active?: boolean | null
          language?: string | null
          promoted_from_log_id?: string | null
          slot_updates?: Json | null
          source_file?: string | null
          stage?: string | null
          state_before?: string | null
          training_type?: string | null
          updated_at?: string | null
          user_message?: string | null
        }
        Relationships: []
      }
      _bak_training_20261011_wa_correction_dataset: {
        Row: {
          bot_wrong_reply: string | null
          canonical_phone: string | null
          context_after: Json | null
          context_before: Json | null
          correct_agent: string | null
          correct_intent: string | null
          created_at: string | null
          created_by: string | null
          embedding: string | null
          embedding_updated_at: string | null
          error_type: string | null
          id: string | null
          ideal_reply: string | null
          notes: string | null
          session_id: string | null
          severity: string | null
          source: string | null
          status: string | null
          thread_id: string | null
          turn_index: number | null
          updated_at: string | null
          user_message: string | null
          user_message_id: string | null
          wrong_reply_message_id: string | null
        }
        ComputedFields: never
        Insert: {
          bot_wrong_reply?: string | null
          canonical_phone?: string | null
          context_after?: Json | null
          context_before?: Json | null
          correct_agent?: string | null
          correct_intent?: string | null
          created_at?: string | null
          created_by?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          error_type?: string | null
          id?: string | null
          ideal_reply?: string | null
          notes?: string | null
          session_id?: string | null
          severity?: string | null
          source?: string | null
          status?: string | null
          thread_id?: string | null
          turn_index?: number | null
          updated_at?: string | null
          user_message?: string | null
          user_message_id?: string | null
          wrong_reply_message_id?: string | null
        }
        Update: {
          bot_wrong_reply?: string | null
          canonical_phone?: string | null
          context_after?: Json | null
          context_before?: Json | null
          correct_agent?: string | null
          correct_intent?: string | null
          created_at?: string | null
          created_by?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          error_type?: string | null
          id?: string | null
          ideal_reply?: string | null
          notes?: string | null
          session_id?: string | null
          severity?: string | null
          source?: string | null
          status?: string | null
          thread_id?: string | null
          turn_index?: number | null
          updated_at?: string | null
          user_message?: string | null
          user_message_id?: string | null
          wrong_reply_message_id?: string | null
        }
        Relationships: []
      }
      _bak_training_20261011_wa_correction_sessions: {
        Row: {
          canonical_phone: string | null
          conversation_summary: string | null
          corrected_transcript: Json | null
          created_at: string | null
          created_by: string | null
          embedding: string | null
          embedding_updated_at: string | null
          full_transcript: Json | null
          guest_memory_snapshot: Json | null
          id: string | null
          source: string | null
          status: string | null
          thread_id: string | null
          title: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          canonical_phone?: string | null
          conversation_summary?: string | null
          corrected_transcript?: Json | null
          created_at?: string | null
          created_by?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          full_transcript?: Json | null
          guest_memory_snapshot?: Json | null
          id?: string | null
          source?: string | null
          status?: string | null
          thread_id?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Update: {
          canonical_phone?: string | null
          conversation_summary?: string | null
          corrected_transcript?: Json | null
          created_at?: string | null
          created_by?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          full_transcript?: Json | null
          guest_memory_snapshot?: Json | null
          id?: string | null
          source?: string | null
          status?: string | null
          thread_id?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      _bak_training_20261011b_ai_conversation_logs: {
        Row: {
          ai_response: string | null
          correction: string | null
          created_at: string | null
          effective_answer: string | null
          embedding: string | null
          embedding_updated_at: string | null
          id: string | null
          metadata: Json | null
          rating: string | null
          source: string | null
          thread_id: string | null
          title: string | null
          transcript: Json | null
          used: boolean | null
          user_message: string | null
        }
        ComputedFields: never
        Insert: {
          ai_response?: string | null
          correction?: string | null
          created_at?: string | null
          effective_answer?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string | null
          metadata?: Json | null
          rating?: string | null
          source?: string | null
          thread_id?: string | null
          title?: string | null
          transcript?: Json | null
          used?: boolean | null
          user_message?: string | null
        }
        Update: {
          ai_response?: string | null
          correction?: string | null
          created_at?: string | null
          effective_answer?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string | null
          metadata?: Json | null
          rating?: string | null
          source?: string | null
          thread_id?: string | null
          title?: string | null
          transcript?: Json | null
          used?: boolean | null
          user_message?: string | null
        }
        Relationships: []
      }
      _bak_training_20261011b_seo_landmarks: {
        Row: {
          category: string | null
          created_at: string | null
          id: string | null
          lat: number | null
          lng: number | null
          name: string | null
          notes: string | null
          road_distance_km: number | null
          sort_order: number | null
          travel_minutes: number | null
          updated_at: string | null
          verified: boolean | null
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          created_at?: string | null
          id?: string | null
          lat?: number | null
          lng?: number | null
          name?: string | null
          notes?: string | null
          road_distance_km?: number | null
          sort_order?: number | null
          travel_minutes?: number | null
          updated_at?: string | null
          verified?: boolean | null
        }
        Update: {
          category?: string | null
          created_at?: string | null
          id?: string | null
          lat?: number | null
          lng?: number | null
          name?: string | null
          notes?: string | null
          road_distance_km?: number | null
          sort_order?: number | null
          travel_minutes?: number | null
          updated_at?: string | null
          verified?: boolean | null
        }
        Relationships: []
      }
      _bak_training_20261011b_sop_documents: {
        Row: {
          agent_key: string | null
          content: string | null
          created_at: string | null
          doc_category: string | null
          file_path: string | null
          file_type: string | null
          folder: string | null
          folder_id: string | null
          id: string | null
          name: string | null
          property_id: string | null
          source_url: string | null
          storage_bucket: string | null
        }
        ComputedFields: never
        Insert: {
          agent_key?: string | null
          content?: string | null
          created_at?: string | null
          doc_category?: string | null
          file_path?: string | null
          file_type?: string | null
          folder?: string | null
          folder_id?: string | null
          id?: string | null
          name?: string | null
          property_id?: string | null
          source_url?: string | null
          storage_bucket?: string | null
        }
        Update: {
          agent_key?: string | null
          content?: string | null
          created_at?: string | null
          doc_category?: string | null
          file_path?: string | null
          file_type?: string | null
          folder?: string | null
          folder_id?: string | null
          id?: string | null
          name?: string | null
          property_id?: string | null
          source_url?: string | null
          storage_bucket?: string | null
        }
        Relationships: []
      }
      _bak_wa_state_susilo_20261122: {
        Row: {
          context: Json | null
          last_entity: Json | null
          last_topic: string | null
          phone: string | null
          slots: Json | null
          state: string | null
          topic_updated_at: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          context?: Json | null
          last_entity?: Json | null
          last_topic?: string | null
          phone?: string | null
          slots?: Json | null
          state?: string | null
          topic_updated_at?: string | null
          updated_at?: string | null
        }
        Update: {
          context?: Json | null
          last_entity?: Json | null
          last_topic?: string | null
          phone?: string | null
          slots?: Json | null
          state?: string | null
          topic_updated_at?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      ai_conversation_logs: {
        Row: {
          ai_response: string
          correction: string | null
          created_at: string
          effective_answer: string | null
          embedding: string | null
          embedding_updated_at: string | null
          id: string
          metadata: Json | null
          rating: string | null
          source: string | null
          thread_id: string | null
          title: string | null
          transcript: Json | null
          used: boolean
          user_message: string | null
        }
        ComputedFields: never
        Insert: {
          ai_response: string
          correction?: string | null
          created_at?: string
          effective_answer?: never
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string
          metadata?: Json | null
          rating?: string | null
          source?: string | null
          thread_id?: string | null
          title?: string | null
          transcript?: Json | null
          used?: boolean
          user_message?: string | null
        }
        Update: {
          ai_response?: string
          correction?: string | null
          created_at?: string
          effective_answer?: never
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string
          metadata?: Json | null
          rating?: string | null
          source?: string | null
          thread_id?: string | null
          title?: string | null
          transcript?: Json | null
          used?: boolean
          user_message?: string | null
        }
        Relationships: []
      }
      ai_intent_rules: {
        Row: {
          category: string
          created_at: string | null
          id: string
          patterns: string[]
          weight: number
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string | null
          id?: string
          patterns: string[]
          weight?: number
        }
        Update: {
          category?: string
          created_at?: string | null
          id?: string
          patterns?: string[]
          weight?: number
        }
        Relationships: []
      }
      ai_retry_audit: {
        Row: {
          agent_key: string
          attempt: number
          created_at: string
          id: string
          latency_ms: number | null
          model: string | null
          phone: string
          queue_entry_id: string | null
          reason: string
          resolved: boolean
          thread_id: string | null
        }
        ComputedFields: never
        Insert: {
          agent_key: string
          attempt: number
          created_at?: string
          id?: string
          latency_ms?: number | null
          model?: string | null
          phone: string
          queue_entry_id?: string | null
          reason: string
          resolved?: boolean
          thread_id?: string | null
        }
        Update: {
          agent_key?: string
          attempt?: number
          created_at?: string
          id?: string
          latency_ms?: number | null
          model?: string | null
          phone?: string
          queue_entry_id?: string | null
          reason?: string
          resolved?: boolean
          thread_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_retry_audit_queue_entry_id_fkey"
            columns: ["queue_entry_id"]
            isOneToOne: false
            referencedRelation: "wa_conversation_queue"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_retry_audit_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_suggestions: {
        Row: {
          action_payload: Json | null
          body: string
          created_at: string
          id: string
          kind: string
          status: Database["public"]["Enums"]["suggestion_status"]
          title: string
        }
        ComputedFields: never
        Insert: {
          action_payload?: Json | null
          body: string
          created_at?: string
          id?: string
          kind: string
          status?: Database["public"]["Enums"]["suggestion_status"]
          title: string
        }
        Update: {
          action_payload?: Json | null
          body?: string
          created_at?: string
          id?: string
          kind?: string
          status?: Database["public"]["Enums"]["suggestion_status"]
          title?: string
        }
        Relationships: []
      }
      booking_drafts: {
        Row: {
          booking_code: string | null
          check_in: string | null
          check_out: string | null
          created_at: string
          guest_name: string | null
          id: string
          idempotency_key: string
          last_error: string | null
          payload: NonNullable<Json>
          phone: string
          quoted_total: number | null
          room_type: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          booking_code?: string | null
          check_in?: string | null
          check_out?: string | null
          created_at?: string
          guest_name?: string | null
          id?: string
          idempotency_key: string
          last_error?: string | null
          payload?: NonNullable<Json>
          phone: string
          quoted_total?: number | null
          room_type?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          booking_code?: string | null
          check_in?: string | null
          check_out?: string | null
          created_at?: string
          guest_name?: string | null
          id?: string
          idempotency_key?: string
          last_error?: string | null
          payload?: NonNullable<Json>
          phone?: string
          quoted_total?: number | null
          room_type?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      booking_events: {
        Row: {
          actor_id: string | null
          booking_id: string
          created_at: string
          id: string
          payload: Json | null
          type: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          booking_id: string
          created_at?: string
          id?: string
          payload?: Json | null
          type: string
        }
        Update: {
          actor_id?: string | null
          booking_id?: string
          created_at?: string
          id?: string
          payload?: Json | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_events_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_form_send_logs: {
        Row: {
          attempts: number
          booking_id: string | null
          check_in: string | null
          check_out: string | null
          created_at: string
          failure_reason: string | null
          id: string
          metadata: NonNullable<Json>
          phone: string
          property_id: string | null
          room_type_name: string | null
          sent_at: string | null
          status: string
          thread_id: string | null
          token: string
          updated_at: string
          url: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          booking_id?: string | null
          check_in?: string | null
          check_out?: string | null
          created_at?: string
          failure_reason?: string | null
          id?: string
          metadata?: NonNullable<Json>
          phone: string
          property_id?: string | null
          room_type_name?: string | null
          sent_at?: string | null
          status?: string
          thread_id?: string | null
          token: string
          updated_at?: string
          url: string
        }
        Update: {
          attempts?: number
          booking_id?: string | null
          check_in?: string | null
          check_out?: string | null
          created_at?: string
          failure_reason?: string | null
          id?: string
          metadata?: NonNullable<Json>
          phone?: string
          property_id?: string | null
          room_type_name?: string | null
          sent_at?: string | null
          status?: string
          thread_id?: string | null
          token?: string
          updated_at?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_form_send_logs_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_form_send_logs_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_form_tokens: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          phone: string
          prefill_data: NonNullable<Json>
          property_id: string | null
          reminder_sent_at: string | null
          status: string
          submitted_at: string | null
          submitted_data: Json | null
          thread_id: string | null
          token: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at?: string
          id?: string
          phone: string
          prefill_data?: NonNullable<Json>
          property_id?: string | null
          reminder_sent_at?: string | null
          status?: string
          submitted_at?: string | null
          submitted_data?: Json | null
          thread_id?: string | null
          token: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          phone?: string
          prefill_data?: NonNullable<Json>
          property_id?: string | null
          reminder_sent_at?: string | null
          status?: string
          submitted_at?: string | null
          submitted_data?: Json | null
          thread_id?: string | null
          token?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_form_tokens_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_rooms: {
        Row: {
          booking_id: string
          booking_status: string | null
          check_in: string | null
          check_out: string | null
          created_at: string
          extra_bed_count: number
          extra_bed_rate: number
          id: string
          nightly_rate: number
          room_id: string | null
          room_type_id: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          booking_status?: string | null
          check_in?: string | null
          check_out?: string | null
          created_at?: string
          extra_bed_count?: number
          extra_bed_rate?: number
          id?: string
          nightly_rate?: number
          room_id?: string | null
          room_type_id: string
        }
        Update: {
          booking_id?: string
          booking_status?: string | null
          check_in?: string | null
          check_out?: string | null
          created_at?: string
          extra_bed_count?: number
          extra_bed_rate?: number
          id?: string
          nightly_rate?: number
          room_id?: string | null
          room_type_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_rooms_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_rooms_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_rooms_room_type_id_fkey"
            columns: ["room_type_id"]
            isOneToOne: false
            referencedRelation: "room_types"
            referencedColumns: ["id"]
          },
        ]
      }
      bookings: {
        Row: {
          adults: number
          check_in: string
          check_in_time: string | null
          check_out: string
          check_out_time: string | null
          children: number
          created_at: string
          expires_at: string | null
          guest_id: string
          id: string
          idempotency_key: string | null
          internal_notes: string | null
          nightly_rate: number | null
          nights: number | null
          paid_amount: number
          payment_method: string | null
          payment_status: Database["public"]["Enums"]["payment_status"]
          property_id: string
          reference_code: string
          room_id: string | null
          room_type_id: string | null
          source: Database["public"]["Enums"]["booking_source"]
          special_requests: string | null
          status: Database["public"]["Enums"]["booking_status"]
          total_amount: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          adults?: number
          check_in: string
          check_in_time?: string | null
          check_out: string
          check_out_time?: string | null
          children?: number
          created_at?: string
          expires_at?: string | null
          guest_id: string
          id?: string
          idempotency_key?: string | null
          internal_notes?: string | null
          nightly_rate?: number | null
          nights?: number | null
          paid_amount?: number
          payment_method?: string | null
          payment_status?: Database["public"]["Enums"]["payment_status"]
          property_id: string
          reference_code?: string
          room_id?: string | null
          room_type_id?: string | null
          source?: Database["public"]["Enums"]["booking_source"]
          special_requests?: string | null
          status?: Database["public"]["Enums"]["booking_status"]
          total_amount: number
          updated_at?: string
        }
        Update: {
          adults?: number
          check_in?: string
          check_in_time?: string | null
          check_out?: string
          check_out_time?: string | null
          children?: number
          created_at?: string
          expires_at?: string | null
          guest_id?: string
          id?: string
          idempotency_key?: string | null
          internal_notes?: string | null
          nightly_rate?: number | null
          nights?: number | null
          paid_amount?: number
          payment_method?: string | null
          payment_status?: Database["public"]["Enums"]["payment_status"]
          property_id?: string
          reference_code?: string
          room_id?: string | null
          room_type_id?: string | null
          source?: Database["public"]["Enums"]["booking_source"]
          special_requests?: string | null
          status?: Database["public"]["Enums"]["booking_status"]
          total_amount?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bookings_guest_id_fkey"
            columns: ["guest_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_room_type_id_fkey"
            columns: ["room_type_id"]
            isOneToOne: false
            referencedRelation: "room_types"
            referencedColumns: ["id"]
          },
        ]
      }
      channel_status: {
        Row: {
          channel: string
          fallback_enabled: boolean
          id: string
          last_error_at: string | null
          last_error_message: string | null
          last_ok_at: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          channel: string
          fallback_enabled?: boolean
          id?: string
          last_error_at?: string | null
          last_error_message?: string | null
          last_ok_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          channel?: string
          fallback_enabled?: boolean
          id?: string
          last_error_at?: string | null
          last_error_message?: string | null
          last_ok_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      chatbot_training_examples: {
        Row: {
          created_at: string | null
          embedding: string | null
          embedding_updated_at: string | null
          id: string
          ideal_assistant_response: string
          intent: string | null
          is_active: boolean | null
          language: string | null
          promoted_from_log_id: string | null
          slot_updates: Json | null
          source_file: string | null
          stage: string | null
          state_before: string | null
          training_type: string | null
          updated_at: string | null
          user_message: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id: string
          ideal_assistant_response: string
          intent?: string | null
          is_active?: boolean | null
          language?: string | null
          promoted_from_log_id?: string | null
          slot_updates?: Json | null
          source_file?: string | null
          stage?: string | null
          state_before?: string | null
          training_type?: string | null
          updated_at?: string | null
          user_message: string
        }
        Update: {
          created_at?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          id?: string
          ideal_assistant_response?: string
          intent?: string | null
          is_active?: boolean | null
          language?: string | null
          promoted_from_log_id?: string | null
          slot_updates?: Json | null
          source_file?: string | null
          stage?: string | null
          state_before?: string | null
          training_type?: string | null
          updated_at?: string | null
          user_message?: string
        }
        Relationships: []
      }
      chatbot_training_suggestions: {
        Row: {
          created_at: string
          dedupe_key: string
          flags: string[]
          guest_question: string
          id: string
          reviewed_at: string | null
          reviewed_by: string | null
          source_message_id: string
          staff_answer: string
          status: string
          thread_id: string | null
          training_example_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dedupe_key: string
          flags?: string[]
          guest_question: string
          id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_message_id: string
          staff_answer: string
          status?: string
          thread_id?: string | null
          training_example_id?: string | null
        }
        Update: {
          created_at?: string
          dedupe_key?: string
          flags?: string[]
          guest_question?: string
          id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_message_id?: string
          staff_answer?: string
          status?: string
          thread_id?: string | null
          training_example_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "chatbot_training_suggestions_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      competitor_prices: {
        Row: {
          city: string
          created_at: string
          currency: string
          fetched_at: string
          hotel_name: string
          id: string
          notes: string | null
          price_max: number | null
          price_min: number | null
          room_type: string | null
          source_provider: string | null
          source_url: string | null
          star_rating: number | null
        }
        ComputedFields: never
        Insert: {
          city?: string
          created_at?: string
          currency?: string
          fetched_at?: string
          hotel_name: string
          id?: string
          notes?: string | null
          price_max?: number | null
          price_min?: number | null
          room_type?: string | null
          source_provider?: string | null
          source_url?: string | null
          star_rating?: number | null
        }
        Update: {
          city?: string
          created_at?: string
          currency?: string
          fetched_at?: string
          hotel_name?: string
          id?: string
          notes?: string | null
          price_max?: number | null
          price_min?: number | null
          room_type?: string | null
          source_provider?: string | null
          source_url?: string | null
          star_rating?: number | null
        }
        Relationships: []
      }
      custom_google_reviews_audit: {
        Row: {
          actor: string | null
          created_at: string
          id: string
          mode: string
          next_rating: number | null
          next_reviews: Json | null
          next_total: number | null
          prev_rating: number | null
          prev_reviews: Json | null
          prev_total: number | null
          property_id: string
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          created_at?: string
          id?: string
          mode: string
          next_rating?: number | null
          next_reviews?: Json | null
          next_total?: number | null
          prev_rating?: number | null
          prev_reviews?: Json | null
          prev_total?: number | null
          property_id: string
        }
        Update: {
          actor?: string | null
          created_at?: string
          id?: string
          mode?: string
          next_rating?: number | null
          next_reviews?: Json | null
          next_total?: number | null
          prev_rating?: number | null
          prev_reviews?: Json | null
          prev_total?: number | null
          property_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "custom_google_reviews_audit_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      device_tokens: {
        Row: {
          created_at: string
          id: string
          platform: string
          token: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          platform: string
          token: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          platform?: string
          token?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      expenses: {
        Row: {
          amount: number
          category: string
          created_at: string
          created_by: string | null
          description: string | null
          expense_date: string
          id: string
          notes: string | null
          payment_method: string | null
          receipt_url: string | null
          updated_at: string
          vendor: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number
          category?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          expense_date?: string
          id?: string
          notes?: string | null
          payment_method?: string | null
          receipt_url?: string | null
          updated_at?: string
          vendor?: string | null
        }
        Update: {
          amount?: number
          category?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          expense_date?: string
          id?: string
          notes?: string | null
          payment_method?: string | null
          receipt_url?: string | null
          updated_at?: string
          vendor?: string | null
        }
        Relationships: []
      }
      explore_items: {
        Row: {
          badge: string | null
          category: string
          created_at: string
          date_text: string | null
          description: string | null
          id: string
          image_url: string | null
          is_published: boolean
          location_text: string | null
          meta_description: string | null
          rating: number | null
          sort_order: number
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          badge?: string | null
          category: string
          created_at?: string
          date_text?: string | null
          description?: string | null
          id?: string
          image_url?: string | null
          is_published?: boolean
          location_text?: string | null
          meta_description?: string | null
          rating?: number | null
          sort_order?: number
          title: string
          updated_at?: string
        }
        Update: {
          badge?: string | null
          category?: string
          created_at?: string
          date_text?: string | null
          description?: string | null
          id?: string
          image_url?: string | null
          is_published?: boolean
          location_text?: string | null
          meta_description?: string | null
          rating?: number | null
          sort_order?: number
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      guest_complaints: {
        Row: {
          assigned_to: string | null
          booking_id: string | null
          category: string
          confidence: number | null
          created_at: string
          guest_name: string | null
          id: string
          message: string
          notes: string | null
          phone: string
          resolved_at: string | null
          status: string
          thread_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          booking_id?: string | null
          category: string
          confidence?: number | null
          created_at?: string
          guest_name?: string | null
          id?: string
          message: string
          notes?: string | null
          phone: string
          resolved_at?: string | null
          status?: string
          thread_id?: string | null
          updated_at?: string
        }
        Update: {
          assigned_to?: string | null
          booking_id?: string | null
          category?: string
          confidence?: number | null
          created_at?: string
          guest_name?: string | null
          id?: string
          message?: string
          notes?: string | null
          phone?: string
          resolved_at?: string | null
          status?: string
          thread_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      guest_structured_memory: {
        Row: {
          adults: number | null
          booking_status: string | null
          budget_note: string | null
          canonical_phone: string
          check_in: string | null
          check_out: string | null
          children: number | null
          complaint_active: boolean
          complaint_summary: string | null
          first_seen_at: string
          guest_count: number | null
          guest_name: string | null
          handoff_reason: string | null
          last_bot_message: string | null
          last_intent: string | null
          last_seen_at: string
          last_topic: string | null
          last_user_message: string | null
          needs_human: boolean
          next_action: string | null
          payment_status: string | null
          preference_notes: string | null
          raw_summary: NonNullable<Json>
          room_type: string | null
          source_channel: string | null
          special_requests: string | null
          thread_id: string | null
          unresolved_question: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          adults?: number | null
          booking_status?: string | null
          budget_note?: string | null
          canonical_phone: string
          check_in?: string | null
          check_out?: string | null
          children?: number | null
          complaint_active?: boolean
          complaint_summary?: string | null
          first_seen_at?: string
          guest_count?: number | null
          guest_name?: string | null
          handoff_reason?: string | null
          last_bot_message?: string | null
          last_intent?: string | null
          last_seen_at?: string
          last_topic?: string | null
          last_user_message?: string | null
          needs_human?: boolean
          next_action?: string | null
          payment_status?: string | null
          preference_notes?: string | null
          raw_summary?: NonNullable<Json>
          room_type?: string | null
          source_channel?: string | null
          special_requests?: string | null
          thread_id?: string | null
          unresolved_question?: string | null
          updated_at?: string
        }
        Update: {
          adults?: number | null
          booking_status?: string | null
          budget_note?: string | null
          canonical_phone?: string
          check_in?: string | null
          check_out?: string | null
          children?: number | null
          complaint_active?: boolean
          complaint_summary?: string | null
          first_seen_at?: string
          guest_count?: number | null
          guest_name?: string | null
          handoff_reason?: string | null
          last_bot_message?: string | null
          last_intent?: string | null
          last_seen_at?: string
          last_topic?: string | null
          last_user_message?: string | null
          needs_human?: boolean
          next_action?: string | null
          payment_status?: string | null
          preference_notes?: string | null
          raw_summary?: NonNullable<Json>
          room_type?: string | null
          source_channel?: string | null
          special_requests?: string | null
          thread_id?: string | null
          unresolved_question?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_structured_memory_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      guests: {
        Row: {
          avatar_url: string | null
          country: string | null
          created_at: string
          display_name: string | null
          email: string | null
          first_seen_at: string | null
          full_name: string
          id: string
          last_seen_at: string | null
          merged_into: string | null
          notes: string | null
          phone: string | null
          phone_normalized: string | null
          real_name: string | null
          source: string | null
          tags: string[] | null
          total_bookings: number
          total_spent: number
          updated_at: string
          whatsapp_id: string | null
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          country?: string | null
          created_at?: string
          display_name?: string | null
          email?: string | null
          first_seen_at?: string | null
          full_name: string
          id?: string
          last_seen_at?: string | null
          merged_into?: string | null
          notes?: string | null
          phone?: string | null
          phone_normalized?: string | null
          real_name?: string | null
          source?: string | null
          tags?: string[] | null
          total_bookings?: number
          total_spent?: number
          updated_at?: string
          whatsapp_id?: string | null
        }
        Update: {
          avatar_url?: string | null
          country?: string | null
          created_at?: string
          display_name?: string | null
          email?: string | null
          first_seen_at?: string | null
          full_name?: string
          id?: string
          last_seen_at?: string | null
          merged_into?: string | null
          notes?: string | null
          phone?: string | null
          phone_normalized?: string | null
          real_name?: string | null
          source?: string | null
          tags?: string[] | null
          total_bookings?: number
          total_spent?: number
          updated_at?: string
          whatsapp_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "guests_merged_into_fkey"
            columns: ["merged_into"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id"]
          },
        ]
      }
      handoff_tickets: {
        Row: {
          assigned_to: string | null
          booking_code: string | null
          booking_context: NonNullable<Json>
          booking_summary: string
          created_at: string
          frustration_kind: string
          frustration_score: number
          id: string
          phone: string
          resolution_note: string | null
          resolved_at: string | null
          status: Database["public"]["Enums"]["handoff_ticket_status"]
          thread_id: string | null
          trigger_message: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          booking_code?: string | null
          booking_context?: NonNullable<Json>
          booking_summary?: string
          created_at?: string
          frustration_kind: string
          frustration_score?: number
          id?: string
          phone: string
          resolution_note?: string | null
          resolved_at?: string | null
          status?: Database["public"]["Enums"]["handoff_ticket_status"]
          thread_id?: string | null
          trigger_message?: string
          updated_at?: string
        }
        Update: {
          assigned_to?: string | null
          booking_code?: string | null
          booking_context?: NonNullable<Json>
          booking_summary?: string
          created_at?: string
          frustration_kind?: string
          frustration_score?: number
          id?: string
          phone?: string
          resolution_note?: string | null
          resolved_at?: string | null
          status?: Database["public"]["Enums"]["handoff_ticket_status"]
          thread_id?: string | null
          trigger_message?: string
          updated_at?: string
        }
        Relationships: []
      }
      invoices: {
        Row: {
          booking_id: string
          created_at: string
          id: string
          invoice_number: string
          issued_at: string
          payment_status_snapshot: string | null
          pdf_url: string | null
          regenerated_at: string | null
          wa_sent_at: string | null
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          created_at?: string
          id?: string
          invoice_number: string
          issued_at?: string
          payment_status_snapshot?: string | null
          pdf_url?: string | null
          regenerated_at?: string | null
          wa_sent_at?: string | null
        }
        Update: {
          booking_id?: string
          created_at?: string
          id?: string
          invoice_number?: string
          issued_at?: string
          payment_status_snapshot?: string | null
          pdf_url?: string | null
          regenerated_at?: string | null
          wa_sent_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      landing_page_versions: {
        Row: {
          content: NonNullable<Json>
          created_at: string
          created_by: string | null
          id: string
          label: string | null
          page_id: string
          version_number: number
        }
        ComputedFields: never
        Insert: {
          content: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          label?: string | null
          page_id: string
          version_number: number
        }
        Update: {
          content?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          label?: string | null
          page_id?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "landing_page_versions_page_id_fkey"
            columns: ["page_id"]
            isOneToOne: false
            referencedRelation: "landing_pages"
            referencedColumns: ["id"]
          },
        ]
      }
      landing_pages: {
        Row: {
          canonical_url: string | null
          content: NonNullable<Json>
          created_at: string
          created_by: string | null
          id: string
          noindex: boolean
          og_image_url: string | null
          published_at: string | null
          published_content: Json | null
          seo_description: string | null
          seo_title: string | null
          slug: string
          status: string
          tags: string[]
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          canonical_url?: string | null
          content?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          noindex?: boolean
          og_image_url?: string | null
          published_at?: string | null
          published_content?: Json | null
          seo_description?: string | null
          seo_title?: string | null
          slug: string
          status?: string
          tags?: string[]
          title: string
          updated_at?: string
        }
        Update: {
          canonical_url?: string | null
          content?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          noindex?: boolean
          og_image_url?: string | null
          published_at?: string | null
          published_content?: Json | null
          seo_description?: string | null
          seo_title?: string | null
          slug?: string
          status?: string
          tags?: string[]
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      manager_test_modes: {
        Row: {
          guest_mode: boolean
          phone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          guest_mode?: boolean
          phone: string
          updated_at?: string
        }
        Update: {
          guest_mode?: boolean
          phone?: string
          updated_at?: string
        }
        Relationships: []
      }
      media_folders: {
        Row: {
          created_at: string
          id: string
          name: string
          parent_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          parent_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          parent_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "media_folders_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "media_folders"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_logs: {
        Row: {
          attachment_url: string | null
          attempts: number
          channel: string
          created_at: string
          dedupe_key: string | null
          error: string | null
          event_type: string
          id: string
          message: string
          provider_message_id: string | null
          recipient_phone: string
          recipient_role: string | null
          related_id: string | null
          sent_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          attachment_url?: string | null
          attempts?: number
          channel?: string
          created_at?: string
          dedupe_key?: string | null
          error?: string | null
          event_type: string
          id?: string
          message: string
          provider_message_id?: string | null
          recipient_phone: string
          recipient_role?: string | null
          related_id?: string | null
          sent_at?: string | null
          status?: string
        }
        Update: {
          attachment_url?: string | null
          attempts?: number
          channel?: string
          created_at?: string
          dedupe_key?: string | null
          error?: string | null
          event_type?: string
          id?: string
          message?: string
          provider_message_id?: string | null
          recipient_phone?: string
          recipient_role?: string | null
          related_id?: string | null
          sent_at?: string | null
          status?: string
        }
        Relationships: []
      }
      page_elements: {
        Row: {
          content: NonNullable<Json>
          created_at: string
          desktop_style: NonNullable<Json>
          id: string
          mobile_style: NonNullable<Json>
          page_id: string
          section_id: string
          sort_order: number
          type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          content?: NonNullable<Json>
          created_at?: string
          desktop_style?: NonNullable<Json>
          id?: string
          mobile_style?: NonNullable<Json>
          page_id: string
          section_id: string
          sort_order?: number
          type: string
          updated_at?: string
        }
        Update: {
          content?: NonNullable<Json>
          created_at?: string
          desktop_style?: NonNullable<Json>
          id?: string
          mobile_style?: NonNullable<Json>
          page_id?: string
          section_id?: string
          sort_order?: number
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "page_elements_page_id_fkey"
            columns: ["page_id"]
            isOneToOne: false
            referencedRelation: "seo_landing_pages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_elements_section_page_fk"
            columns: ["page_id", "section_id"]
            isOneToOne: false
            referencedRelation: "page_sections"
            referencedColumns: ["page_id", "id"]
          },
        ]
      }
      page_sections: {
        Row: {
          created_at: string
          desktop_config: NonNullable<Json>
          id: string
          is_mobile_custom: boolean
          mobile_config: NonNullable<Json>
          page_id: string
          sort_order: number
          type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          desktop_config?: NonNullable<Json>
          id?: string
          is_mobile_custom?: boolean
          mobile_config?: NonNullable<Json>
          page_id: string
          sort_order?: number
          type: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          desktop_config?: NonNullable<Json>
          id?: string
          is_mobile_custom?: boolean
          mobile_config?: NonNullable<Json>
          page_id?: string
          sort_order?: number
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "page_sections_page_id_fkey"
            columns: ["page_id"]
            isOneToOne: false
            referencedRelation: "seo_landing_pages"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_applications: {
        Row: {
          amount: number
          booking_id: string
          created_at: string
          id: string
          kind: string
          notice_attempts: number
          notice_claim_token: string | null
          notice_error: string | null
          notice_lease_until: string | null
          notice_sent_at: string | null
          notice_status: string
          paid_after: number
          paid_before: number
          received_amount: number
          reference_no: string
          reference_norm: string
          source: string
          source_message_id: string
          status_after: string
          status_before: string
          transfer_fee: number
        }
        ComputedFields: never
        Insert: {
          amount: number
          booking_id: string
          created_at?: string
          id?: string
          kind: string
          notice_attempts?: number
          notice_claim_token?: string | null
          notice_error?: string | null
          notice_lease_until?: string | null
          notice_sent_at?: string | null
          notice_status?: string
          paid_after: number
          paid_before: number
          received_amount: number
          reference_no: string
          reference_norm: string
          source?: string
          source_message_id: string
          status_after: string
          status_before: string
          transfer_fee?: number
        }
        Update: {
          amount?: number
          booking_id?: string
          created_at?: string
          id?: string
          kind?: string
          notice_attempts?: number
          notice_claim_token?: string | null
          notice_error?: string | null
          notice_lease_until?: string | null
          notice_sent_at?: string | null
          notice_status?: string
          paid_after?: number
          paid_before?: number
          received_amount?: number
          reference_no?: string
          reference_norm?: string
          source?: string
          source_message_id?: string
          status_after?: string
          status_before?: string
          transfer_fee?: number
        }
        Relationships: [
          {
            foreignKeyName: "payment_applications_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_status_notices: {
        Row: {
          attempts: number
          booking_id: string
          claim_token: string
          created_at: string
          last_error: string | null
          lease_until: string
          notice_key: string
          sent_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          booking_id: string
          claim_token: string
          created_at?: string
          last_error?: string | null
          lease_until: string
          notice_key: string
          sent_at?: string | null
          status?: string
        }
        Update: {
          attempts?: number
          booking_id?: string
          claim_token?: string
          created_at?: string
          last_error?: string | null
          lease_until?: string
          notice_key?: string
          sent_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_status_notices_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          full_name: string | null
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          created_at?: string
          full_name?: string | null
          id: string
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          full_name?: string | null
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      properties: {
        Row: {
          address: string | null
          ai_api_key: string | null
          ai_base_url: string | null
          ai_lab_config: NonNullable<Json>
          ai_model: string | null
          booking_form_enabled: boolean
          city: string | null
          competitor_hotels: NonNullable<Json>
          country: string | null
          created_at: string
          currency: string
          custom_google_rating: number | null
          custom_google_reviews_checked_at: string | null
          custom_google_reviews_json: Json | null
          custom_google_reviews_total: number | null
          description: string | null
          email: string | null
          explore_config: NonNullable<Json>
          facebook_url: string | null
          favicon_url: string | null
          google_analytics_id: string | null
          google_place_id: string | null
          google_places_api_key: string | null
          google_search_console: string | null
          google_tag_manager_id: string | null
          hero_image_url: string | null
          homepage_config: NonNullable<Json>
          hotel_policy: string | null
          id: string
          instagram_url: string | null
          invoice_logo_url: string | null
          logo_url: string | null
          name: string
          payment_account_holder: string | null
          payment_account_number: string | null
          payment_bank_name: string | null
          phone: string | null
          public_domain: string | null
          review_source_badges: NonNullable<Json>
          serper_api_key: string | null
          smart_delay_config: Json | null
          tagline: string | null
          tavily_api_key: string | null
          tiktok_url: string | null
          timezone: string
          updated_at: string
          whatsapp_number: string | null
          wpp_token: string | null
          youtube_url: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          ai_api_key?: string | null
          ai_base_url?: string | null
          ai_lab_config?: NonNullable<Json>
          ai_model?: string | null
          booking_form_enabled?: boolean
          city?: string | null
          competitor_hotels?: NonNullable<Json>
          country?: string | null
          created_at?: string
          currency?: string
          custom_google_rating?: number | null
          custom_google_reviews_checked_at?: string | null
          custom_google_reviews_json?: Json | null
          custom_google_reviews_total?: number | null
          description?: string | null
          email?: string | null
          explore_config?: NonNullable<Json>
          facebook_url?: string | null
          favicon_url?: string | null
          google_analytics_id?: string | null
          google_place_id?: string | null
          google_places_api_key?: string | null
          google_search_console?: string | null
          google_tag_manager_id?: string | null
          hero_image_url?: string | null
          homepage_config?: NonNullable<Json>
          hotel_policy?: string | null
          id?: string
          instagram_url?: string | null
          invoice_logo_url?: string | null
          logo_url?: string | null
          name: string
          payment_account_holder?: string | null
          payment_account_number?: string | null
          payment_bank_name?: string | null
          phone?: string | null
          public_domain?: string | null
          review_source_badges?: NonNullable<Json>
          serper_api_key?: string | null
          smart_delay_config?: Json | null
          tagline?: string | null
          tavily_api_key?: string | null
          tiktok_url?: string | null
          timezone?: string
          updated_at?: string
          whatsapp_number?: string | null
          wpp_token?: string | null
          youtube_url?: string | null
        }
        Update: {
          address?: string | null
          ai_api_key?: string | null
          ai_base_url?: string | null
          ai_lab_config?: NonNullable<Json>
          ai_model?: string | null
          booking_form_enabled?: boolean
          city?: string | null
          competitor_hotels?: NonNullable<Json>
          country?: string | null
          created_at?: string
          currency?: string
          custom_google_rating?: number | null
          custom_google_reviews_checked_at?: string | null
          custom_google_reviews_json?: Json | null
          custom_google_reviews_total?: number | null
          description?: string | null
          email?: string | null
          explore_config?: NonNullable<Json>
          facebook_url?: string | null
          favicon_url?: string | null
          google_analytics_id?: string | null
          google_place_id?: string | null
          google_places_api_key?: string | null
          google_search_console?: string | null
          google_tag_manager_id?: string | null
          hero_image_url?: string | null
          homepage_config?: NonNullable<Json>
          hotel_policy?: string | null
          id?: string
          instagram_url?: string | null
          invoice_logo_url?: string | null
          logo_url?: string | null
          name?: string
          payment_account_holder?: string | null
          payment_account_number?: string | null
          payment_bank_name?: string | null
          phone?: string | null
          public_domain?: string | null
          review_source_badges?: NonNullable<Json>
          serper_api_key?: string | null
          smart_delay_config?: Json | null
          tagline?: string | null
          tavily_api_key?: string | null
          tiktok_url?: string | null
          timezone?: string
          updated_at?: string
          whatsapp_number?: string | null
          wpp_token?: string | null
          youtube_url?: string | null
        }
        Relationships: []
      }
      property_managers: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          is_muted: boolean
          name: string
          phone: string
          property_id: string
          role: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          is_muted?: boolean
          name: string
          phone: string
          property_id: string
          role: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          is_muted?: boolean
          name?: string
          phone?: string
          property_id?: string
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "property_managers_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      room_blocks: {
        Row: {
          created_at: string | null
          created_by: string | null
          end_date: string
          id: string
          reason: string | null
          room_id: string | null
          start_date: string
          status: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          created_by?: string | null
          end_date: string
          id?: string
          reason?: string | null
          room_id?: string | null
          start_date: string
          status?: string | null
        }
        Update: {
          created_at?: string | null
          created_by?: string | null
          end_date?: string
          id?: string
          reason?: string | null
          room_id?: string | null
          start_date?: string
          status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "room_blocks_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      room_daily_rates: {
        Row: {
          created_at: string
          date: string
          extrabed_rate: number | null
          id: string
          min_stay: number
          note: string | null
          rate: number
          room_type_id: string
          stop_sell: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          date: string
          extrabed_rate?: number | null
          id?: string
          min_stay?: number
          note?: string | null
          rate: number
          room_type_id: string
          stop_sell?: boolean
          updated_at?: string
        }
        Update: {
          created_at?: string
          date?: string
          extrabed_rate?: number | null
          id?: string
          min_stay?: number
          note?: string | null
          rate?: number
          room_type_id?: string
          stop_sell?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "room_daily_rates_room_type_id_fkey"
            columns: ["room_type_id"]
            isOneToOne: false
            referencedRelation: "room_types"
            referencedColumns: ["id"]
          },
        ]
      }
      room_facility_knowledge: {
        Row: {
          checkin_point: string | null
          cooking_tools: string | null
          hairdryer: string | null
          id: string
          kitchen: string | null
          maps_url: string | null
          notes: string | null
          room_type_id: string | null
          towels: string | null
          updated_at: string
          updated_by: string | null
          wifi_password: string | null
          wifi_password_location: string | null
        }
        ComputedFields: never
        Insert: {
          checkin_point?: string | null
          cooking_tools?: string | null
          hairdryer?: string | null
          id?: string
          kitchen?: string | null
          maps_url?: string | null
          notes?: string | null
          room_type_id?: string | null
          towels?: string | null
          updated_at?: string
          updated_by?: string | null
          wifi_password?: string | null
          wifi_password_location?: string | null
        }
        Update: {
          checkin_point?: string | null
          cooking_tools?: string | null
          hairdryer?: string | null
          id?: string
          kitchen?: string | null
          maps_url?: string | null
          notes?: string | null
          room_type_id?: string | null
          towels?: string | null
          updated_at?: string
          updated_by?: string | null
          wifi_password?: string | null
          wifi_password_location?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "room_facility_knowledge_room_type_id_fkey"
            columns: ["room_type_id"]
            isOneToOne: true
            referencedRelation: "room_types"
            referencedColumns: ["id"]
          },
        ]
      }
      room_types: {
        Row: {
          amenities: string[] | null
          base_rate: number
          bathrooms: number
          bed_size: string | null
          bed_type: string | null
          bedrooms: number
          capacity: number
          created_at: string
          description: string | null
          extrabed_capacity: number
          extrabed_rate: number
          floor_info: string | null
          hero_image_url: string | null
          id: string
          images: string[]
          is_active: boolean | null
          is_published: boolean | null
          max_occupancy: number | null
          meta_description: string | null
          name: string
          property_id: string
          seo_h1: string | null
          seo_title: string | null
          short_description: string | null
          size_sqm: number | null
          slug: string
          total_units: number | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          amenities?: string[] | null
          base_rate?: number
          bathrooms?: number
          bed_size?: string | null
          bed_type?: string | null
          bedrooms?: number
          capacity?: number
          created_at?: string
          description?: string | null
          extrabed_capacity?: number
          extrabed_rate?: number
          floor_info?: string | null
          hero_image_url?: string | null
          id?: string
          images?: string[]
          is_active?: boolean | null
          is_published?: boolean | null
          max_occupancy?: number | null
          meta_description?: string | null
          name: string
          property_id: string
          seo_h1?: string | null
          seo_title?: string | null
          short_description?: string | null
          size_sqm?: number | null
          slug: string
          total_units?: number | null
          updated_at?: string | null
        }
        Update: {
          amenities?: string[] | null
          base_rate?: number
          bathrooms?: number
          bed_size?: string | null
          bed_type?: string | null
          bedrooms?: number
          capacity?: number
          created_at?: string
          description?: string | null
          extrabed_capacity?: number
          extrabed_rate?: number
          floor_info?: string | null
          hero_image_url?: string | null
          id?: string
          images?: string[]
          is_active?: boolean | null
          is_published?: boolean | null
          max_occupancy?: number | null
          meta_description?: string | null
          name?: string
          property_id?: string
          seo_h1?: string | null
          seo_title?: string | null
          short_description?: string | null
          size_sqm?: number | null
          slug?: string
          total_units?: number | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "room_types_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      rooms: {
        Row: {
          created_at: string
          id: string
          notes: string | null
          number: string
          room_type_id: string
          status: Database["public"]["Enums"]["room_status"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          notes?: string | null
          number: string
          room_type_id: string
          status?: Database["public"]["Enums"]["room_status"]
        }
        Update: {
          created_at?: string
          id?: string
          notes?: string | null
          number?: string
          room_type_id?: string
          status?: Database["public"]["Enums"]["room_status"]
        }
        Relationships: [
          {
            foreignKeyName: "rooms_room_type_id_fkey"
            columns: ["room_type_id"]
            isOneToOne: false
            referencedRelation: "room_types"
            referencedColumns: ["id"]
          },
        ]
      }
      rpc_failure_events: {
        Row: {
          context: Json | null
          created_at: string
          error_message: string | null
          id: string
          rpc_name: string
        }
        ComputedFields: never
        Insert: {
          context?: Json | null
          created_at?: string
          error_message?: string | null
          id?: string
          rpc_name: string
        }
        Update: {
          context?: Json | null
          created_at?: string
          error_message?: string | null
          id?: string
          rpc_name?: string
        }
        Relationships: []
      }
      seasonal_rates: {
        Row: {
          created_at: string
          end_date: string
          id: string
          min_stay: number
          multiplier: number
          name: string
          nightly_rate: number | null
          room_type_id: string
          start_date: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          end_date: string
          id?: string
          min_stay?: number
          multiplier?: number
          name: string
          nightly_rate?: number | null
          room_type_id: string
          start_date: string
        }
        Update: {
          created_at?: string
          end_date?: string
          id?: string
          min_stay?: number
          multiplier?: number
          name?: string
          nightly_rate?: number | null
          room_type_id?: string
          start_date?: string
        }
        Relationships: []
      }
      seo_agent_logs: {
        Row: {
          agent_key: string
          created_at: string
          details: string | null
          id: string
          status: string
          task_description: string
        }
        ComputedFields: never
        Insert: {
          agent_key: string
          created_at?: string
          details?: string | null
          id?: string
          status: string
          task_description: string
        }
        Update: {
          agent_key?: string
          created_at?: string
          details?: string | null
          id?: string
          status?: string
          task_description?: string
        }
        Relationships: []
      }
      seo_ai_visibility: {
        Row: {
          engine: string
          id: string
          last_checked: string
          mention_count: number | null
          uncovered_topics: NonNullable<Json>
          visibility_score: number | null
        }
        ComputedFields: never
        Insert: {
          engine: string
          id?: string
          last_checked?: string
          mention_count?: number | null
          uncovered_topics?: NonNullable<Json>
          visibility_score?: number | null
        }
        Update: {
          engine?: string
          id?: string
          last_checked?: string
          mention_count?: number | null
          uncovered_topics?: NonNullable<Json>
          visibility_score?: number | null
        }
        Relationships: []
      }
      seo_article_schedules: {
        Row: {
          category: string
          created_at: string
          day_of_month: number | null
          day_of_week: number | null
          enabled: boolean
          frequency: string
          hour: number
          id: string
          last_error: string | null
          last_run_at: string | null
          minute: number
          next_run_at: string
          topic: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          day_of_month?: number | null
          day_of_week?: number | null
          enabled?: boolean
          frequency: string
          hour: number
          id?: string
          last_error?: string | null
          last_run_at?: string | null
          minute?: number
          next_run_at: string
          topic: string
          updated_at?: string
        }
        Update: {
          category?: string
          created_at?: string
          day_of_month?: number | null
          day_of_week?: number | null
          enabled?: boolean
          frequency?: string
          hour?: number
          id?: string
          last_error?: string | null
          last_run_at?: string | null
          minute?: number
          next_run_at?: string
          topic?: string
          updated_at?: string
        }
        Relationships: []
      }
      seo_content_tasks: {
        Row: {
          content: string | null
          created_at: string
          id: string
          keyword_focus: string | null
          meta_description: string | null
          meta_title: string | null
          readability_score: number | null
          seo_score: number | null
          status: string | null
          title: string
          type: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          content?: string | null
          created_at?: string
          id?: string
          keyword_focus?: string | null
          meta_description?: string | null
          meta_title?: string | null
          readability_score?: number | null
          seo_score?: number | null
          status?: string | null
          title: string
          type?: string | null
          updated_at?: string
        }
        Update: {
          content?: string | null
          created_at?: string
          id?: string
          keyword_focus?: string | null
          meta_description?: string | null
          meta_title?: string | null
          readability_score?: number | null
          seo_score?: number | null
          status?: string | null
          title?: string
          type?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      seo_faq_insights: {
        Row: {
          created_at: string
          id: string
          question: string
          recurring_count: number | null
          source_conversations: NonNullable<Json>
          status: string | null
          suggested_answer: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          question: string
          recurring_count?: number | null
          source_conversations?: NonNullable<Json>
          status?: string | null
          suggested_answer?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          question?: string
          recurring_count?: number | null
          source_conversations?: NonNullable<Json>
          status?: string | null
          suggested_answer?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      seo_generated_articles: {
        Row: {
          category: string
          created_at: string
          event_date_label: string | null
          event_end_date: string | null
          event_location: string | null
          event_start_date: string | null
          id: string
          image_url: string | null
          meta_description: string | null
          paragraphs: NonNullable<Json>
          schedule_id: string | null
          sources: NonNullable<Json>
          status: string
          tags: NonNullable<Json>
          title: string
          topic: string | null
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          event_date_label?: string | null
          event_end_date?: string | null
          event_location?: string | null
          event_start_date?: string | null
          id?: string
          image_url?: string | null
          meta_description?: string | null
          paragraphs?: NonNullable<Json>
          schedule_id?: string | null
          sources?: NonNullable<Json>
          status?: string
          tags?: NonNullable<Json>
          title: string
          topic?: string | null
        }
        Update: {
          category?: string
          created_at?: string
          event_date_label?: string | null
          event_end_date?: string | null
          event_location?: string | null
          event_start_date?: string | null
          id?: string
          image_url?: string | null
          meta_description?: string | null
          paragraphs?: NonNullable<Json>
          schedule_id?: string | null
          sources?: NonNullable<Json>
          status?: string
          tags?: NonNullable<Json>
          title?: string
          topic?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "seo_generated_articles_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "seo_article_schedules"
            referencedColumns: ["id"]
          },
        ]
      }
      seo_generated_pages: {
        Row: {
          content: string | null
          created_at: string
          id: string
          meta_description: string | null
          meta_title: string | null
          published: boolean | null
          schema_markup: NonNullable<Json>
          slug: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          content?: string | null
          created_at?: string
          id?: string
          meta_description?: string | null
          meta_title?: string | null
          published?: boolean | null
          schema_markup?: NonNullable<Json>
          slug: string
          title: string
          updated_at?: string
        }
        Update: {
          content?: string | null
          created_at?: string
          id?: string
          meta_description?: string | null
          meta_title?: string | null
          published?: boolean | null
          schema_markup?: NonNullable<Json>
          slug?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      seo_internal_links: {
        Row: {
          anchor_text: string
          created_at: string
          id: string
          source_url: string
          status: string | null
          suggested_by_ai: boolean | null
          target_url: string
        }
        ComputedFields: never
        Insert: {
          anchor_text: string
          created_at?: string
          id?: string
          source_url: string
          status?: string | null
          suggested_by_ai?: boolean | null
          target_url: string
        }
        Update: {
          anchor_text?: string
          created_at?: string
          id?: string
          source_url?: string
          status?: string | null
          suggested_by_ai?: boolean | null
          target_url?: string
        }
        Relationships: []
      }
      seo_keywords: {
        Row: {
          created_at: string
          difficulty: number | null
          id: string
          intent: string | null
          keyword: string
          priority: string | null
          ranking_position: number | null
          search_volume: number | null
          traffic_opportunity: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          difficulty?: number | null
          id?: string
          intent?: string | null
          keyword: string
          priority?: string | null
          ranking_position?: number | null
          search_volume?: number | null
          traffic_opportunity?: number | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          difficulty?: number | null
          id?: string
          intent?: string | null
          keyword?: string
          priority?: string | null
          ranking_position?: number | null
          search_volume?: number | null
          traffic_opportunity?: number | null
          updated_at?: string
        }
        Relationships: []
      }
      seo_landing_briefs: {
        Row: {
          created_at: string
          explore_slugs: string[]
          faq_seeds: string[]
          id: string
          intent: string
          landing_page_id: string | null
          landmark_ids: string[]
          min_capacity: number | null
          primary_keyword: string
          review_keywords: string[]
          room_type_ids: string[]
          secondary_keywords: string[]
          slug: string
          status: string
          target_audience: string
          unique_angle: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          explore_slugs?: string[]
          faq_seeds?: string[]
          id?: string
          intent?: string
          landing_page_id?: string | null
          landmark_ids?: string[]
          min_capacity?: number | null
          primary_keyword: string
          review_keywords?: string[]
          room_type_ids?: string[]
          secondary_keywords?: string[]
          slug: string
          status?: string
          target_audience?: string
          unique_angle?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          explore_slugs?: string[]
          faq_seeds?: string[]
          id?: string
          intent?: string
          landing_page_id?: string | null
          landmark_ids?: string[]
          min_capacity?: number | null
          primary_keyword?: string
          review_keywords?: string[]
          room_type_ids?: string[]
          secondary_keywords?: string[]
          slug?: string
          status?: string
          target_audience?: string
          unique_angle?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "seo_landing_briefs_landing_page_id_fkey"
            columns: ["landing_page_id"]
            isOneToOne: false
            referencedRelation: "seo_landing_pages"
            referencedColumns: ["id"]
          },
        ]
      }
      seo_landing_pages: {
        Row: {
          body_content: string | null
          brief_id: string | null
          created_at: string
          custom_head: string | null
          custom_json_ld: string | null
          custom_robots: string | null
          hero_cta_text: string
          hero_cta_url: string
          hero_headline: string | null
          hero_subheadline: string | null
          homepage_config: Json | null
          id: string
          json_ld_enabled: boolean
          meta_description: string | null
          meta_title: string | null
          noindex: boolean
          og_image_url: string | null
          property_id: string | null
          published: boolean
          related_explore_slugs: string[]
          sections: Json | null
          slug: string
          target_keyword: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body_content?: string | null
          brief_id?: string | null
          created_at?: string
          custom_head?: string | null
          custom_json_ld?: string | null
          custom_robots?: string | null
          hero_cta_text?: string
          hero_cta_url?: string
          hero_headline?: string | null
          hero_subheadline?: string | null
          homepage_config?: Json | null
          id?: string
          json_ld_enabled?: boolean
          meta_description?: string | null
          meta_title?: string | null
          noindex?: boolean
          og_image_url?: string | null
          property_id?: string | null
          published?: boolean
          related_explore_slugs?: string[]
          sections?: Json | null
          slug: string
          target_keyword?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          body_content?: string | null
          brief_id?: string | null
          created_at?: string
          custom_head?: string | null
          custom_json_ld?: string | null
          custom_robots?: string | null
          hero_cta_text?: string
          hero_cta_url?: string
          hero_headline?: string | null
          hero_subheadline?: string | null
          homepage_config?: Json | null
          id?: string
          json_ld_enabled?: boolean
          meta_description?: string | null
          meta_title?: string | null
          noindex?: boolean
          og_image_url?: string | null
          property_id?: string | null
          published?: boolean
          related_explore_slugs?: string[]
          sections?: Json | null
          slug?: string
          target_keyword?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "seo_landing_pages_brief_id_fkey"
            columns: ["brief_id"]
            isOneToOne: false
            referencedRelation: "seo_landing_briefs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "seo_landing_pages_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      seo_landmarks: {
        Row: {
          category: string
          created_at: string
          id: string
          lat: number | null
          lng: number | null
          name: string
          notes: string | null
          road_distance_km: number | null
          sort_order: number
          travel_minutes: number | null
          updated_at: string
          verified: boolean
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          id?: string
          lat?: number | null
          lng?: number | null
          name: string
          notes?: string | null
          road_distance_km?: number | null
          sort_order?: number
          travel_minutes?: number | null
          updated_at?: string
          verified?: boolean
        }
        Update: {
          category?: string
          created_at?: string
          id?: string
          lat?: number | null
          lng?: number | null
          name?: string
          notes?: string | null
          road_distance_km?: number | null
          sort_order?: number
          travel_minutes?: number | null
          updated_at?: string
          verified?: boolean
        }
        Relationships: []
      }
      seo_pages: {
        Row: {
          description: string | null
          id: string
          og_image_url: string | null
          slug: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          description?: string | null
          id?: string
          og_image_url?: string | null
          slug: string
          title: string
          updated_at?: string
        }
        Update: {
          description?: string | null
          id?: string
          og_image_url?: string | null
          slug?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      seo_review_analysis: {
        Row: {
          content: string | null
          created_at: string
          extracted_keywords: NonNullable<Json>
          guest_name: string | null
          id: string
          rating: number | null
          review_source: string
          sentiment: string | null
          seo_suggestions: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          content?: string | null
          created_at?: string
          extracted_keywords?: NonNullable<Json>
          guest_name?: string | null
          id?: string
          rating?: number | null
          review_source: string
          sentiment?: string | null
          seo_suggestions?: NonNullable<Json>
        }
        Update: {
          content?: string | null
          created_at?: string
          extracted_keywords?: NonNullable<Json>
          guest_name?: string | null
          id?: string
          rating?: number | null
          review_source?: string
          sentiment?: string | null
          seo_suggestions?: NonNullable<Json>
        }
        Relationships: []
      }
      seo_schema_registry: {
        Row: {
          active: boolean | null
          created_at: string
          id: string
          json_ld: NonNullable<Json>
          name: string
          schema_type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean | null
          created_at?: string
          id?: string
          json_ld: NonNullable<Json>
          name: string
          schema_type: string
          updated_at?: string
        }
        Update: {
          active?: boolean | null
          created_at?: string
          id?: string
          json_ld?: NonNullable<Json>
          name?: string
          schema_type?: string
          updated_at?: string
        }
        Relationships: []
      }
      seo_slug_redirects: {
        Row: {
          created_at: string
          from_slug: string
          id: string
          to_slug: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          from_slug: string
          id?: string
          to_slug: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          from_slug?: string
          id?: string
          to_slug?: string
          updated_at?: string
        }
        Relationships: []
      }
      sop_chunks: {
        Row: {
          content: string
          created_at: string
          document_id: string
          embedding: string | null
          id: string
          source_url: string | null
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          document_id: string
          embedding?: string | null
          id?: string
          source_url?: string | null
        }
        Update: {
          content?: string
          created_at?: string
          document_id?: string
          embedding?: string | null
          id?: string
          source_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sop_chunks_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "sop_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      sop_documents: {
        Row: {
          agent_key: string | null
          content: string | null
          created_at: string
          doc_category: string
          file_path: string | null
          file_type: string | null
          folder: string | null
          folder_id: string | null
          id: string
          name: string
          property_id: string | null
          source_url: string | null
          storage_bucket: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          agent_key?: string | null
          content?: string | null
          created_at?: string
          doc_category?: string
          file_path?: string | null
          file_type?: string | null
          folder?: string | null
          folder_id?: string | null
          id?: string
          name: string
          property_id?: string | null
          source_url?: string | null
          storage_bucket?: string | null
          updated_at?: string | null
        }
        Update: {
          agent_key?: string | null
          content?: string | null
          created_at?: string
          doc_category?: string
          file_path?: string | null
          file_type?: string | null
          folder?: string | null
          folder_id?: string | null
          id?: string
          name?: string
          property_id?: string | null
          source_url?: string | null
          storage_bucket?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sop_documents_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "media_folders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sop_documents_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_push_config: {
        Row: {
          fcm_service_account: Json | null
          function_url: string | null
          id: number
          updated_at: string
          webhook_secret: string | null
        }
        ComputedFields: never
        Insert: {
          fcm_service_account?: Json | null
          function_url?: string | null
          id: number
          updated_at?: string
          webhook_secret?: string | null
        }
        Update: {
          fcm_service_account?: Json | null
          function_url?: string | null
          id?: number
          updated_at?: string
          webhook_secret?: string | null
        }
        Relationships: []
      }
      staff_push_seen: {
        Row: {
          created_at: string
          dedupe_key: string
          thread_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dedupe_key: string
          thread_id?: string | null
        }
        Update: {
          created_at?: string
          dedupe_key?: string
          thread_id?: string | null
        }
        Relationships: []
      }
      staff_push_throttle: {
        Row: {
          last_sent_at: string
          thread_id: string
        }
        ComputedFields: never
        Insert: {
          last_sent_at?: string
          thread_id: string
        }
        Update: {
          last_sent_at?: string
          thread_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_push_throttle_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: true
            referencedRelation: "whatsapp_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      user_modes: {
        Row: {
          mode: string
          phone: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          mode: string
          phone: string
          updated_at?: string | null
        }
        Update: {
          mode?: string
          phone?: string
          updated_at?: string | null
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      wa_booking_states: {
        Row: {
          context: NonNullable<Json>
          last_entity: Json | null
          last_topic: string | null
          phone: string
          slots: NonNullable<Json>
          state: string
          topic_updated_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          context?: NonNullable<Json>
          last_entity?: Json | null
          last_topic?: string | null
          phone: string
          slots?: NonNullable<Json>
          state?: string
          topic_updated_at?: string | null
          updated_at?: string
        }
        Update: {
          context?: NonNullable<Json>
          last_entity?: Json | null
          last_topic?: string | null
          phone?: string
          slots?: NonNullable<Json>
          state?: string
          topic_updated_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      wa_conversation_queue: {
        Row: {
          attempt: number
          completed_at: string | null
          created_at: string
          first_message_at: string
          heartbeat_at: string | null
          id: string
          last_error: string | null
          last_message_body: string
          last_message_id: string | null
          lock_expires_at: string | null
          locked_at: string | null
          max_attempts: number
          max_wait_until: string
          message_count: number
          next_retry_at: string | null
          phone: string
          process_after: string
          reply_text: string | null
          started_at: string | null
          status: string
          thread_id: string
          updated_at: string
          worker_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempt?: number
          completed_at?: string | null
          created_at?: string
          first_message_at?: string
          heartbeat_at?: string | null
          id?: string
          last_error?: string | null
          last_message_body?: string
          last_message_id?: string | null
          lock_expires_at?: string | null
          locked_at?: string | null
          max_attempts?: number
          max_wait_until?: string
          message_count?: number
          next_retry_at?: string | null
          phone: string
          process_after?: string
          reply_text?: string | null
          started_at?: string | null
          status?: string
          thread_id: string
          updated_at?: string
          worker_id?: string | null
        }
        Update: {
          attempt?: number
          completed_at?: string | null
          created_at?: string
          first_message_at?: string
          heartbeat_at?: string | null
          id?: string
          last_error?: string | null
          last_message_body?: string
          last_message_id?: string | null
          lock_expires_at?: string | null
          locked_at?: string | null
          max_attempts?: number
          max_wait_until?: string
          message_count?: number
          next_retry_at?: string | null
          phone?: string
          process_after?: string
          reply_text?: string | null
          started_at?: string | null
          status?: string
          thread_id?: string
          updated_at?: string
          worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "wa_conversation_queue_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      wa_correction_dataset: {
        Row: {
          bot_wrong_reply: string
          canonical_phone: string | null
          context_after: NonNullable<Json>
          context_before: NonNullable<Json>
          correct_agent: string | null
          correct_intent: string | null
          created_at: string
          created_by: string | null
          embedding: string | null
          embedding_updated_at: string | null
          error_type: string | null
          id: string
          ideal_reply: string
          notes: string | null
          session_id: string | null
          severity: string
          source: string
          status: string
          thread_id: string | null
          turn_index: number | null
          updated_at: string
          user_message: string
          user_message_id: string | null
          wrong_reply_message_id: string | null
        }
        ComputedFields: never
        Insert: {
          bot_wrong_reply: string
          canonical_phone?: string | null
          context_after?: NonNullable<Json>
          context_before?: NonNullable<Json>
          correct_agent?: string | null
          correct_intent?: string | null
          created_at?: string
          created_by?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          error_type?: string | null
          id?: string
          ideal_reply: string
          notes?: string | null
          session_id?: string | null
          severity?: string
          source?: string
          status?: string
          thread_id?: string | null
          turn_index?: number | null
          updated_at?: string
          user_message: string
          user_message_id?: string | null
          wrong_reply_message_id?: string | null
        }
        Update: {
          bot_wrong_reply?: string
          canonical_phone?: string | null
          context_after?: NonNullable<Json>
          context_before?: NonNullable<Json>
          correct_agent?: string | null
          correct_intent?: string | null
          created_at?: string
          created_by?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          error_type?: string | null
          id?: string
          ideal_reply?: string
          notes?: string | null
          session_id?: string | null
          severity?: string
          source?: string
          status?: string
          thread_id?: string | null
          turn_index?: number | null
          updated_at?: string
          user_message?: string
          user_message_id?: string | null
          wrong_reply_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "wa_correction_dataset_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "wa_correction_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wa_correction_dataset_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_threads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wa_correction_dataset_user_message_id_fkey"
            columns: ["user_message_id"]
            isOneToOne: false
            referencedRelation: "ai_routing_audit"
            referencedColumns: ["message_id"]
          },
          {
            foreignKeyName: "wa_correction_dataset_user_message_id_fkey"
            columns: ["user_message_id"]
            isOneToOne: false
            referencedRelation: "ai_routing_review"
            referencedColumns: ["message_id"]
          },
          {
            foreignKeyName: "wa_correction_dataset_user_message_id_fkey"
            columns: ["user_message_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wa_correction_dataset_wrong_reply_message_id_fkey"
            columns: ["wrong_reply_message_id"]
            isOneToOne: false
            referencedRelation: "ai_routing_audit"
            referencedColumns: ["message_id"]
          },
          {
            foreignKeyName: "wa_correction_dataset_wrong_reply_message_id_fkey"
            columns: ["wrong_reply_message_id"]
            isOneToOne: false
            referencedRelation: "ai_routing_review"
            referencedColumns: ["message_id"]
          },
          {
            foreignKeyName: "wa_correction_dataset_wrong_reply_message_id_fkey"
            columns: ["wrong_reply_message_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      wa_correction_sessions: {
        Row: {
          canonical_phone: string | null
          conversation_summary: string | null
          corrected_transcript: NonNullable<Json>
          created_at: string
          created_by: string | null
          embedding: string | null
          embedding_updated_at: string | null
          full_transcript: NonNullable<Json>
          guest_memory_snapshot: NonNullable<Json>
          id: string
          source: string
          status: string
          thread_id: string | null
          title: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          canonical_phone?: string | null
          conversation_summary?: string | null
          corrected_transcript?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          full_transcript?: NonNullable<Json>
          guest_memory_snapshot?: NonNullable<Json>
          id?: string
          source?: string
          status?: string
          thread_id?: string | null
          title?: string | null
          updated_at?: string
        }
        Update: {
          canonical_phone?: string | null
          conversation_summary?: string | null
          corrected_transcript?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          embedding?: string | null
          embedding_updated_at?: string | null
          full_transcript?: NonNullable<Json>
          guest_memory_snapshot?: NonNullable<Json>
          id?: string
          source?: string
          status?: string
          thread_id?: string | null
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "wa_correction_sessions_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      wa_identity_aliases: {
        Row: {
          alias_type: string
          alias_value: string
          canonical_phone: string
          created_at: string
          display_name: string | null
          first_seen_at: string
          is_active: boolean
          last_seen_at: string
          metadata: NonNullable<Json>
          role: string
          source: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          alias_type?: string
          alias_value: string
          canonical_phone: string
          created_at?: string
          display_name?: string | null
          first_seen_at?: string
          is_active?: boolean
          last_seen_at?: string
          metadata?: NonNullable<Json>
          role?: string
          source?: string | null
          updated_at?: string
        }
        Update: {
          alias_type?: string
          alias_value?: string
          canonical_phone?: string
          created_at?: string
          display_name?: string | null
          first_seen_at?: string
          is_active?: boolean
          last_seen_at?: string
          metadata?: NonNullable<Json>
          role?: string
          source?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      wa_message_queue: {
        Row: {
          body: string
          created_at: string
          delay_ms: number
          id: string
          message_id: string | null
          phone: string
          status: string
          thread_id: string | null
          updated_at: string
          winner_seq: number
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          delay_ms?: number
          id?: string
          message_id?: string | null
          phone: string
          status?: string
          thread_id?: string | null
          updated_at?: string
          winner_seq: number
        }
        Update: {
          body?: string
          created_at?: string
          delay_ms?: number
          id?: string
          message_id?: string | null
          phone?: string
          status?: string
          thread_id?: string | null
          updated_at?: string
          winner_seq?: number
        }
        Relationships: [
          {
            foreignKeyName: "wa_message_queue_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "ai_routing_audit"
            referencedColumns: ["message_id"]
          },
          {
            foreignKeyName: "wa_message_queue_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "ai_routing_review"
            referencedColumns: ["message_id"]
          },
          {
            foreignKeyName: "wa_message_queue_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wa_message_queue_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      wa_processing_queue: {
        Row: {
          attempts: number
          body: string
          created_at: string
          id: string
          last_error: string | null
          message_id: string | null
          phone: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          body: string
          created_at?: string
          id?: string
          last_error?: string | null
          message_id?: string | null
          phone: string
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          body?: string
          created_at?: string
          id?: string
          last_error?: string | null
          message_id?: string | null
          phone?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "wa_processing_queue_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "ai_routing_audit"
            referencedColumns: ["message_id"]
          },
          {
            foreignKeyName: "wa_processing_queue_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "ai_routing_review"
            referencedColumns: ["message_id"]
          },
          {
            foreignKeyName: "wa_processing_queue_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      wa_training_ignored_threads: {
        Row: {
          created_at: string
          display_name: string | null
          id: string
          ignored_at: string
          ignored_by: string | null
          phone: string | null
          reason: string | null
          restored_at: string | null
          status: string
          thread_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name?: string | null
          id?: string
          ignored_at?: string
          ignored_by?: string | null
          phone?: string | null
          reason?: string | null
          restored_at?: string | null
          status?: string
          thread_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          id?: string
          ignored_at?: string
          ignored_by?: string | null
          phone?: string | null
          reason?: string | null
          restored_at?: string | null
          status?: string
          thread_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "wa_training_ignored_threads_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: true
            referencedRelation: "whatsapp_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      walkthrough_hotspots: {
        Row: {
          created_at: string
          id: string
          label: string | null
          label_mode: string
          pitch: number
          scene_id: string
          target_scene_id: string | null
          type: string
          yaw: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          label?: string | null
          label_mode?: string
          pitch?: number
          scene_id: string
          target_scene_id?: string | null
          type?: string
          yaw?: number
        }
        Update: {
          created_at?: string
          id?: string
          label?: string | null
          label_mode?: string
          pitch?: number
          scene_id?: string
          target_scene_id?: string | null
          type?: string
          yaw?: number
        }
        Relationships: [
          {
            foreignKeyName: "walkthrough_hotspots_scene_id_fkey"
            columns: ["scene_id"]
            isOneToOne: false
            referencedRelation: "walkthrough_scenes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "walkthrough_hotspots_target_scene_id_fkey"
            columns: ["target_scene_id"]
            isOneToOne: false
            referencedRelation: "walkthrough_scenes"
            referencedColumns: ["id"]
          },
        ]
      }
      walkthrough_scenes: {
        Row: {
          created_at: string
          id: string
          image_path: string
          image_url: string
          order_index: number
          title: string | null
          tour_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          image_path: string
          image_url: string
          order_index?: number
          title?: string | null
          tour_id: string
        }
        Update: {
          created_at?: string
          id?: string
          image_path?: string
          image_url?: string
          order_index?: number
          title?: string | null
          tour_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "walkthrough_scenes_tour_id_fkey"
            columns: ["tour_id"]
            isOneToOne: false
            referencedRelation: "walkthrough_tours"
            referencedColumns: ["id"]
          },
        ]
      }
      walkthrough_tours: {
        Row: {
          created_at: string
          default_scene_id: string | null
          id: string
          is_published: boolean
          property_id: string | null
          room_type_id: string
          slug: string | null
          title: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          default_scene_id?: string | null
          id?: string
          is_published?: boolean
          property_id?: string | null
          room_type_id: string
          slug?: string | null
          title?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          default_scene_id?: string | null
          id?: string
          is_published?: boolean
          property_id?: string | null
          room_type_id?: string
          slug?: string | null
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "walkthrough_tours_default_scene_fk"
            columns: ["default_scene_id"]
            isOneToOne: false
            referencedRelation: "walkthrough_scenes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "walkthrough_tours_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "walkthrough_tours_room_type_id_fkey"
            columns: ["room_type_id"]
            isOneToOne: true
            referencedRelation: "room_types"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_messages: {
        Row: {
          ai_draft: boolean
          body: string
          direction: Database["public"]["Enums"]["message_direction"]
          external_chat_id: string | null
          external_message_id: string | null
          from_me: boolean | null
          id: string
          metadata: Json | null
          raw_payload: Json | null
          sent_at: string
          source: string
          sync_status: string
          synced_at: string | null
          thread_id: string
          wpp_id: string | null
        }
        ComputedFields: never
        Insert: {
          ai_draft?: boolean
          body: string
          direction: Database["public"]["Enums"]["message_direction"]
          external_chat_id?: string | null
          external_message_id?: string | null
          from_me?: boolean | null
          id?: string
          metadata?: Json | null
          raw_payload?: Json | null
          sent_at?: string
          source?: string
          sync_status?: string
          synced_at?: string | null
          thread_id: string
          wpp_id?: string | null
        }
        Update: {
          ai_draft?: boolean
          body?: string
          direction?: Database["public"]["Enums"]["message_direction"]
          external_chat_id?: string | null
          external_message_id?: string | null
          from_me?: boolean | null
          id?: string
          metadata?: Json | null
          raw_payload?: Json | null
          sent_at?: string
          source?: string
          sync_status?: string
          synced_at?: string | null
          thread_id?: string
          wpp_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_messages_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_meta_outbound: {
        Row: {
          body: string | null
          created_at: string
          error: Json | null
          id: string
          provider_message_id: string | null
          recipient: string
          status: string
          status_timestamps: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          created_at?: string
          error?: Json | null
          id?: string
          provider_message_id?: string | null
          recipient: string
          status?: string
          status_timestamps?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          body?: string | null
          created_at?: string
          error?: Json | null
          id?: string
          provider_message_id?: string | null
          recipient?: string
          status?: string
          status_timestamps?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: []
      }
      whatsapp_threads: {
        Row: {
          ai_analysis: Json | null
          ai_auto: boolean
          ai_paused_until: string | null
          assigned_to: string | null
          canonical_phone: string | null
          chat_summary: string | null
          chat_summary_json: NonNullable<Json>
          chat_summary_updated_at: string | null
          chat_summary_version: number
          created_at: string
          display_name: string | null
          external_chat_id: string | null
          guest_id: string | null
          id: string
          identity_type: string | null
          intent: string | null
          is_training_example: boolean
          last_message_at: string
          last_message_preview: string | null
          last_synced_at: string | null
          lid_alias: string | null
          phone: string
          pinned: boolean
          provider: string
          status: Database["public"]["Enums"]["thread_status"]
          sync_error: string | null
          sync_status: string
          tags: string[] | null
          unread_count: number
        }
        ComputedFields: never
        Insert: {
          ai_analysis?: Json | null
          ai_auto?: boolean
          ai_paused_until?: string | null
          assigned_to?: string | null
          canonical_phone?: string | null
          chat_summary?: string | null
          chat_summary_json?: NonNullable<Json>
          chat_summary_updated_at?: string | null
          chat_summary_version?: number
          created_at?: string
          display_name?: string | null
          external_chat_id?: string | null
          guest_id?: string | null
          id?: string
          identity_type?: string | null
          intent?: string | null
          is_training_example?: boolean
          last_message_at?: string
          last_message_preview?: string | null
          last_synced_at?: string | null
          lid_alias?: string | null
          phone: string
          pinned?: boolean
          provider?: string
          status?: Database["public"]["Enums"]["thread_status"]
          sync_error?: string | null
          sync_status?: string
          tags?: string[] | null
          unread_count?: number
        }
        Update: {
          ai_analysis?: Json | null
          ai_auto?: boolean
          ai_paused_until?: string | null
          assigned_to?: string | null
          canonical_phone?: string | null
          chat_summary?: string | null
          chat_summary_json?: NonNullable<Json>
          chat_summary_updated_at?: string | null
          chat_summary_version?: number
          created_at?: string
          display_name?: string | null
          external_chat_id?: string | null
          guest_id?: string | null
          id?: string
          identity_type?: string | null
          intent?: string | null
          is_training_example?: boolean
          last_message_at?: string
          last_message_preview?: string | null
          last_synced_at?: string | null
          lid_alias?: string | null
          phone?: string
          pinned?: boolean
          provider?: string
          status?: Database["public"]["Enums"]["thread_status"]
          sync_error?: string | null
          sync_status?: string
          tags?: string[] | null
          unread_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_threads_guest_id_fkey"
            columns: ["guest_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_webhook_events: {
        Row: {
          attempts: number
          delivery_id: string
          event: string
          id: string
          next_attempt_at: string
          payload: NonNullable<Json>
          processed_at: string | null
          processing_error: string | null
          received_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          delivery_id: string
          event: string
          id?: string
          next_attempt_at?: string
          payload: NonNullable<Json>
          processed_at?: string | null
          processing_error?: string | null
          received_at?: string
        }
        Update: {
          attempts?: number
          delivery_id?: string
          event?: string
          id?: string
          next_attempt_at?: string
          payload?: NonNullable<Json>
          processed_at?: string | null
          processing_error?: string | null
          received_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      active_public_events: {
        Row: {
          created_at: string | null
          description: string | null
          event_date_label: string | null
          event_end_date: string | null
          event_location: string | null
          event_start_date: string | null
          id: string | null
          image_url: string | null
          sources: Json | null
          tags: Json | null
          title: string | null
          topic: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          description?: string | null
          event_date_label?: string | null
          event_end_date?: string | null
          event_location?: string | null
          event_start_date?: string | null
          id?: string | null
          image_url?: string | null
          sources?: Json | null
          tags?: Json | null
          title?: string | null
          topic?: string | null
        }
        Update: {
          created_at?: string | null
          description?: string | null
          event_date_label?: string | null
          event_end_date?: string | null
          event_location?: string | null
          event_start_date?: string | null
          id?: string | null
          image_url?: string | null
          sources?: Json | null
          tags?: Json | null
          title?: string | null
          topic?: string | null
        }
        Relationships: []
      }
      ai_retry_stats: {
        Row: {
          agent_key: string | null
          avg_latency_ms: number | null
          hour_wib: string | null
          reason: string | null
          resolved_count: number | null
          total: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      ai_routing_audit: {
        Row: {
          agent_key: string | null
          escalated: boolean | null
          intent: string | null
          is_fallback: boolean | null
          message_id: string | null
          phone: string | null
          reply_body: string | null
          routing_confidence: number | null
          sent_at: string | null
          thread_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "whatsapp_messages_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_routing_intent_stats: {
        Row: {
          agent_key: string | null
          avg_confidence: number | null
          escalated_count: number | null
          fallback_count: number | null
          intent: string | null
          low_confidence_count: number | null
          total: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      ai_routing_review: {
        Row: {
          agent_key: string | null
          escalated: boolean | null
          intent: string | null
          is_fallback: boolean | null
          message_id: string | null
          phone: string | null
          reply_body: string | null
          routing_confidence: number | null
          sent_at: string | null
          thread_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "whatsapp_messages_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      wa_queue_stats: {
        Row: {
          avg_delay_ms: number | null
          avg_msgs_per_burst: number | null
          avg_total_response_ms: number | null
          failed: number | null
          hour_wib: string | null
          processing: number | null
          queued: number | null
          retrying: number | null
          sent: number | null
          total_bursts: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      wa_queue_stats_today: {
        Row: {
          avg_delay_ms: number | null
          hour_wib: string | null
          replied: number | null
          still_pending: number | null
          superseded: number | null
          total: number | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      _jsonb_bool: {
        Args: { p_default?: boolean; p_json: Json; p_key: string }
        Returns: boolean
      }
      _jsonb_date: { Args: { p_json: Json; p_key: string }; Returns: string }
      _jsonb_int: { Args: { p_json: Json; p_key: string }; Returns: number }
      _jsonb_text: { Args: { p_json: Json; p_key: string }; Returns: string }
      apply_payment_proof: {
        Args: {
          p_amount: number
          p_booking_id: string
          p_expected_paid: number
          p_kind: string
          p_message_id: string
          p_phone: string
          p_received: number
          p_reference: string
        }
        Returns: Json
      }
      apply_whatsapp_message_reaction: {
        Args: {
          p_at: string
          p_direction?: string
          p_emoji: string
          p_message_id: string
          p_reactor: string
        }
        Returns: boolean
      }
      apply_whatsapp_meta_status: {
        Args: {
          p_errors: Json
          p_message_id: string
          p_status: string
          p_ts: string
        }
        Returns: boolean
      }
      claim_payment_notice: {
        Args: { p_application_id: string; p_lease_seconds?: number }
        Returns: string
      }
      claim_payment_status_notice: {
        Args: {
          p_booking_id: string
          p_lease_seconds?: number
          p_notice_key: string
        }
        Returns: string
      }
      claim_queue_winner: {
        Args: {
          p_body: string
          p_delay_ms: number
          p_message_id: string
          p_phone: string
          p_thread_id: string
        }
        Returns: string
      }
      create_admin_booking_with_lock: {
        Args: {
          p_check_in: string
          p_check_out: string
          p_guest_name: string
          p_nightly_rate: number
          p_room_id: string
          p_status?: string
        }
        Returns: string
      }
      create_wa_correction_from_messages: {
        Args: {
          p_correct_agent?: string
          p_correct_intent?: string
          p_error_type?: string
          p_ideal_reply: string
          p_notes?: string
          p_severity?: string
          p_status?: string
          p_user_message_id: string
          p_wrong_reply_message_id: string
        }
        Returns: string
      }
      create_wa_correction_session_from_thread: {
        Args: {
          p_conversation_summary?: string
          p_corrected_transcript?: Json
          p_status?: string
          p_thread_id: string
          p_title?: string
        }
        Returns: string
      }
      delete_past_city_guide_events: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      enqueue_processing_job: {
        Args: { p_body: string; p_message_id: string; p_phone: string }
        Returns: string
      }
      enqueue_staff_push: { Args: { p_payload: Json }; Returns: undefined }
      finish_payment_notice: {
        Args: {
          p_application_id: string
          p_claim_token: string
          p_error?: string
          p_outcome: string
        }
        Returns: boolean
      }
      finish_payment_status_notice: {
        Args: {
          p_claim_token: string
          p_error?: string
          p_notice_key: string
          p_ok: boolean
        }
        Returns: boolean
      }
      generate_booking_reference: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_active_booking_state: { Args: { p_phone: string }; Returns: Json }
      get_autoreply_context: { Args: { p_phone: string }; Returns: Json }
      get_google_reviews_config: {
        Args: Record<PropertyKey, never>
        Returns: {
          custom_google_rating: number
          custom_google_reviews_checked_at: string
          custom_google_reviews_json: Json
          custom_google_reviews_total: number
          google_place_id: string
          google_places_api_key: string
          review_source_badges: Json
        }[]
      }
      get_guest_structured_memory: { Args: { p_phone: string }; Returns: Json }
      get_public_booking_invoice: { Args: { p_id: string }; Returns: Json }
      get_public_property: { Args: Record<PropertyKey, never>; Returns: Json }
      has_pgvector_extension: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_lid_identity: { Args: { p_raw: string }; Returns: boolean }
      is_newest_pending_for_phone: {
        Args: { p_phone: string; p_queue_id: string }
        Returns: boolean
      }
      is_public_wa_phone: { Args: { p_raw: string }; Returns: boolean }
      is_resolved_public_wa_phone: {
        Args: { p_identity: string }
        Returns: boolean
      }
      is_staff: { Args: { _user_id: string }; Returns: boolean }
      is_still_winner: { Args: { p_entry_id: string }; Returns: boolean }
      kick_wa_queue_drain: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      list_staff_push_tokens: {
        Args: { p_user_ids?: string[] }
        Returns: {
          token: string
        }[]
      }
      list_wa_correction_candidates: {
        Args: { p_limit?: number }
        Returns: {
          agent_key: string
          bot_sent_at: string
          bot_wrong_reply: string
          display_name: string
          intent: string
          phone: string
          thread_id: string
          tools_used: Json
          user_message: string
          user_message_id: string
          user_sent_at: string
          wrong_reply_message_id: string
        }[]
      }
      mark_queue_done: { Args: { p_entry_id: string }; Returns: undefined }
      match_bad_training_examples: {
        Args: {
          match_count?: number
          match_threshold?: number
          query_embedding: string
        }
        Returns: {
          bad_response: string
          correction: string
          id: string
          similarity: number
          user_message: string
        }[]
      }
      match_chatbot_training_examples: {
        Args: {
          match_count?: number
          match_threshold?: number
          query_embedding: string
        }
        Returns: {
          id: string
          ideal_assistant_response: string
          intent: string
          similarity: number
          stage: string
          user_message: string
        }[]
      }
      match_sop_chunks: {
        Args: {
          match_count: number
          match_threshold: number
          query_embedding: string
        }
        Returns: {
          content: string
          document_id: string
          id: string
          similarity: number
          source_url: string
        }[]
      }
      match_training_examples: {
        Args: {
          match_count?: number
          match_threshold?: number
          query_embedding: string
        }
        Returns: {
          effective_answer: string
          id: string
          similarity: number
          user_message: string
        }[]
      }
      match_wa_correction_examples: {
        Args: {
          match_count?: number
          match_threshold?: number
          query_embedding: string
        }
        Returns: {
          bad_response: string
          correct_agent: string
          correct_intent: string
          correction: string
          error_type: string
          id: string
          similarity: number
          user_message: string
        }[]
      }
      match_wa_correction_ideal_examples: {
        Args: {
          match_count?: number
          match_threshold?: number
          query_embedding: string
        }
        Returns: {
          id: string
          ideal_assistant_response: string
          intent: string
          similarity: number
          stage: string
          user_message: string
        }[]
      }
      match_wa_correction_session_examples: {
        Args: {
          match_count?: number
          match_threshold?: number
          query_embedding: string
        }
        Returns: {
          id: string
          ideal_assistant_response: string
          intent: string
          similarity: number
          stage: string
          user_message: string
        }[]
      }
      merge_wa_threads_to_canonical_phone: {
        Args: { p_canonical_phone: string }
        Returns: number
      }
      normalize_guest_booking_status: {
        Args: { p_value: string }
        Returns: string
      }
      normalize_guest_memory_topic: {
        Args: { p_value: string }
        Returns: string
      }
      normalize_guest_payment_status: {
        Args: { p_value: string }
        Returns: string
      }
      normalize_guest_phone_digits: { Args: { p: string }; Returns: string }
      normalize_payment_reference: { Args: { p: string }; Returns: string }
      normalize_phone_id: { Args: { p_raw: string }; Returns: string }
      normalize_wa_identity: { Args: { p_raw: string }; Returns: string }
      receive_whatsapp_message:
        | {
            Args: { p_body: string; p_name: string; p_phone: string }
            Returns: {
              is_duplicate: boolean
              message_id: string
            }[]
          }
        | {
            Args: {
              p_body: string
              p_name: string
              p_phone: string
              p_wpp_id?: string
            }
            Returns: {
              is_duplicate: boolean
              message_id: string
            }[]
          }
        | {
            Args: {
              p_body: string
              p_external_chat_id: string
              p_name: string
              p_phone: string
              p_wpp_id: string
            }
            Returns: string
          }
      register_device_token: {
        Args: { p_platform: string; p_token: string }
        Returns: undefined
      }
      resolve_wa_canonical_phone: {
        Args: { p_identity: string }
        Returns: string
      }
      room_type_availability: {
        Args: { p_check_in: string; p_check_out: string }
        Returns: {
          available: boolean
          room_type_id: string
        }[]
      }
      room_type_availability_detail: {
        Args: { p_check_in: string; p_check_out: string }
        Returns: {
          available: number
          room_type_id: string
          taken: number
          total: number
        }[]
      }
      save_message_metadata: {
        Args: { p_message_id: string; p_metadata: Json }
        Returns: undefined
      }
      save_outbound_whatsapp: {
        Args: {
          p_body: string
          p_metadata?: Json
          p_thread_id: string
          p_wpp_id?: string
        }
        Returns: string
      }
      strip_secret_json_keys: { Args: { input: Json }; Returns: Json }
      test_context_summary: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      unregister_device_token: { Args: { p_token: string }; Returns: undefined }
      update_booking_room_with_lock: {
        Args: {
          p_booking_id: string
          p_booking_room_id: string
          p_room_id: string
          p_status: string
        }
        Returns: undefined
      }
      update_booking_state: {
        Args: { p_context: Json; p_phone: string; p_state: string }
        Returns: undefined
      }
      update_conversation_topic: {
        Args: {
          p_last_entity: Json
          p_last_topic: string
          p_phone: string
          p_slots: Json
        }
        Returns: undefined
      }
      update_thread_autoreply_meta: {
        Args: { p_thread_id: string; p_tools_used: string[] }
        Returns: undefined
      }
      upsert_guest_structured_memory_from_summary: {
        Args: { p_phone: string; p_summary: Json; p_thread_id: string }
        Returns: Json
      }
      upsert_wa_identity_alias: {
        Args: {
          p_alias_type?: string
          p_alias_value: string
          p_canonical_phone: string
          p_display_name?: string
          p_metadata?: Json
          p_role?: string
          p_source?: string
        }
        Returns: string
      }
      wa_push_media_label: { Args: { p_hint: string }; Returns: string }
      wa_push_preview: {
        Args: { p_body: string; p_metadata?: Json }
        Returns: string
      }
      wa_queue_claim: {
        Args: { p_entry_id: string; p_worker_id: string }
        Returns: {
          attempt: number
          claimed: boolean
          last_message_body: string
          message_count: number
        }[]
      }
      wa_queue_claim_next: {
        Args: { p_worker_id: string }
        Returns: {
          attempt: number
          entry_id: string
          last_message_body: string
          message_count: number
          phone: string
          thread_id: string
        }[]
      }
      wa_queue_claim_retry: {
        Args: { p_entry_id: string; p_worker_id: string }
        Returns: {
          attempt: number
          claimed: boolean
          last_message_body: string
          message_count: number
        }[]
      }
      wa_queue_cleanup_zombies: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      wa_queue_complete: {
        Args: { p_entry_id: string; p_reply: string; p_worker_id: string }
        Returns: undefined
      }
      wa_queue_fail: {
        Args: { p_entry_id: string; p_error: string; p_worker_id: string }
        Returns: string
      }
      wa_queue_get_retrying: {
        Args: { p_phone: string }
        Returns: {
          attempt: number
          entry_id: string
        }[]
      }
      wa_queue_heartbeat: {
        Args: { p_entry_id: string; p_worker_id: string }
        Returns: boolean
      }
      wa_queue_upsert: {
        Args: {
          p_body: string
          p_delay_ms: number
          p_max_wait_ms: number
          p_message_id: string
          p_phone: string
          p_thread_id: string
        }
        Returns: {
          entry_id: string
          is_new_burst: boolean
          sleep_ms: number
        }[]
      }
    }
    Enums: {
      app_role: "admin" | "staff" | "manager"
      booking_source:
        | "direct"
        | "whatsapp"
        | "walk_in"
        | "website"
        | "manager_chat"
      booking_status:
        | "pending"
        | "confirmed"
        | "checked_in"
        | "checked_out"
        | "cancelled"
        | "expired"
      handoff_ticket_status:
        | "open"
        | "approved"
        | "adjusted"
        | "cancelled"
        | "resolved"
      message_direction: "in" | "out"
      payment_status: "unpaid" | "partial" | "paid"
      room_status: "clean" | "dirty" | "maintenance" | "out_of_order"
      suggestion_status: "new" | "accepted" | "dismissed"
      thread_status: "open" | "closed" | "snoozed"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "staff", "manager"],
      booking_source: [
        "direct",
        "whatsapp",
        "walk_in",
        "website",
        "manager_chat",
      ],
      booking_status: [
        "pending",
        "confirmed",
        "checked_in",
        "checked_out",
        "cancelled",
        "expired",
      ],
      handoff_ticket_status: [
        "open",
        "approved",
        "adjusted",
        "cancelled",
        "resolved",
      ],
      message_direction: ["in", "out"],
      payment_status: ["unpaid", "partial", "paid"],
      room_status: ["clean", "dirty", "maintenance", "out_of_order"],
      suggestion_status: ["new", "accepted", "dismissed"],
      thread_status: ["open", "closed", "snoozed"],
    },
  },
} as const
