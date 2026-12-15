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
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      beta_applications: {
        Row: {
          admin_note: string | null
          campaign: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          id: string
          invitation_id: string | null
          provider_id: string | null
          referral_code: string | null
          referred_by: string | null
          source: string
          spotlight_posted_at: string | null
          status: string
          submitted_at: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          admin_note?: string | null
          campaign?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          id?: string
          invitation_id?: string | null
          provider_id?: string | null
          referral_code?: string | null
          referred_by?: string | null
          source?: string
          spotlight_posted_at?: string | null
          status?: string
          submitted_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          admin_note?: string | null
          campaign?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          id?: string
          invitation_id?: string | null
          provider_id?: string | null
          referral_code?: string | null
          referred_by?: string | null
          source?: string
          spotlight_posted_at?: string | null
          status?: string
          submitted_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      beta_feedback: {
        Row: {
          area: string
          created_at: string
          id: string
          kind: string
          message: string
          page: string | null
          rating: number | null
          status: string
          user_id: string
        }
        Insert: {
          area?: string
          created_at?: string
          id?: string
          kind: string
          message: string
          page?: string | null
          rating?: number | null
          status?: string
          user_id?: string
        }
        Update: {
          area?: string
          created_at?: string
          id?: string
          kind?: string
          message?: string
          page?: string | null
          rating?: number | null
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      beta_invitations: {
        Row: {
          attempt_count: number
          claimed_at: string | null
          claimed_by: string | null
          clicked_at: string | null
          created_at: string
          delivery_status: string | null
          delivery_updated_at: string | null
          expires_at: string | null
          first_sent_at: string | null
          id: string
          last_attempt_at: string | null
          last_error: string | null
          last_sent_at: string | null
          opened_at: string | null
          reminder_attempted_at: string | null
          reminder_sent_at: string | null
          resend_email_id: string | null
          scheduled_for: string | null
          send_count: number
          status: string
          token_hash: string | null
          updated_at: string
          waitlist_id: string
        }
        Insert: {
          attempt_count?: number
          claimed_at?: string | null
          claimed_by?: string | null
          clicked_at?: string | null
          created_at?: string
          delivery_status?: string | null
          delivery_updated_at?: string | null
          expires_at?: string | null
          first_sent_at?: string | null
          id?: string
          last_attempt_at?: string | null
          last_error?: string | null
          last_sent_at?: string | null
          opened_at?: string | null
          reminder_attempted_at?: string | null
          reminder_sent_at?: string | null
          resend_email_id?: string | null
          scheduled_for?: string | null
          send_count?: number
          status?: string
          token_hash?: string | null
          updated_at?: string
          waitlist_id: string
        }
        Update: {
          attempt_count?: number
          claimed_at?: string | null
          claimed_by?: string | null
          clicked_at?: string | null
          created_at?: string
          delivery_status?: string | null
          delivery_updated_at?: string | null
          expires_at?: string | null
          first_sent_at?: string | null
          id?: string
          last_attempt_at?: string | null
          last_error?: string | null
          last_sent_at?: string | null
          opened_at?: string | null
          reminder_attempted_at?: string | null
          reminder_sent_at?: string | null
          resend_email_id?: string | null
          scheduled_for?: string | null
          send_count?: number
          status?: string
          token_hash?: string | null
          updated_at?: string
          waitlist_id?: string
        }
        Relationships: []
      }
      beta_program: {
        Row: {
          batch_size_limit: number
          capacity: number
          daily_send_limit: number
          id: number
          invite_expiry_days: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          batch_size_limit?: number
          capacity?: number
          daily_send_limit?: number
          id?: number
          invite_expiry_days?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          batch_size_limit?: number
          capacity?: number
          daily_send_limit?: number
          id?: number
          invite_expiry_days?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      indexnow_state: {
        Row: {
          fingerprint: string
          sent_at: string
          url: string
        }
        Insert: {
          fingerprint: string
          sent_at?: string
          url: string
        }
        Update: {
          fingerprint?: string
          sent_at?: string
          url?: string
        }
        Relationships: []
      }
      vendor_prospect_events: {
        Row: {
          action: string
          actor_user_id: string | null
          created_at: string
          from_stage: string | null
          id: number
          note: string | null
          prospect_id: string
          to_stage: string | null
        }
        Insert: {
          action: string
          actor_user_id?: string | null
          created_at?: string
          from_stage?: string | null
          id?: number
          note?: string | null
          prospect_id: string
          to_stage?: string | null
        }
        Update: {
          action?: string
          actor_user_id?: string | null
          created_at?: string
          from_stage?: string | null
          id?: number
          note?: string | null
          prospect_id?: string
          to_stage?: string | null
        }
        Relationships: []
      }
      vendor_prospects: {
        Row: {
          business_name: string
          business_name_normalized: string | null
          category: string | null
          consent_basis: string
          consent_note: string | null
          contacted_at: string | null
          created_at: string
          created_by: string | null
          do_not_contact: boolean
          do_not_contact_at: string | null
          do_not_contact_reason: string | null
          email: string | null
          email_normalized: string | null
          follow_up_count: number
          id: string
          instagram: string | null
          last_contacted_at: string | null
          lead_quality: string
          next_follow_up_at: string | null
          notes: string | null
          phone: string | null
          replied_at: string | null
          source_url: string | null
          stage: string
          suburb: string | null
          updated_at: string
          website: string | null
        }
        Insert: {
          business_name: string
          business_name_normalized?: string | null
          category?: string | null
          consent_basis?: string
          consent_note?: string | null
          contacted_at?: string | null
          created_at?: string
          created_by?: string | null
          do_not_contact?: boolean
          do_not_contact_at?: string | null
          do_not_contact_reason?: string | null
          email?: string | null
          email_normalized?: string | null
          follow_up_count?: number
          id?: string
          instagram?: string | null
          last_contacted_at?: string | null
          lead_quality?: string
          next_follow_up_at?: string | null
          notes?: string | null
          phone?: string | null
          replied_at?: string | null
          source_url?: string | null
          stage?: string
          suburb?: string | null
          updated_at?: string
          website?: string | null
        }
        Update: {
          business_name?: string
          business_name_normalized?: string | null
          category?: string | null
          consent_basis?: string
          consent_note?: string | null
          contacted_at?: string | null
          created_at?: string
          created_by?: string | null
          do_not_contact?: boolean
          do_not_contact_at?: string | null
          do_not_contact_reason?: string | null
          email?: string | null
          email_normalized?: string | null
          follow_up_count?: number
          id?: string
          instagram?: string | null
          last_contacted_at?: string | null
          lead_quality?: string
          next_follow_up_at?: string | null
          notes?: string | null
          phone?: string | null
          replied_at?: string | null
          source_url?: string | null
          stage?: string
          suburb?: string | null
          updated_at?: string
          website?: string | null
        }
        Relationships: []
      }
      vendor_waitlist: {
        Row: {
          business_name: string | null
          category: string | null
          consent_at: string | null
          consent_note: string | null
          created_at: string
          email: string
          email_normalized: string | null
          first_name: string | null
          id: string
          invite_consent: boolean
          instagram: string | null
          source: string
          suburb: string | null
          unsubscribe_token: string
          unsubscribed_at: string | null
          wants_help: boolean
          updated_at: string
        }
        Insert: {
          business_name?: string | null
          category?: string | null
          consent_at?: string | null
          consent_note?: string | null
          created_at?: string
          email: string
          email_normalized?: string | null
          first_name?: string | null
          id?: string
          invite_consent?: boolean
          instagram?: string | null
          source?: string
          suburb?: string | null
          unsubscribe_token?: string
          unsubscribed_at?: string | null
          wants_help?: boolean
          updated_at?: string
        }
        Update: {
          business_name?: string | null
          category?: string | null
          consent_at?: string | null
          consent_note?: string | null
          created_at?: string
          email?: string
          email_normalized?: string | null
          first_name?: string | null
          id?: string
          invite_consent?: boolean
          instagram?: string | null
          source?: string
          suburb?: string | null
          unsubscribe_token?: string
          unsubscribed_at?: string | null
          wants_help?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      account_deletion_requests: {
        Row: {
          admin_note: string | null
          completed_at: string | null
          id: string
          reason: string | null
          requested_at: string
          status: string
          user_id: string
        }
        Insert: {
          admin_note?: string | null
          completed_at?: string | null
          id?: string
          reason?: string | null
          requested_at?: string
          status?: string
          user_id: string
        }
        Update: {
          admin_note?: string | null
          completed_at?: string | null
          id?: string
          reason?: string | null
          requested_at?: string
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      listing_completion_reminders: {
        Row: {
          kind: string
          provider_id: string
          sent_at: string
        }
        Insert: {
          kind: string
          provider_id: string
          sent_at?: string
        }
        Update: {
          kind?: string
          provider_id?: string
          sent_at?: string
        }
        Relationships: []
      }
      listing_setup_requests: {
        Row: {
          admin_note: string | null
          created_at: string
          id: string
          photo_links: string | null
          photo_permission: boolean
          provider_id: string
          services: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          admin_note?: string | null
          created_at?: string
          id?: string
          photo_links?: string | null
          photo_permission: boolean
          provider_id: string
          services: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          admin_note?: string | null
          created_at?: string
          id?: string
          photo_links?: string | null
          photo_permission?: boolean
          provider_id?: string
          services?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      legal_consents: {
        Row: {
          context: string
          created_at: string
          document: string
          id: string
          status: string
          user_id: string
          version: string
        }
        Insert: {
          context: string
          created_at?: string
          document: string
          id?: string
          status: string
          user_id: string
          version: string
        }
        Update: {
          context?: string
          created_at?: string
          document?: string
          id?: string
          status?: string
          user_id?: string
          version?: string
        }
        Relationships: []
      }
      legal_document_versions: {
        Row: {
          document: string
          updated_at: string
          version: string
        }
        Insert: {
          document: string
          updated_at?: string
          version: string
        }
        Update: {
          document?: string
          updated_at?: string
          version?: string
        }
        Relationships: []
      }
      admin_audit_log: {
        Row: {
          action: string
          actor_user_id: string | null
          created_at: string
          id: number
          new_value: Json | null
          old_value: Json | null
          target_id: string
          target_table: string
        }
        Insert: {
          action: string
          actor_user_id?: string | null
          created_at?: string
          id?: never
          new_value?: Json | null
          old_value?: Json | null
          target_id: string
          target_table: string
        }
        Update: {
          action?: string
          actor_user_id?: string | null
          created_at?: string
          id?: never
          new_value?: Json | null
          old_value?: Json | null
          target_id?: string
          target_table?: string
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          key: string
          updated_at: string
          value: string
        }
        Insert: {
          key: string
          updated_at?: string
          value: string
        }
        Update: {
          key?: string
          updated_at?: string
          value?: string
        }
        Relationships: []
      }
      blocked_users: {
        Row: {
          blocked_email: string
          blocked_user_id: string | null
          blocker_email: string
          blocker_user_id: string | null
          created_at: string
          created_by: string | null
          id: string
          updated_at: string
        }
        Insert: {
          blocked_email: string
          blocked_user_id?: string | null
          blocker_email: string
          blocker_user_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          updated_at?: string
        }
        Update: {
          blocked_email?: string
          blocked_user_id?: string | null
          blocker_email?: string
          blocker_user_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      booking_dispute_messages: {
        Row: {
          author_role: string
          author_user_id: string
          body: string
          created_at: string
          dispute_id: string
          id: string
        }
        Insert: {
          author_role: string
          author_user_id: string
          body: string
          created_at?: string
          dispute_id: string
          id?: string
        }
        Update: {
          author_role?: string
          author_user_id?: string
          body?: string
          created_at?: string
          dispute_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_dispute_messages_dispute_id_fkey"
            columns: ["dispute_id"]
            isOneToOne: false
            referencedRelation: "booking_disputes"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_disputes: {
        Row: {
          booking_id: string
          created_at: string
          customer_user_id: string | null
          description: string
          desired_outcome: string | null
          id: string
          opened_by_role: string
          opened_by_user_id: string
          outcome: string | null
          reason: string
          resolution_note: string | null
          resolved_at: string | null
          resolved_by: string | null
          status: string
          updated_at: string
          vendor_user_id: string | null
        }
        Insert: {
          booking_id: string
          created_at?: string
          customer_user_id?: string | null
          description: string
          desired_outcome?: string | null
          id?: string
          opened_by_role: string
          opened_by_user_id: string
          outcome?: string | null
          reason: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          updated_at?: string
          vendor_user_id?: string | null
        }
        Update: {
          booking_id?: string
          created_at?: string
          customer_user_id?: string | null
          description?: string
          desired_outcome?: string | null
          id?: string
          opened_by_role?: string
          opened_by_user_id?: string
          outcome?: string | null
          reason?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          updated_at?: string
          vendor_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "booking_disputes_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_invites: {
        // token_hash is not readable by users (column grants).
        Row: {
          accepted_at: string | null
          booking_id: string
          created_at: string
          email: string | null
          expires_at: string
          id: string
          revoked_at: string | null
        }
        Insert: {
          accepted_at?: string | null
          booking_id: string
          created_at?: string
          email?: string | null
          expires_at?: string
          id?: string
          revoked_at?: string | null
        }
        Update: {
          accepted_at?: string | null
          booking_id?: string
          created_at?: string
          email?: string | null
          expires_at?: string
          id?: string
          revoked_at?: string | null
        }
        Relationships: []
      }
      booking_members: {
        Row: {
          booking_id: string
          created_at: string
          invited_by: string | null
          role: string
          user_id: string
        }
        Insert: {
          booking_id: string
          created_at?: string
          invited_by?: string | null
          role?: string
          user_id: string
        }
        Update: {
          booking_id?: string
          created_at?: string
          invited_by?: string | null
          role?: string
          user_id?: string
        }
        Relationships: []
      }
      bookings: {
        Row: {
          client_email: string | null
          client_label: string | null
          client_name: string | null
          client_user_id: string | null
          commission_percent: number | null
          created_at: string
          created_by: string | null
          duration_hours: number | null
          end_time: string | null
          escrow_status: string | null
          event_address: string | null
          event_date: string
          event_id: string | null
          event_time: string | null
          id: string
          notes: string | null
          provider_id: string
          provider_name: string | null
          provider_owner_email: string | null
          provider_owner_user_id: string | null
          review_prompt_sent: boolean | null
          service_type: string
          slot: unknown
          start_time: string | null
          status: string
          stripe_payment_intent_id: string | null
          stripe_session_id: string | null
          total_price: number | null
          updated_at: string
          vendor_response_deadline: string | null
        }
        Insert: {
          client_email?: string | null
          client_label?: string | null
          client_name?: string | null
          client_user_id?: string | null
          commission_percent?: number | null
          created_at?: string
          created_by?: string | null
          duration_hours?: number | null
          end_time?: string | null
          escrow_status?: string | null
          event_address?: string | null
          event_date: string
          event_id?: string | null
          event_time?: string | null
          id?: string
          notes?: string | null
          provider_id: string
          provider_name?: string | null
          provider_owner_email?: string | null
          provider_owner_user_id?: string | null
          review_prompt_sent?: boolean | null
          service_type: string
          slot?: unknown
          start_time?: string | null
          status: string
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          total_price?: number | null
          updated_at?: string
          vendor_response_deadline?: string | null
        }
        Update: {
          client_email?: string | null
          client_label?: string | null
          client_name?: string | null
          client_user_id?: string | null
          commission_percent?: number | null
          created_at?: string
          created_by?: string | null
          duration_hours?: number | null
          end_time?: string | null
          escrow_status?: string | null
          event_address?: string | null
          event_date?: string
          event_id?: string | null
          event_time?: string | null
          id?: string
          notes?: string | null
          provider_id?: string
          provider_name?: string | null
          provider_owner_email?: string | null
          provider_owner_user_id?: string | null
          review_prompt_sent?: boolean | null
          service_type?: string
          slot?: unknown
          start_time?: string | null
          status?: string
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          total_price?: number | null
          updated_at?: string
          vendor_response_deadline?: string | null
        }
        Relationships: []
      }
      bundle_booking_items: {
        Row: {
          amount: number
          bundle_booking_id: string
          component_price: number | null
          created_at: string
          created_by: string | null
          customer_email: string | null
          customer_user_id: string | null
          discount_share: number | null
          id: string
          package_id: string | null
          package_name: string | null
          payout_status: string | null
          platform_fee_share: number | null
          transfer_id: string | null
          transfer_status: string | null
          updated_at: string
          vendor_email: string
          vendor_id: string | null
          vendor_name: string | null
          vendor_payout_amount: number | null
          vendor_user_id: string | null
        }
        Insert: {
          amount: number
          bundle_booking_id: string
          component_price?: number | null
          created_at?: string
          created_by?: string | null
          customer_email?: string | null
          customer_user_id?: string | null
          discount_share?: number | null
          id?: string
          package_id?: string | null
          package_name?: string | null
          payout_status?: string | null
          platform_fee_share?: number | null
          transfer_id?: string | null
          transfer_status?: string | null
          updated_at?: string
          vendor_email: string
          vendor_id?: string | null
          vendor_name?: string | null
          vendor_payout_amount?: number | null
          vendor_user_id?: string | null
        }
        Update: {
          amount?: number
          bundle_booking_id?: string
          component_price?: number | null
          created_at?: string
          created_by?: string | null
          customer_email?: string | null
          customer_user_id?: string | null
          discount_share?: number | null
          id?: string
          package_id?: string | null
          package_name?: string | null
          payout_status?: string | null
          platform_fee_share?: number | null
          transfer_id?: string | null
          transfer_status?: string | null
          updated_at?: string
          vendor_email?: string
          vendor_id?: string | null
          vendor_name?: string | null
          vendor_payout_amount?: number | null
          vendor_user_id?: string | null
        }
        Relationships: []
      }
      bundle_bookings: {
        Row: {
          combined_package_id: string
          combined_package_name: string | null
          created_at: string
          created_by: string | null
          customer_email: string
          customer_name: string | null
          customer_user_id: string | null
          event_address: string | null
          event_date: string
          event_id: string | null
          event_time: string | null
          id: string
          notes: string | null
          payment_status: string | null
          platform_fee: number | null
          status: string
          stripe_charge_id: string | null
          stripe_session_id: string | null
          total_amount: number | null
          transfer_group: string | null
          updated_at: string
          vendor_count: number | null
          vendor_emails: string[] | null
          vendor_user_ids: string[]
        }
        Insert: {
          combined_package_id: string
          combined_package_name?: string | null
          created_at?: string
          created_by?: string | null
          customer_email: string
          customer_name?: string | null
          customer_user_id?: string | null
          event_address?: string | null
          event_date: string
          event_id?: string | null
          event_time?: string | null
          id?: string
          notes?: string | null
          payment_status?: string | null
          platform_fee?: number | null
          status: string
          stripe_charge_id?: string | null
          stripe_session_id?: string | null
          total_amount?: number | null
          transfer_group?: string | null
          updated_at?: string
          vendor_count?: number | null
          vendor_emails?: string[] | null
          vendor_user_ids?: string[]
        }
        Update: {
          combined_package_id?: string
          combined_package_name?: string | null
          created_at?: string
          created_by?: string | null
          customer_email?: string
          customer_name?: string | null
          customer_user_id?: string | null
          event_address?: string | null
          event_date?: string
          event_id?: string | null
          event_time?: string | null
          id?: string
          notes?: string | null
          payment_status?: string | null
          platform_fee?: number | null
          status?: string
          stripe_charge_id?: string | null
          stripe_session_id?: string | null
          total_amount?: number | null
          transfer_group?: string | null
          updated_at?: string
          vendor_count?: number | null
          vendor_emails?: string[] | null
          vendor_user_ids?: string[]
        }
        Relationships: []
      }
      calendar_feed_tokens: {
        Row: {
          created_at: string
          token: string
          user_id: string
        }
        Insert: {
          created_at?: string
          token: string
          user_id: string
        }
        Update: {
          created_at?: string
          token?: string
          user_id?: string
        }
        Relationships: []
      }
      combined_package_participants: {
        Row: {
          acceptance_status: string
          combined_package_id: string
          combined_package_name: string | null
          component_price: number | null
          created_at: string
          created_by: string | null
          id: string
          initiating_vendor_email: string | null
          initiating_vendor_user_id: string | null
          is_initiator: boolean | null
          package_id: string | null
          package_name: string | null
          proposed_by_email: string | null
          proposed_by_user_id: string | null
          updated_at: string
          vendor_email: string
          vendor_id: string | null
          vendor_name: string | null
          vendor_user_id: string | null
        }
        Insert: {
          acceptance_status: string
          combined_package_id: string
          combined_package_name?: string | null
          component_price?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          initiating_vendor_email?: string | null
          initiating_vendor_user_id?: string | null
          is_initiator?: boolean | null
          package_id?: string | null
          package_name?: string | null
          proposed_by_email?: string | null
          proposed_by_user_id?: string | null
          updated_at?: string
          vendor_email: string
          vendor_id?: string | null
          vendor_name?: string | null
          vendor_user_id?: string | null
        }
        Update: {
          acceptance_status?: string
          combined_package_id?: string
          combined_package_name?: string | null
          component_price?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          initiating_vendor_email?: string | null
          initiating_vendor_user_id?: string | null
          is_initiator?: boolean | null
          package_id?: string | null
          package_name?: string | null
          proposed_by_email?: string | null
          proposed_by_user_id?: string | null
          updated_at?: string
          vendor_email?: string
          vendor_id?: string | null
          vendor_name?: string | null
          vendor_user_id?: string | null
        }
        Relationships: []
      }
      combined_packages: {
        Row: {
          bundle_discount_amount: number | null
          category: string | null
          cover_image: string | null
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          initiating_vendor_email: string
          initiating_vendor_id: string
          initiating_vendor_name: string | null
          initiating_vendor_user_id: string | null
          name: string
          participant_count: number | null
          participant_emails: string[] | null
          participant_user_ids: string[]
          status: string
          total_price: number | null
          updated_at: string
        }
        Insert: {
          bundle_discount_amount?: number | null
          category?: string | null
          cover_image?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          initiating_vendor_email: string
          initiating_vendor_id: string
          initiating_vendor_name?: string | null
          initiating_vendor_user_id?: string | null
          name: string
          participant_count?: number | null
          participant_emails?: string[] | null
          participant_user_ids?: string[]
          status: string
          total_price?: number | null
          updated_at?: string
        }
        Update: {
          bundle_discount_amount?: number | null
          category?: string | null
          cover_image?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          initiating_vendor_email?: string
          initiating_vendor_id?: string
          initiating_vendor_name?: string | null
          initiating_vendor_user_id?: string | null
          name?: string
          participant_count?: number | null
          participant_emails?: string[] | null
          participant_user_ids?: string[]
          status?: string
          total_price?: number | null
          updated_at?: string
        }
        Relationships: []
      }
      consumed_step_up_tokens: {
        Row: {
          created_at: string
          created_by: string | null
          expires_at: string | null
          id: string
          jti: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          id?: string
          jti: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          id?: string
          jti?: string
          updated_at?: string
        }
        Relationships: []
      }
      error_alerts: {
        Row: {
          alert_day: string
          created_at: string
          fingerprint: string
        }
        Insert: {
          alert_day: string
          created_at?: string
          fingerprint: string
        }
        Update: {
          alert_day?: string
          created_at?: string
          fingerprint?: string
        }
        Relationships: []
      }
      error_events: {
        Row: {
          created_at: string
          digest: string | null
          fingerprint: string
          id: number
          message: string
          path: string | null
          route: string | null
          source: string
          stack: string | null
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          created_at?: string
          digest?: string | null
          fingerprint: string
          id?: never
          message: string
          path?: string | null
          route?: string | null
          source: string
          stack?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string
          digest?: string | null
          fingerprint?: string
          id?: never
          message?: string
          path?: string | null
          route?: string | null
          source?: string
          stack?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      event_applications: {
        Row: {
          booking_confirmed: boolean | null
          booking_id: string | null
          created_at: string
          created_by: string | null
          event_id: string | null
          id: string
          listing_id: string
          organiser_email: string | null
          organiser_user_id: string | null
          pitch: string | null
          quoted_amount: number
          service_type: string
          status: string
          updated_at: string
          vendor_email: string
          vendor_id: string
          vendor_name: string | null
          vendor_user_id: string | null
        }
        Insert: {
          booking_confirmed?: boolean | null
          booking_id?: string | null
          created_at?: string
          created_by?: string | null
          event_id?: string | null
          id?: string
          listing_id: string
          organiser_email?: string | null
          organiser_user_id?: string | null
          pitch?: string | null
          quoted_amount: number
          service_type: string
          status: string
          updated_at?: string
          vendor_email: string
          vendor_id: string
          vendor_name?: string | null
          vendor_user_id?: string | null
        }
        Update: {
          booking_confirmed?: boolean | null
          booking_id?: string | null
          created_at?: string
          created_by?: string | null
          event_id?: string | null
          id?: string
          listing_id?: string
          organiser_email?: string | null
          organiser_user_id?: string | null
          pitch?: string | null
          quoted_amount?: number
          service_type?: string
          status?: string
          updated_at?: string
          vendor_email?: string
          vendor_id?: string
          vendor_name?: string | null
          vendor_user_id?: string | null
        }
        Relationships: []
      }
      event_budget_items: {
        Row: {
          amount: number
          created_at: string
          event_id: string
          id: string
          label: string
          organiser_user_id: string
          paid: boolean
        }
        Insert: {
          amount: number
          created_at?: string
          event_id: string
          id?: string
          label: string
          organiser_user_id?: string
          paid?: boolean
        }
        Update: {
          amount?: number
          created_at?: string
          event_id?: string
          id?: string
          label?: string
          organiser_user_id?: string
          paid?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "event_budget_items_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      event_listings: {
        Row: {
          application_count: number | null
          budget_band: string | null
          budget_total: number | null
          created_at: string
          created_by: string | null
          event_date: string
          event_type: string
          expires_at: string | null
          guest_count: string | null
          id: string
          notes: string | null
          required_services: string[]
          source_event_id: string
          status: string
          suburb: string
          updated_at: string
        }
        Insert: {
          application_count?: number | null
          budget_band?: string | null
          budget_total?: number | null
          created_at?: string
          created_by?: string | null
          event_date: string
          event_type: string
          expires_at?: string | null
          guest_count?: string | null
          id?: string
          notes?: string | null
          required_services: string[]
          source_event_id: string
          status: string
          suburb: string
          updated_at?: string
        }
        Update: {
          application_count?: number | null
          budget_band?: string | null
          budget_total?: number | null
          created_at?: string
          created_by?: string | null
          event_date?: string
          event_type?: string
          expires_at?: string | null
          guest_count?: string | null
          id?: string
          notes?: string | null
          required_services?: string[]
          source_event_id?: string
          status?: string
          suburb?: string
          updated_at?: string
        }
        Relationships: []
      }
      event_tasks: {
        Row: {
          completed_at: string | null
          created_at: string
          created_by: string | null
          details: string | null
          dismissed: boolean
          done: boolean | null
          due_date: string | null
          due_time: string | null
          event_id: string
          id: string
          kind: string
          owner_email: string
          owner_user_id: string | null
          position: number
          template_key: string | null
          title: string
          updated_at: string
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          details?: string | null
          dismissed?: boolean
          done?: boolean | null
          due_date?: string | null
          due_time?: string | null
          event_id: string
          id?: string
          kind?: string
          owner_email: string
          owner_user_id?: string | null
          position?: number
          template_key?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          details?: string | null
          dismissed?: boolean
          done?: boolean | null
          due_date?: string | null
          due_time?: string | null
          event_id?: string
          id?: string
          kind?: string
          owner_email?: string
          owner_user_id?: string | null
          position?: number
          template_key?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      event_vendors: {
        Row: {
          created_at: string
          event_id: string
          id: string
          organiser_user_id: string
          provider_id: string
          service_type: string
        }
        Insert: {
          created_at?: string
          event_id: string
          id?: string
          organiser_user_id?: string
          provider_id: string
          service_type?: string
        }
        Update: {
          created_at?: string
          event_id?: string
          id?: string
          organiser_user_id?: string
          provider_id?: string
          service_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_vendors_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_vendors_provider_id_fkey"
            columns: ["provider_id"]
            isOneToOne: false
            referencedRelation: "service_providers"
            referencedColumns: ["id"]
          },
        ]
      }
      events: {
        Row: {
          budget_total: number
          category_budgets: Json
          created_at: string
          created_by: string | null
          end_time: string | null
          event_date: string
          event_type: string
          guest_count: string
          id: string
          latitude: number | null
          longitude: number | null
          name: string | null
          notes: string | null
          organiser_email: string
          organiser_user_id: string | null
          planner_dismissed: string[]
          required_services: string[]
          start_time: string | null
          status: string
          suburb: string
          updated_at: string
        }
        Insert: {
          budget_total: number
          category_budgets?: Json
          created_at?: string
          created_by?: string | null
          end_time?: string | null
          event_date: string
          event_type: string
          guest_count: string
          id?: string
          latitude?: number | null
          longitude?: number | null
          name?: string | null
          notes?: string | null
          organiser_email: string
          organiser_user_id?: string | null
          planner_dismissed?: string[]
          required_services: string[]
          start_time?: string | null
          status: string
          suburb: string
          updated_at?: string
        }
        Update: {
          budget_total?: number
          category_budgets?: Json
          created_at?: string
          created_by?: string | null
          end_time?: string | null
          event_date?: string
          event_type?: string
          guest_count?: string
          id?: string
          latitude?: number | null
          longitude?: number | null
          name?: string | null
          notes?: string | null
          organiser_email?: string
          organiser_user_id?: string | null
          planner_dismissed?: string[]
          required_services?: string[]
          start_time?: string | null
          status?: string
          suburb?: string
          updated_at?: string
        }
        Relationships: []
      }
      feedback: {
        Row: {
          area: string | null
          category: string | null
          created_at: string
          created_by: string | null
          device_info: string | null
          id: string
          message: string
          rating: number
          status: string | null
          updated_at: string
          user_email: string
          user_mode: string | null
          user_name: string | null
          would_recommend: boolean | null
        }
        Insert: {
          area?: string | null
          category?: string | null
          created_at?: string
          created_by?: string | null
          device_info?: string | null
          id?: string
          message: string
          rating: number
          status?: string | null
          updated_at?: string
          user_email: string
          user_mode?: string | null
          user_name?: string | null
          would_recommend?: boolean | null
        }
        Update: {
          area?: string | null
          category?: string | null
          created_at?: string
          created_by?: string | null
          device_info?: string | null
          id?: string
          message?: string
          rating?: number
          status?: string | null
          updated_at?: string
          user_email?: string
          user_mode?: string | null
          user_name?: string | null
          would_recommend?: boolean | null
        }
        Relationships: []
      }
      group_chat_messages: {
        Row: {
          attachment_file_uri: string | null
          attachment_thumbnail_uri: string | null
          attachment_type: string | null
          content: string
          created_at: string
          created_by: string | null
          id: string
          participant_emails: string[] | null
          participant_user_ids: string[]
          sender_email: string
          sender_name: string | null
          sender_user_id: string | null
          thread_id: string
          updated_at: string
        }
        Insert: {
          attachment_file_uri?: string | null
          attachment_thumbnail_uri?: string | null
          attachment_type?: string | null
          content: string
          created_at?: string
          created_by?: string | null
          id?: string
          participant_emails?: string[] | null
          participant_user_ids?: string[]
          sender_email: string
          sender_name?: string | null
          sender_user_id?: string | null
          thread_id: string
          updated_at?: string
        }
        Update: {
          attachment_file_uri?: string | null
          attachment_thumbnail_uri?: string | null
          attachment_type?: string | null
          content?: string
          created_at?: string
          created_by?: string | null
          id?: string
          participant_emails?: string[] | null
          participant_user_ids?: string[]
          sender_email?: string
          sender_name?: string | null
          sender_user_id?: string | null
          thread_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      group_chat_threads: {
        Row: {
          bundle_booking_id: string
          combined_package_id: string | null
          combined_package_name: string | null
          created_at: string
          created_by: string | null
          customer_email: string | null
          customer_name: string | null
          customer_user_id: string | null
          id: string
          participant_count: number | null
          participant_emails: string[]
          participant_user_ids: string[]
          updated_at: string
        }
        Insert: {
          bundle_booking_id: string
          combined_package_id?: string | null
          combined_package_name?: string | null
          created_at?: string
          created_by?: string | null
          customer_email?: string | null
          customer_name?: string | null
          customer_user_id?: string | null
          id?: string
          participant_count?: number | null
          participant_emails: string[]
          participant_user_ids?: string[]
          updated_at?: string
        }
        Update: {
          bundle_booking_id?: string
          combined_package_id?: string | null
          combined_package_name?: string | null
          created_at?: string
          created_by?: string | null
          customer_email?: string | null
          customer_name?: string | null
          customer_user_id?: string | null
          id?: string
          participant_count?: number | null
          participant_emails?: string[]
          participant_user_ids?: string[]
          updated_at?: string
        }
        Relationships: []
      }
      job_cards: {
        Row: {
          arrival_time: string | null
          booking_id: string
          confirmed_at: string | null
          created_at: string
          created_by: string | null
          delivered_at: string | null
          escrow_amount: number | null
          event_date: string
          event_id: string | null
          event_type: string | null
          id: string
          on_my_way: boolean | null
          on_my_way_at: string | null
          organiser_email: string | null
          organiser_name: string | null
          organiser_user_id: string | null
          peer_services: string[] | null
          provider_id: string | null
          provider_name: string | null
          service_type: string
          status: string
          suburb: string | null
          updated_at: string
          vendor_email: string
          vendor_user_id: string | null
          venue_address: string | null
        }
        Insert: {
          arrival_time?: string | null
          booking_id: string
          confirmed_at?: string | null
          created_at?: string
          created_by?: string | null
          delivered_at?: string | null
          escrow_amount?: number | null
          event_date: string
          event_id?: string | null
          event_type?: string | null
          id?: string
          on_my_way?: boolean | null
          on_my_way_at?: string | null
          organiser_email?: string | null
          organiser_name?: string | null
          organiser_user_id?: string | null
          peer_services?: string[] | null
          provider_id?: string | null
          provider_name?: string | null
          service_type: string
          status: string
          suburb?: string | null
          updated_at?: string
          vendor_email: string
          vendor_user_id?: string | null
          venue_address?: string | null
        }
        Update: {
          arrival_time?: string | null
          booking_id?: string
          confirmed_at?: string | null
          created_at?: string
          created_by?: string | null
          delivered_at?: string | null
          escrow_amount?: number | null
          event_date?: string
          event_id?: string | null
          event_type?: string | null
          id?: string
          on_my_way?: boolean | null
          on_my_way_at?: string | null
          organiser_email?: string | null
          organiser_name?: string | null
          organiser_user_id?: string | null
          peer_services?: string[] | null
          provider_id?: string | null
          provider_name?: string | null
          service_type?: string
          status?: string
          suburb?: string | null
          updated_at?: string
          vendor_email?: string
          vendor_user_id?: string | null
          venue_address?: string | null
        }
        Relationships: []
      }
      leakage_events: {
        Row: {
          booking_id: string | null
          category: string
          conversation_id: string | null
          created_at: string
          created_by: string | null
          delivered: boolean
          id: string
          original_snippet: string | null
          recipient_email: string | null
          recipient_user_id: string | null
          redacted_message: string | null
          sender_email: string | null
          sender_id: string
          sender_user_id: string | null
          updated_at: string
        }
        Insert: {
          booking_id?: string | null
          category: string
          conversation_id?: string | null
          created_at?: string
          created_by?: string | null
          delivered?: boolean
          id?: string
          original_snippet?: string | null
          recipient_email?: string | null
          recipient_user_id?: string | null
          redacted_message?: string | null
          sender_email?: string | null
          sender_id: string
          sender_user_id?: string | null
          updated_at?: string
        }
        Update: {
          booking_id?: string | null
          category?: string
          conversation_id?: string | null
          created_at?: string
          created_by?: string | null
          delivered?: boolean
          id?: string
          original_snippet?: string | null
          recipient_email?: string | null
          recipient_user_id?: string | null
          redacted_message?: string | null
          sender_email?: string | null
          sender_id?: string
          sender_user_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      match_runs: {
        Row: {
          created_at: string
          eligible: number
          event_date: string | null
          event_id: string
          excluded: number
          exclusion_counts: Json
          id: number
          run_date: string
          service: string
          suburb: string | null
          top_score: number | null
          unconfirmed: number
          updated_at: string
          widened: boolean
        }
        Insert: {
          created_at?: string
          eligible?: number
          event_date?: string | null
          event_id: string
          excluded?: number
          exclusion_counts?: Json
          id?: never
          run_date: string
          service: string
          suburb?: string | null
          top_score?: number | null
          unconfirmed?: number
          updated_at?: string
          widened?: boolean
        }
        Update: {
          created_at?: string
          eligible?: number
          event_date?: string | null
          event_id?: string
          excluded?: number
          exclusion_counts?: Json
          id?: never
          run_date?: string
          service?: string
          suburb?: string | null
          top_score?: number | null
          unconfirmed?: number
          updated_at?: string
          widened?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "match_runs_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          attachment_file_uri: string | null
          attachment_scan: string | null
          attachment_thumbnail_uri: string | null
          attachment_type: string | null
          booking_id: string | null
          content: string
          conversation_id: string
          created_at: string
          created_by: string | null
          customer_initiated: boolean | null
          id: string
          provider_id: string | null
          read: boolean | null
          recipient_email: string
          recipient_user_id: string | null
          sender_email: string
          sender_user_id: string | null
          updated_at: string
        }
        Insert: {
          attachment_file_uri?: string | null
          attachment_scan?: string | null
          attachment_thumbnail_uri?: string | null
          attachment_type?: string | null
          booking_id?: string | null
          content: string
          conversation_id: string
          created_at?: string
          created_by?: string | null
          customer_initiated?: boolean | null
          id?: string
          provider_id?: string | null
          read?: boolean | null
          recipient_email?: string
          recipient_user_id?: string | null
          sender_email: string
          sender_user_id?: string | null
          updated_at?: string
        }
        Update: {
          attachment_file_uri?: string | null
          attachment_scan?: string | null
          attachment_thumbnail_uri?: string | null
          attachment_type?: string | null
          booking_id?: string | null
          content?: string
          conversation_id?: string
          created_at?: string
          created_by?: string | null
          customer_initiated?: boolean | null
          id?: string
          provider_id?: string | null
          read?: boolean | null
          recipient_email?: string
          recipient_user_id?: string | null
          sender_email?: string
          sender_user_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      notification_preferences: {
        Row: {
          prefs: Json
          updated_at: string
          user_id: string
        }
        Insert: {
          prefs?: Json
          updated_at?: string
          user_id?: string
        }
        Update: {
          prefs?: Json
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      funnel_events: {
        Row: {
          campaign: string | null
          created_at: string
          detail: string | null
          event: string
          id: number
          source: string | null
          user_id: string | null
          visitor_id: string | null
        }
        Insert: {
          campaign?: string | null
          created_at?: string
          detail?: string | null
          event: string
          id?: number
          source?: string | null
          user_id?: string | null
          visitor_id?: string | null
        }
        Update: {
          campaign?: string | null
          created_at?: string
          detail?: string | null
          event?: string
          id?: number
          source?: string | null
          user_id?: string | null
          visitor_id?: string | null
        }
        Relationships: []
      }
      page_views: {
        Row: {
          campaign: string | null
          created_at: string
          id: number
          kind: string
          source: string | null
          user_id: string | null
          vendor_id: string | null
          visitor_id: string
        }
        Insert: {
          campaign?: string | null
          created_at?: string
          id?: never
          kind: string
          source?: string | null
          user_id?: string | null
          vendor_id?: string | null
          visitor_id: string
        }
        Update: {
          campaign?: string | null
          created_at?: string
          id?: never
          kind?: string
          source?: string | null
          user_id?: string | null
          vendor_id?: string | null
          visitor_id?: string
        }
        Relationships: []
      }
      payment_events: {
        Row: {
          actor_role: string
          actor_user_id: string | null
          created_at: string
          detail: Json
          event: string
          id: number
          milestone_id: string | null
          plan_id: string
        }
        Insert: {
          actor_role: string
          actor_user_id?: string | null
          created_at?: string
          detail?: Json
          event: string
          id?: never
          milestone_id?: string | null
          plan_id: string
        }
        Update: {
          actor_role?: string
          actor_user_id?: string | null
          created_at?: string
          detail?: Json
          event?: string
          id?: never
          milestone_id?: string | null
          plan_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_events_milestone_id_fkey"
            columns: ["milestone_id"]
            isOneToOne: false
            referencedRelation: "payment_milestones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_events_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "payment_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_credits: {
        Row: {
          amount_cents: number
          created_at: string
          id: string
          note: string | null
          plan_id: string | null
          reason: string
          referral_id: string | null
          user_id: string
        }
        Insert: {
          amount_cents: number
          created_at?: string
          id?: string
          note?: string | null
          plan_id?: string | null
          reason: string
          referral_id?: string | null
          user_id: string
        }
        Update: {
          amount_cents?: number
          created_at?: string
          id?: string
          note?: string | null
          plan_id?: string | null
          reason?: string
          referral_id?: string | null
          user_id?: string
        }
        Relationships: []
      }
      discount_codes: {
        Row: {
          active: boolean
          amount_cents: number | null
          code: string
          created_at: string
          created_by: string | null
          expires_at: string | null
          first_booking_only: boolean
          id: string
          kind: string
          max_redemptions: number | null
          min_total_cents: number
          note: string | null
          percent_bps: number | null
          starts_at: string | null
          updated_at: string
        }
        Insert: {
          active?: boolean
          amount_cents?: number | null
          code: string
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          first_booking_only?: boolean
          id?: string
          kind: string
          max_redemptions?: number | null
          min_total_cents?: number
          note?: string | null
          percent_bps?: number | null
          starts_at?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          amount_cents?: number | null
          code?: string
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          first_booking_only?: boolean
          id?: string
          kind?: string
          max_redemptions?: number | null
          min_total_cents?: number
          note?: string | null
          percent_bps?: number | null
          starts_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      referral_codes: {
        Row: {
          code: string
          created_at: string
          user_id: string
        }
        Insert: {
          code: string
          created_at?: string
          user_id: string
        }
        Update: {
          code?: string
          created_at?: string
          user_id?: string
        }
        Relationships: []
      }
      referrals: {
        Row: {
          created_at: string
          customer_rewarded_at: string | null
          id: string
          referee_user_id: string
          referrer_user_id: string
          vendor_rewarded_at: string | null
        }
        Insert: {
          created_at?: string
          customer_rewarded_at?: string | null
          id?: string
          referee_user_id: string
          referrer_user_id: string
          vendor_rewarded_at?: string | null
        }
        Update: {
          created_at?: string
          customer_rewarded_at?: string | null
          id?: string
          referee_user_id?: string
          referrer_user_id?: string
          vendor_rewarded_at?: string | null
        }
        Relationships: []
      }
      payment_milestones: {
        Row: {
          amount_cents: number
          approved_at: string | null
          charge_id: string | null
          checkout_session_id: string | null
          confirmed_via: string | null
          created_at: string
          customer_note: string | null
          deliverables: string | null
          description: string | null
          discount_cents: number
          discount_code_id: string | null
          discount_kind: string | null
          discount_reserved_until: string | null
          due_date: string | null
          evidence_paths: string[]
          funded_at: string | null
          funding_status: string
          id: string
          kind: string
          last_error: string | null
          name: string
          paid_out_at: string | null
          payment_intent_id: string | null
          payout_cents: number | null
          payout_status: string
          plan_id: string
          position: number
          refund_id: string | null
          refunded_cents: number
          reversed_cents: number
          submitted_at: string | null
          transfer_id: string | null
          updated_at: string
          vendor_topup_paid_at: string | null
          vendor_topup_status: string | null
          vendor_note: string | null
          webhook_confirmed_at: string | null
          work_status: string
        }
        Insert: {
          amount_cents: number
          approved_at?: string | null
          charge_id?: string | null
          checkout_session_id?: string | null
          confirmed_via?: string | null
          created_at?: string
          customer_note?: string | null
          deliverables?: string | null
          description?: string | null
          discount_cents?: number
          discount_code_id?: string | null
          discount_kind?: string | null
          discount_reserved_until?: string | null
          due_date?: string | null
          evidence_paths?: string[]
          funded_at?: string | null
          funding_status?: string
          id?: string
          kind: string
          last_error?: string | null
          name: string
          paid_out_at?: string | null
          payment_intent_id?: string | null
          payout_cents?: number | null
          payout_status?: string
          plan_id: string
          position: number
          refund_id?: string | null
          refunded_cents?: number
          reversed_cents?: number
          submitted_at?: string | null
          transfer_id?: string | null
          updated_at?: string
          vendor_topup_paid_at?: string | null
          vendor_topup_status?: string | null
          vendor_note?: string | null
          webhook_confirmed_at?: string | null
          work_status?: string
        }
        Update: {
          amount_cents?: number
          approved_at?: string | null
          charge_id?: string | null
          checkout_session_id?: string | null
          confirmed_via?: string | null
          created_at?: string
          customer_note?: string | null
          deliverables?: string | null
          description?: string | null
          discount_cents?: number
          discount_code_id?: string | null
          discount_kind?: string | null
          discount_reserved_until?: string | null
          due_date?: string | null
          evidence_paths?: string[]
          funded_at?: string | null
          funding_status?: string
          id?: string
          kind?: string
          last_error?: string | null
          name?: string
          paid_out_at?: string | null
          payment_intent_id?: string | null
          payout_cents?: number | null
          payout_status?: string
          plan_id?: string
          position?: number
          refund_id?: string | null
          refunded_cents?: number
          reversed_cents?: number
          submitted_at?: string | null
          transfer_id?: string | null
          updated_at?: string
          vendor_topup_paid_at?: string | null
          vendor_topup_status?: string | null
          vendor_note?: string | null
          webhook_confirmed_at?: string | null
          work_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_milestones_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "payment_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_plans: {
        Row: {
          booking_id: string
          change_note: string | null
          commission_bps: number
          created_at: string
          currency: string
          customer_agreed_at: string | null
          customer_user_id: string
          id: string
          plan_type: string
          status: string
          total_cents: number
          transfer_group: string
          updated_at: string
          vendor_agreed_at: string | null
          vendor_user_id: string
        }
        Insert: {
          booking_id: string
          change_note?: string | null
          commission_bps?: number
          created_at?: string
          currency?: string
          customer_agreed_at?: string | null
          customer_user_id: string
          id?: string
          plan_type: string
          status?: string
          total_cents: number
          transfer_group?: string
          updated_at?: string
          vendor_agreed_at?: string | null
          vendor_user_id: string
        }
        Update: {
          booking_id?: string
          change_note?: string | null
          commission_bps?: number
          created_at?: string
          currency?: string
          customer_agreed_at?: string | null
          customer_user_id?: string
          id?: string
          plan_type?: string
          status?: string
          total_cents?: number
          transfer_group?: string
          updated_at?: string
          vendor_agreed_at?: string | null
          vendor_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_plans_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      planner_events: {
        Row: {
          created_at: string
          detail: string | null
          event: string
          event_id: string | null
          id: number
          user_id: string | null
          visitor_id: string | null
        }
        Insert: {
          created_at?: string
          detail?: string | null
          event: string
          event_id?: string | null
          id?: number
          user_id?: string | null
          visitor_id?: string | null
        }
        Update: {
          created_at?: string
          detail?: string | null
          event?: string
          event_id?: string | null
          id?: number
          user_id?: string | null
          visitor_id?: string | null
        }
        Relationships: []
      }
      portfolio_items: {
        Row: {
          caption: string | null
          created_at: string
          created_by: string | null
          event_type_tag: string | null
          id: string
          media_type: string
          media_url: string
          owner_email: string
          owner_user_id: string | null
          provider_id: string
          sort_order: number | null
          thumbnail_url: string | null
          updated_at: string
        }
        Insert: {
          caption?: string | null
          created_at?: string
          created_by?: string | null
          event_type_tag?: string | null
          id?: string
          media_type: string
          media_url: string
          owner_email: string
          owner_user_id?: string | null
          provider_id: string
          sort_order?: number | null
          thumbnail_url?: string | null
          updated_at?: string
        }
        Update: {
          caption?: string | null
          created_at?: string
          created_by?: string | null
          event_type_tag?: string | null
          id?: string
          media_type?: string
          media_url?: string
          owner_email?: string
          owner_user_id?: string | null
          provider_id?: string
          sort_order?: number | null
          thumbnail_url?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "portfolio_items_provider_id_service_providers_id_fk"
            columns: ["provider_id"]
            isOneToOne: false
            referencedRelation: "service_providers"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          p256dh: string
          user_agent: string | null
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          p256dh: string
          user_agent?: string | null
          user_id?: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          p256dh?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      quote_requests: {
        Row: {
          booking_id: string | null
          budget_range: string
          campaign: string | null
          call_time_window: string | null
          cancellation_terms: string | null
          client_email: string
          client_name: string | null
          client_reminder_sent_at: string | null
          client_user_id: string | null
          coverage_hours: number | null
          created_at: string
          created_by: string | null
          delivery_days: number | null
          deposit_cents: number | null
          details: string | null
          estimated_guests: number
          estimated_hours: number | null
          event_date: string
          event_id: string | null
          event_type: string | null
          expires_at: string | null
          expiry_notice_sent_at: string | null
          id: string
          inclusions: string[]
          location: string
          match_reason: string | null
          match_score: number | null
          origin: string | null
          quoted_amount: number | null
          request_call: boolean | null
          responded_at: string | null
          service_description: string | null
          service_type: string | null
          share_source: string | null
          source: string | null
          status: string
          stripe_session_id: string | null
          travel_fee_cents: number | null
          updated_at: string
          vendor_email: string
          vendor_id: string
          vendor_name: string | null
          vendor_note: string | null
          vendor_reminder_sent_at: string | null
          vendor_user_id: string | null
        }
        Insert: {
          booking_id?: string | null
          budget_range: string
          campaign?: string | null
          call_time_window?: string | null
          cancellation_terms?: string | null
          client_email: string
          client_name?: string | null
          client_reminder_sent_at?: string | null
          client_user_id?: string | null
          coverage_hours?: number | null
          created_at?: string
          created_by?: string | null
          delivery_days?: number | null
          deposit_cents?: number | null
          details?: string | null
          estimated_guests: number
          estimated_hours?: number | null
          event_date: string
          event_id?: string | null
          event_type?: string | null
          expires_at?: string | null
          expiry_notice_sent_at?: string | null
          id?: string
          inclusions?: string[]
          location: string
          match_reason?: string | null
          match_score?: number | null
          origin?: string | null
          quoted_amount?: number | null
          request_call?: boolean | null
          responded_at?: string | null
          service_description?: string | null
          service_type?: string | null
          share_source?: string | null
          source?: string | null
          status: string
          stripe_session_id?: string | null
          travel_fee_cents?: number | null
          updated_at?: string
          vendor_email?: string
          vendor_id: string
          vendor_name?: string | null
          vendor_note?: string | null
          vendor_reminder_sent_at?: string | null
          vendor_user_id?: string | null
        }
        Update: {
          booking_id?: string | null
          budget_range?: string
          campaign?: string | null
          call_time_window?: string | null
          cancellation_terms?: string | null
          client_email?: string
          client_name?: string | null
          client_reminder_sent_at?: string | null
          client_user_id?: string | null
          coverage_hours?: number | null
          created_at?: string
          created_by?: string | null
          delivery_days?: number | null
          deposit_cents?: number | null
          details?: string | null
          estimated_guests?: number
          estimated_hours?: number | null
          event_date?: string
          event_id?: string | null
          event_type?: string | null
          expires_at?: string | null
          expiry_notice_sent_at?: string | null
          id?: string
          inclusions?: string[]
          location?: string
          match_reason?: string | null
          match_score?: number | null
          origin?: string | null
          quoted_amount?: number | null
          request_call?: boolean | null
          responded_at?: string | null
          service_description?: string | null
          service_type?: string | null
          share_source?: string | null
          source?: string | null
          status?: string
          stripe_session_id?: string | null
          travel_fee_cents?: number | null
          updated_at?: string
          vendor_email?: string
          vendor_id?: string
          vendor_name?: string | null
          vendor_note?: string | null
          vendor_reminder_sent_at?: string | null
          vendor_user_id?: string | null
        }
        Relationships: []
      }
      rate_limit_buckets: {
        Row: {
          bucket_key: string
          created_at: string
          created_by: string | null
          id: string
          timestamps: number[] | null
          updated_at: string
        }
        Insert: {
          bucket_key: string
          created_at?: string
          created_by?: string | null
          id?: string
          timestamps?: number[] | null
          updated_at?: string
        }
        Update: {
          bucket_key?: string
          created_at?: string
          created_by?: string | null
          id?: string
          timestamps?: number[] | null
          updated_at?: string
        }
        Relationships: []
      }
      reports: {
        Row: {
          admin_notes: string | null
          content_id: string | null
          content_type: string
          created_at: string
          created_by: string | null
          details: string | null
          id: string
          reason: string
          reported_email: string | null
          reported_user_id: string | null
          reporter_email: string
          reporter_user_id: string | null
          status: string | null
          updated_at: string
        }
        Insert: {
          admin_notes?: string | null
          content_id?: string | null
          content_type: string
          created_at?: string
          created_by?: string | null
          details?: string | null
          id?: string
          reason: string
          reported_email?: string | null
          reported_user_id?: string | null
          reporter_email: string
          reporter_user_id?: string | null
          status?: string | null
          updated_at?: string
        }
        Update: {
          admin_notes?: string | null
          content_id?: string | null
          content_type?: string
          created_at?: string
          created_by?: string | null
          details?: string | null
          id?: string
          reason?: string
          reported_email?: string | null
          reported_user_id?: string | null
          reporter_email?: string
          reporter_user_id?: string | null
          status?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      review_drafts: {
        Row: {
          comment: string | null
          created_at: string
          event_type: string | null
          id: string
          provider_id: string
          rating: number | null
          share_source: string | null
          used_at: string | null
        }
        Insert: {
          comment?: string | null
          created_at?: string
          event_type?: string | null
          id?: string
          provider_id: string
          rating?: number | null
          share_source?: string | null
          used_at?: string | null
        }
        Update: {
          comment?: string | null
          created_at?: string
          event_type?: string | null
          id?: string
          provider_id?: string
          rating?: number | null
          share_source?: string | null
          used_at?: string | null
        }
        Relationships: []
      }
      reviews: {
        Row: {
          booking_id: string | null
          comment: string | null
          created_at: string
          created_by: string | null
          description: string | null
          event_type: string | null
          hidden_at: string | null
          hidden_reason: string | null
          id: string
          provider_id: string
          rating: number
          reviewer_email: string
          reviewer_name: string | null
          reviewer_user_id: string | null
          share_source: string | null
          source: string
          updated_at: string
        }
        Insert: {
          booking_id?: string | null
          comment?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          event_type?: string | null
          hidden_at?: string | null
          hidden_reason?: string | null
          id?: string
          provider_id: string
          rating: number
          reviewer_email: string
          reviewer_name?: string | null
          reviewer_user_id?: string | null
          share_source?: string | null
          source?: string
          updated_at?: string
        }
        Update: {
          booking_id?: string | null
          comment?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          event_type?: string | null
          hidden_at?: string | null
          hidden_reason?: string | null
          id?: string
          provider_id?: string
          rating?: number
          reviewer_email?: string
          reviewer_name?: string | null
          reviewer_user_id?: string | null
          share_source?: string | null
          source?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reviews_provider_id_service_providers_id_fk"
            columns: ["provider_id"]
            isOneToOne: false
            referencedRelation: "service_providers"
            referencedColumns: ["id"]
          },
        ]
      }
      risk_reviews: {
        Row: {
          note: string
          reviewed_at: string
          reviewed_by: string
          user_id: string
        }
        Insert: {
          note: string
          reviewed_at?: string
          reviewed_by: string
          user_id: string
        }
        Update: {
          note?: string
          reviewed_at?: string
          reviewed_by?: string
          user_id?: string
        }
        Relationships: []
      }
      share_funnel_events: {
        Row: {
          created_at: string
          detail: string | null
          event: string
          id: number
          source: string
          user_id: string | null
          vendor_id: string | null
        }
        Insert: {
          created_at?: string
          detail?: string | null
          event: string
          id?: number
          source: string
          user_id?: string | null
          vendor_id?: string | null
        }
        Update: {
          created_at?: string
          detail?: string | null
          event?: string
          id?: number
          source?: string
          user_id?: string | null
          vendor_id?: string | null
        }
        Relationships: []
      }
      service_providers: {
        Row: {
          abn: string | null
          acceptance_rate: number | null
          availability_confirmed_at: string | null
          available: boolean | null
          avatar_url: string | null
          avg_response_hours: number | null
          base_price: number | null
          bio: string | null
          cancellation_policy: string | null
          city: string | null
          contact_name: string | null
          created_at: string
          created_by: string | null
          description: string | null
          equipment_list: string[] | null
          event_types: string[] | null
          experience_years: number | null
          founding_vendor: boolean | null
          free_travel_km: number
          gst_registered: boolean
          hourly_rate: number | null
          id: string
          is_demo: boolean
          languages: string[] | null
          latitude: number | null
          locations_serviced: string[] | null
          longitude: number | null
          min_booking_hours: number | null
          name: string
          owner_email: string | null
          owner_user_id: string | null
          packages: Json | null
          phone: string | null
          portfolio_urls: string[] | null
          postcode: string | null
          pricing_model: string
          price_display: string | null
          price_from: number | null
          public_range_max: number | null
          public_range_min: number | null
          quote_needs: string | null
          quote_reply_hours: number | null
          quote_services: string[] | null
          pricing_options: string[] | null
          rating: number | null
          rating_sum: number | null
          review_count: number | null
          service_address: string | null
          service_radius_km: number | null
          service_type: string
          social_link: string | null
          status: string | null
          travel_fee_cents_per_km: number
          travels_regional: boolean
          unavailable_dates: string[] | null
          unit_number: string | null
          updated_at: string
          verified: boolean | null
          weekly_unavailable_days: number[] | null
        }
        Insert: {
          abn?: string | null
          acceptance_rate?: number | null
          availability_confirmed_at?: string | null
          available?: boolean | null
          avatar_url?: string | null
          avg_response_hours?: number | null
          base_price?: number | null
          bio?: string | null
          cancellation_policy?: string | null
          city?: string | null
          contact_name?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          equipment_list?: string[] | null
          event_types?: string[] | null
          experience_years?: number | null
          founding_vendor?: boolean | null
          free_travel_km?: number
          gst_registered?: boolean
          hourly_rate?: number | null
          id?: string
          is_demo?: boolean
          languages?: string[] | null
          latitude?: number | null
          locations_serviced?: string[] | null
          longitude?: number | null
          min_booking_hours?: number | null
          name: string
          owner_email?: string | null
          owner_user_id?: string | null
          packages?: Json | null
          phone?: string | null
          portfolio_urls?: string[] | null
          postcode?: string | null
          pricing_model?: string
          price_display?: string | null
          price_from?: number | null
          public_range_max?: number | null
          public_range_min?: number | null
          quote_needs?: string | null
          quote_reply_hours?: number | null
          quote_services?: string[] | null
          pricing_options?: string[] | null
          rating?: number | null
          rating_sum?: number | null
          review_count?: number | null
          service_address?: string | null
          service_radius_km?: number | null
          service_type: string
          social_link?: string | null
          status?: string | null
          travel_fee_cents_per_km?: number
          travels_regional?: boolean
          unavailable_dates?: string[] | null
          unit_number?: string | null
          updated_at?: string
          verified?: boolean | null
          weekly_unavailable_days?: number[] | null
        }
        Update: {
          abn?: string | null
          acceptance_rate?: number | null
          availability_confirmed_at?: string | null
          available?: boolean | null
          avatar_url?: string | null
          avg_response_hours?: number | null
          base_price?: number | null
          bio?: string | null
          cancellation_policy?: string | null
          city?: string | null
          contact_name?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          equipment_list?: string[] | null
          event_types?: string[] | null
          experience_years?: number | null
          founding_vendor?: boolean | null
          free_travel_km?: number
          gst_registered?: boolean
          hourly_rate?: number | null
          id?: string
          is_demo?: boolean
          languages?: string[] | null
          latitude?: number | null
          locations_serviced?: string[] | null
          longitude?: number | null
          min_booking_hours?: number | null
          name?: string
          owner_email?: string | null
          owner_user_id?: string | null
          packages?: Json | null
          phone?: string | null
          portfolio_urls?: string[] | null
          postcode?: string | null
          pricing_model?: string
          price_display?: string | null
          price_from?: number | null
          public_range_max?: number | null
          public_range_min?: number | null
          quote_needs?: string | null
          quote_reply_hours?: number | null
          quote_services?: string[] | null
          pricing_options?: string[] | null
          rating?: number | null
          rating_sum?: number | null
          review_count?: number | null
          service_address?: string | null
          service_radius_km?: number | null
          service_type?: string
          social_link?: string | null
          status?: string | null
          travel_fee_cents_per_km?: number
          travels_regional?: boolean
          unavailable_dates?: string[] | null
          unit_number?: string | null
          updated_at?: string
          verified?: boolean | null
          weekly_unavailable_days?: number[] | null
        }
        Relationships: []
      }
      stage_checklist_items: {
        Row: {
          created_at: string
          created_by: string | null
          done_at: string | null
          done_by_email: string | null
          done_by_user_id: string | null
          id: string
          job_card_id: string
          label: string
          order: number | null
          organiser_email: string
          organiser_user_id: string | null
          owner_role: string
          status: string
          updated_at: string
          vendor_email: string
          vendor_user_id: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          done_at?: string | null
          done_by_email?: string | null
          done_by_user_id?: string | null
          id?: string
          job_card_id: string
          label: string
          order?: number | null
          organiser_email?: string
          organiser_user_id?: string | null
          owner_role: string
          status: string
          updated_at?: string
          vendor_email?: string
          vendor_user_id?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          done_at?: string | null
          done_by_email?: string | null
          done_by_user_id?: string | null
          id?: string
          job_card_id?: string
          label?: string
          order?: number | null
          organiser_email?: string
          organiser_user_id?: string | null
          owner_role?: string
          status?: string
          updated_at?: string
          vendor_email?: string
          vendor_user_id?: string | null
        }
        Relationships: []
      }
      stripe_accounts: {
        Row: {
          account_id: string
          created_at: string
          details_submitted: boolean
          disabled_reason: string | null
          payouts_enabled: boolean
          requirements_due: string[]
          transfers_active: boolean
          updated_at: string
          user_id: string
        }
        Insert: {
          account_id: string
          created_at?: string
          details_submitted?: boolean
          disabled_reason?: string | null
          payouts_enabled?: boolean
          requirements_due?: string[]
          transfers_active?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          details_submitted?: boolean
          disabled_reason?: string | null
          payouts_enabled?: boolean
          requirements_due?: string[]
          transfers_active?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      stripe_customers: {
        Row: {
          created_at: string
          customer_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          customer_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          customer_id?: string
          user_id?: string
        }
        Relationships: []
      }
      stripe_webhook_rejections: {
        Row: {
          body_bytes: number
          id: number
          reason: string
          received_at: string
          signature_present: boolean
          user_agent: string | null
        }
        Insert: {
          body_bytes?: number
          id?: never
          reason: string
          received_at?: string
          signature_present: boolean
          user_agent?: string | null
        }
        Update: {
          body_bytes?: number
          id?: never
          reason?: string
          received_at?: string
          signature_present?: boolean
          user_agent?: string | null
        }
        Relationships: []
      }
      stripe_webhook_events: {
        Row: {
          error: string | null
          event_id: string
          processed_at: string | null
          received_at: string
          type: string
        }
        Insert: {
          error?: string | null
          event_id: string
          processed_at?: string | null
          received_at?: string
          type: string
        }
        Update: {
          error?: string | null
          event_id?: string
          processed_at?: string | null
          received_at?: string
          type?: string
        }
        Relationships: []
      }
      users: {
        Row: {
          avatar_url: string | null
          created_at: string
          created_by: string | null
          email: string
          id: string
          mode: string | null
          phone: string | null
          preferred_event_types: string[] | null
          role: string | null
          saved_providers: string[] | null
          terms_accepted_at: string | null
          terms_version: string | null
          updated_at: string
          vendor_agreement_accepted_at: string | null
          vendor_agreement_version: string | null
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          created_by?: string | null
          email: string
          id?: string
          mode?: string | null
          phone?: string | null
          preferred_event_types?: string[] | null
          role?: string | null
          saved_providers?: string[] | null
          terms_accepted_at?: string | null
          terms_version?: string | null
          updated_at?: string
          vendor_agreement_accepted_at?: string | null
          vendor_agreement_version?: string | null
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          created_by?: string | null
          email?: string
          id?: string
          mode?: string | null
          phone?: string | null
          preferred_event_types?: string[] | null
          role?: string | null
          saved_providers?: string[] | null
          terms_accepted_at?: string | null
          terms_version?: string | null
          updated_at?: string
          vendor_agreement_accepted_at?: string | null
          vendor_agreement_version?: string | null
        }
        Relationships: []
      }
      vendor_onboarding_reminders: {
        Row: {
          kind: string
          sent_at: string
          user_id: string
        }
        Insert: {
          kind: string
          sent_at?: string
          user_id: string
        }
        Update: {
          kind?: string
          sent_at?: string
          user_id?: string
        }
        Relationships: []
      }
      vendor_packages: {
        Row: {
          active: boolean
          created_at: string
          delivery_days: number | null
          deposit_percent: number | null
          description: string | null
          extra_hour_cents: number | null
          id: string
          included_hours: number | null
          inclusions: string[]
          name: string
          price_cents: number
          provider_id: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          delivery_days?: number | null
          deposit_percent?: number | null
          description?: string | null
          extra_hour_cents?: number | null
          id?: string
          included_hours?: number | null
          inclusions?: string[]
          name: string
          price_cents: number
          provider_id: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          delivery_days?: number | null
          deposit_percent?: number | null
          description?: string | null
          extra_hour_cents?: number | null
          id?: string
          included_hours?: number | null
          inclusions?: string[]
          name?: string
          price_cents?: number
          provider_id?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_packages_provider_id_fkey"
            columns: ["provider_id"]
            isOneToOne: false
            referencedRelation: "service_providers"
            referencedColumns: ["id"]
          },
        ]
      }
      vendor_payout_details: {
        Row: {
          abn: string | null
          bank_account: string | null
          bank_bsb: string | null
          bank_name: string | null
          created_at: string
          created_by: string | null
          document_url: string | null
          id: string
          owner_email: string
          provider_id: string
          stripe_account_id: string | null
          stripe_payouts_enabled: boolean | null
          updated_at: string
        }
        Insert: {
          abn?: string | null
          bank_account?: string | null
          bank_bsb?: string | null
          bank_name?: string | null
          created_at?: string
          created_by?: string | null
          document_url?: string | null
          id?: string
          owner_email: string
          provider_id: string
          stripe_account_id?: string | null
          stripe_payouts_enabled?: boolean | null
          updated_at?: string
        }
        Update: {
          abn?: string | null
          bank_account?: string | null
          bank_bsb?: string | null
          bank_name?: string | null
          created_at?: string
          created_by?: string | null
          document_url?: string | null
          id?: string
          owner_email?: string
          provider_id?: string
          stripe_account_id?: string | null
          stripe_payouts_enabled?: boolean | null
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      // Booking connections (20261223090000_booking_connections).
      accept_booking_invite: { Args: { p_token: string }; Returns: string }
      booking_people: {
        Args: { p_booking_id: string }
        Returns: {
          avatar_url: string | null
          is_me: boolean
          joined_at: string
          name: string
          /** 'customer' | 'member' */
          role: string
          user_id: string
        }[]
      }
      booking_role: { Args: { p_booking_id: string }; Returns: string | null }
      member_booking: {
        Args: { p_booking_id: string }
        Returns: {
          id: string
          provider_id: string
          provider_name: string | null
          service_type: string
          event_date: string
          event_time: string | null
          event_address: string | null
          status: string
          client_user_id: string | null
        }[]
      }
      create_booking_invite: {
        Args: { p_booking_id: string; p_email?: string | null }
        Returns: { expires_at: string; invite_id: string; token: string }[]
      }
      my_connections: {
        Args: never
        Returns: {
          avatar_url: string | null
          bookings: Json
          name: string
          user_id: string
        }[]
      }
      preview_booking_invite: {
        Args: { p_token: string }
        Returns: {
          booking_id: string | null
          event_date: string | null
          invited_by_name: string | null
          provider_name: string | null
          service_type: string | null
          status: string
        }[]
      }
      remove_booking_member: {
        Args: { p_booking_id: string; p_user_id: string }
        Returns: undefined
      }
      revoke_booking_invite: { Args: { p_invite_id: string }; Returns: undefined }
      admin_cancel_beta_send: {
        Args: { p_invitation_id: string }
        Returns: string
      }
      admin_import_prospects: {
        Args: { p_commit?: boolean; p_rows: Json }
        Returns: { row_index: number; verdict: string }[]
      }
      admin_prospect_action: {
        Args: { p_action: string; p_note?: string; p_prospect_id: string }
        Returns: string
      }
      admin_set_prospect_consent: {
        Args: { p_basis: string; p_note?: string; p_prospect_id: string }
        Returns: undefined
      }
      admin_set_referral_spotlight: {
        Args: { p_application_id: string; p_posted: boolean }
        Returns: undefined
      }
      my_referral_code: { Args: never; Returns: string }
      claim_checkout_discount: {
        Args: { p_amount_cents: number; p_code_id: string | null; p_kind: string; p_milestone_id: string; p_until: string }
        Returns: number
      }
      claim_referral: { Args: { p_code: string }; Returns: boolean }
      credit_balance: { Args: { p_except_milestone?: string | null; p_user_id: string }; Returns: number }
      grant_referral_rewards: { Args: { p_plan_id: string }; Returns: number }
      my_customer_referral_code: { Args: never; Returns: string }
      my_referral_summary: { Args: never; Returns: { code: string | null; credit_cents: number; joined: number; rewarded: number }[] }
      launch_offer_taken: { Args: never; Returns: number }
      my_referral_stats: {
        Args: never
        Returns: { approved: number; joined: number; referral_code: string | null; submitted: number }[]
      }
      admin_add_outreach_worker: {
        Args: { p_email: string; p_display_name: string; p_target?: number | null }
        Returns: { user_id: string; campaign: string }[]
      }
      admin_set_outreach_worker_active: {
        Args: { p_user_id: string; p_active: boolean }
        Returns: undefined
      }
      admin_outreach_workers: {
        Args: never
        Returns: {
          user_id: string
          display_name: string
          email: string | null
          campaign: string
          active: boolean
          created_at: string
          joined: number
          submitted: number
          approved: number
          target: number | null
        }[]
      }
      my_outreach_worker: {
        Args: never
        Returns: { display_name: string; campaign: string; target: number | null }[]
      }
      my_outreach_signups: {
        Args: never
        Returns: {
          business_name: string | null
          category: string | null
          status: string
          joined_at: string
          submitted_at: string | null
        }[]
      }
      admin_decide_founding_application: {
        Args: { p_application_id: string; p_decision: string; p_note?: string }
        Returns: string
      }
      admin_prepare_beta_invitation: {
        Args: { p_token_hash: string; p_waitlist_id: string }
        Returns: {
          email: string
          expires_at: string
          first_name: string | null
          invitation_id: string
          send_number: number
          unsubscribe_token: string
        }[]
      }
      admin_prepare_beta_reminder: {
        Args: { p_token_hash: string; p_waitlist_id: string }
        Returns: {
          email: string
          expires_at: string
          first_name: string | null
          invitation_id: string
          send_number: number
          unsubscribe_token: string
        }[]
      }
      admin_record_beta_reminder: {
        Args: { p_error?: string; p_invitation_id: string; p_ok: boolean; p_resend_email_id?: string; p_scheduled_for?: string }
        Returns: undefined
      }
      admin_record_beta_invitation: {
        Args: { p_error?: string; p_invitation_id: string; p_ok: boolean; p_resend_email_id?: string; p_scheduled_for?: string }
        Returns: undefined
      }
      admin_set_beta_program: {
        Args: { p_batch_size_limit: number; p_capacity: number; p_daily_send_limit: number; p_invite_expiry_days: number }
        Returns: undefined
      }
      beta_invite_lookup: {
        Args: { p_token_hash: string }
        Returns: { first_name: string | null; masked_email: string | null; state: string }[]
      }
      beta_unsubscribe: {
        Args: { p_token: string }
        Returns: boolean
      }
      claim_founding_vendor_place: {
        Args: { p_invite_token_hash?: string; p_referral_code?: string; p_source?: string }
        Returns: { application_id: string; created: boolean; invite: string | null; status: string }[]
      }
      founding_vendor_places: {
        Args: never
        Returns: { approved: number; capacity: number; remaining: number }[]
      }
      update_my_founding_application: {
        Args: { p_action: string }
        Returns: string
      }
      cancel_account_deletion: { Args: never; Returns: undefined }
      my_legal_status: {
        Args: never
        Returns: {
          accepted: boolean
          accepted_at: string | null
          current_version: string
          document: string
          marketing_granted: boolean | null
          required: boolean
        }[]
      }
      record_legal_acceptance: {
        Args: { p_context: string; p_documents: string[] }
        Returns: undefined
      }
      record_signup_consents: {
        Args: { p_marketing: boolean; p_role: string; p_user_id: string }
        Returns: undefined
      }
      request_account_deletion: { Args: { p_reason: string }; Returns: string }
      submit_listing_for_review: {
        Args: { p_provider_id: string }
        Returns: string
      }
      set_marketing_consent: {
        Args: { p_context: string; p_granted: boolean }
        Returns: undefined
      }
      accept_event_application: {
        Args: { p_application_id: string }
        Returns: Json
      }
      accept_quote: { Args: { p_quote_id: string }; Returns: string }
      accept_terms: { Args: { p_version: string }; Returns: undefined }
      add_dispute_message: {
        Args: { p_body: string; p_dispute_id: string }
        Returns: string
      }
      admin_error_summary: {
        Args: { p_days?: number }
        Returns: {
          fingerprint: string
          first_seen: string
          last_digest: string
          last_path: string
          last_route: string
          last_seen: string
          last_stack: string
          message: string
          occurrences: number
          source: string
        }[]
      }
      admin_founding_events: {
        Args: { p_days?: number }
        Returns: {
          detail: string
          event: string
          n: number
          source: string
        }[]
      }
      admin_funnel: {
        Args: { p_days?: number }
        Returns: {
          label: string
          people: number
          step: number
        }[]
      }
      admin_verified_vendor_funnel: {
        Args: never
        Returns: {
          accounts: number
          approved: number
          completed: number
          is_test: boolean
          listings_created: number
          source: string
          verified: number
        }[]
      }
      admin_mark_risk_reviewed: {
        Args: { p_note: string; p_user_id: string }
        Returns: undefined
      }
      admin_matching_report: { Args: { p_days?: number }; Returns: Json }
      admin_risk_overview: { Args: { p_days?: number }; Returns: Json }
      admin_share_funnel: {
        Args: { p_days?: number }
        Returns: {
          accounts: number
          prepared: number
          quotes: number
          quotes_new: number
          reviews: number
          source: string
          verified: number
          visitors: number
        }[]
      }
      admin_share_funnel_by_vendor: {
        Args: { p_days?: number }
        Returns: {
          accounts: number
          prepared: number
          quotes: number
          quotes_new: number
          reviews: number
          source: string
          vendor_id: string
          vendor_name: string
          verified: number
          visitors: number
        }[]
      }
      admin_service_providers: {
        Args: never
        Returns: {
          abn: string | null
          acceptance_rate: number | null
          availability_confirmed_at: string | null
          available: boolean | null
          avatar_url: string | null
          avg_response_hours: number | null
          base_price: number | null
          bio: string | null
          cancellation_policy: string | null
          city: string | null
          contact_name: string | null
          created_at: string
          created_by: string | null
          description: string | null
          equipment_list: string[] | null
          event_types: string[] | null
          experience_years: number | null
          founding_vendor: boolean | null
          free_travel_km: number
          gst_registered: boolean
          hourly_rate: number | null
          id: string
          is_demo: boolean
          languages: string[] | null
          latitude: number | null
          locations_serviced: string[] | null
          longitude: number | null
          min_booking_hours: number | null
          name: string
          owner_email: string | null
          owner_user_id: string | null
          packages: Json | null
          phone: string | null
          portfolio_urls: string[] | null
          postcode: string | null
          pricing_model: string
          pricing_options: string[] | null
          rating: number | null
          rating_sum: number | null
          review_count: number | null
          service_address: string | null
          service_radius_km: number | null
          service_type: string
          social_link: string | null
          status: string | null
          travel_fee_cents_per_km: number
          travels_regional: boolean
          unavailable_dates: string[] | null
          unit_number: string | null
          updated_at: string
          verified: boolean | null
          weekly_unavailable_days: number[] | null
        }[]
        SetofOptions: {
          from: "*"
          to: "service_providers"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      admin_set_matching_settings: {
        Args: { p_enabled: boolean; p_weights: Json }
        Returns: Json
      }
      admin_update_dispute: {
        Args: {
          p_dispute_id: string
          p_note: string
          p_outcome: string
          p_status: string
        }
        Returns: undefined
      }
      attachment_readable: { Args: { p_path: string }; Returns: boolean }
      block_user: {
        Args: { p_conversation_id?: string; p_quote_id?: string }
        Returns: undefined
      }
      book_bundle: {
        Args: {
          p_event_address: string
          p_event_date: string
          p_event_time: string
          p_notes: string
          p_package_id: string
        }
        Returns: string
      }
      booked_vendor_ids_on: { Args: { p_date: string }; Returns: string[] }
      check_rate_limit: {
        Args: { p_key: string; p_max: number; p_window_seconds: number }
        Returns: boolean
      }
      claim_error_alert: {
        Args: { p_daily_cap?: number; p_fingerprint: string }
        Returns: boolean
      }
      claim_launch_offer: {
        Args: {
          p_amount_cents: number
          p_cap: number
          p_milestone_id: string
          p_until: string
        }
        Returns: number
      }
      claim_milestone_payout: {
        Args: { p_milestone_id: string }
        Returns: {
          amount_cents: number
          approved_at: string | null
          charge_id: string | null
          checkout_session_id: string | null
          created_at: string
          customer_note: string | null
          deliverables: string | null
          description: string | null
          discount_cents: number
          discount_code_id: string | null
          discount_kind: string | null
          discount_reserved_until: string | null
          due_date: string | null
          evidence_paths: string[]
          funded_at: string | null
          funding_status: string
          id: string
          kind: string
          last_error: string | null
          name: string
          paid_out_at: string | null
          payment_intent_id: string | null
          payout_cents: number | null
          payout_status: string
          plan_id: string
          position: number
          refund_id: string | null
          refunded_cents: number
          reversed_cents: number
          submitted_at: string | null
          transfer_id: string | null
          updated_at: string
          vendor_topup_paid_at: string | null
          vendor_topup_status: string | null
          vendor_note: string | null
          work_status: string
        }[]
        SetofOptions: {
          from: "*"
          to: "payment_milestones"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      conversation_block_state: {
        Args: { p_conversation_id: string }
        Returns: string
      }
      conversation_context: {
        Args: { p_conversation_id: string }
        Returns: {
          booked: boolean
          can_message: boolean
          counterpart_name: string
          i_am_member: boolean
          i_am_vendor: boolean
          member_names: string[]
          provider_id: string
          provider_name: string
        }[]
      }
      conversation_is_booked: {
        Args: { p_conversation_id: string; p_provider_id: string }
        Returns: boolean
      }
      conversation_messages: {
        Args: { p_conversation_id: string }
        Returns: {
          attachment_file_uri: string
          attachment_scan: string
          attachment_type: string
          content: string
          created_at: string
          customer_initiated: boolean
          from_me: boolean
          id: string
          provider_id: string
          read: boolean
          sender_name: string
          /** 'vendor' | 'customer' | 'member' */
          sender_role: string
        }[]
      }
      counterpart_user_id: {
        Args: { p_conversation_id: string; p_quote_id: string }
        Returns: string
      }
      current_email: {
        Args: { p_fallback?: string; p_user_id: string }
        Returns: string
      }
      customer_label: { Args: { customer_email: string }; Returns: string }
      dispute_milestone: {
        Args: { p_milestone_id: string; p_note: string }
        Returns: undefined
      }
      is_active_combined_package: { Args: { pkg_id: string }; Returns: boolean }
      is_admin: { Args: never; Returns: boolean }
      is_blocked_between_ids: {
        Args: { a: string; b: string }
        Returns: boolean
      }
      is_conversation_participant: {
        Args: { p_conversation_id: string }
        Returns: boolean
      }
      is_payment_plan_party: {
        Args: { p_plan_id: string; p_vendor_only?: boolean }
        Returns: boolean
      }
      is_privileged_writer: { Args: never; Returns: boolean }
      log_payment_event: {
        Args: {
          p_detail?: Json
          p_event: string
          p_milestone_id: string
          p_plan_id: string
          p_role: string
        }
        Returns: undefined
      }
      mask_contact_info: { Args: { p: string }; Returns: string }
      matching_settings: { Args: never; Returns: Json }
      my_blocks: {
        Args: never
        Returns: {
          created_at: string
          id: string
          label: string
        }[]
      }
      my_calendar_feed_token: { Args: { p_rotate?: boolean }; Returns: string }
      my_conversations: {
        Args: never
        Returns: {
          booked: boolean
          conversation_id: string
          counterpart_name: string
          i_am_vendor: boolean
          last_at: string
          last_attachment_type: string
          last_content: string
          provider_id: string
          unread_count: number
        }[]
      }
      my_quote_requests: {
        Args: { as_role: string }
        Returns: {
          booking_id: string | null
          budget_range: string
          call_time_window: string | null
          cancellation_terms: string | null
          client_email: string
          client_name: string | null
          client_reminder_sent_at: string | null
          client_user_id: string | null
          coverage_hours: number | null
          created_at: string
          created_by: string | null
          delivery_days: number | null
          deposit_cents: number | null
          details: string | null
          estimated_guests: number
          estimated_hours: number | null
          event_date: string
          event_id: string | null
          event_type: string | null
          expires_at: string | null
          expiry_notice_sent_at: string | null
          id: string
          inclusions: string[]
          location: string
          match_reason: string | null
          match_score: number | null
          origin: string | null
          quoted_amount: number | null
          request_call: boolean | null
          responded_at: string | null
          service_description: string | null
          service_type: string | null
          status: string
          stripe_session_id: string | null
          travel_fee_cents: number | null
          updated_at: string
          vendor_email: string
          vendor_id: string
          vendor_name: string | null
          vendor_note: string | null
          vendor_reminder_sent_at: string | null
          vendor_user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "quote_requests"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      my_service_providers: {
        Args: never
        Returns: {
          abn: string | null
          acceptance_rate: number | null
          availability_confirmed_at: string | null
          available: boolean | null
          avatar_url: string | null
          avg_response_hours: number | null
          base_price: number | null
          bio: string | null
          cancellation_policy: string | null
          city: string | null
          contact_name: string | null
          created_at: string
          created_by: string | null
          description: string | null
          equipment_list: string[] | null
          event_types: string[] | null
          experience_years: number | null
          founding_vendor: boolean | null
          free_travel_km: number
          gst_registered: boolean
          hourly_rate: number | null
          id: string
          is_demo: boolean
          languages: string[] | null
          latitude: number | null
          locations_serviced: string[] | null
          longitude: number | null
          min_booking_hours: number | null
          name: string
          owner_email: string | null
          owner_user_id: string | null
          packages: Json | null
          phone: string | null
          portfolio_urls: string[] | null
          postcode: string | null
          pricing_model: string
          pricing_options: string[] | null
          rating: number | null
          rating_sum: number | null
          review_count: number | null
          service_address: string | null
          service_radius_km: number | null
          service_type: string
          social_link: string | null
          status: string | null
          travel_fee_cents_per_km: number
          travels_regional: boolean
          unavailable_dates: string[] | null
          unit_number: string | null
          updated_at: string
          verified: boolean | null
          weekly_unavailable_days: number[] | null
        }[]
        SetofOptions: {
          from: "*"
          to: "service_providers"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      my_unread_message_count: { Args: never; Returns: number }
      open_booking_dispute: {
        Args: {
          p_booking_id: string
          p_description: string
          p_desired_outcome?: string
          p_reason: string
        }
        Returns: string
      }
      owns_service_provider: {
        Args: { p_provider_id: string }
        Returns: boolean
      }
      payment_guard_category: { Args: { p_content: string }; Returns: string }
      payment_guard_snippet: { Args: { p_content: string }; Returns: string }
      propose_payment_plan: {
        Args: { p_booking_id: string; p_milestones: Json; p_plan_type: string }
        Returns: string
      }
      quote_expiry_for: {
        Args: { base: string; event_date: string }
        Returns: string
      }
      refresh_vendor_reliability: { Args: never; Returns: number }
      respond_to_payment_plan: {
        Args: { p_agree: boolean; p_note?: string; p_plan_id: string }
        Returns: undefined
      }
      review_milestone: {
        Args: { p_approve: boolean; p_milestone_id: string; p_note?: string }
        Returns: undefined
      }
      short_display_name: {
        Args: { email: string; fallback?: string; full_name: string }
        Returns: string
      }
      unblock_user: {
        Args: { p_block_id?: string; p_conversation_id?: string }
        Returns: undefined
      }
      update_milestone_work: {
        Args: {
          p_evidence?: string[]
          p_milestone_id: string
          p_note?: string
          p_status: string
        }
        Returns: undefined
      }
      user_label: {
        Args: { p_fallback_email?: string; p_user_id: string }
        Returns: string
      }
      vendor_busy_slots: {
        Args: { p_from: string; p_to: string }
        Returns: {
          provider_id: string
          slot_end: string
          slot_start: string
        }[]
      }
      withdraw_booking_dispute: {
        Args: { p_dispute_id: string }
        Returns: undefined
      }
    }
    Enums: {
      [_ in never]: never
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
    Enums: {},
  },
} as const
