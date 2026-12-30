/**
 * Database types in `supabase gen types typescript` format.
 *
 * Source of truth: supabase/migrations/*.sql. This file is the contract the SQL
 * must satisfy (ARCHITECTURE.md §3). Regenerate with `npm run db:types`
 * (scripts/gen-db-types.mjs, which introspects the migrated schema in PGlite) or,
 * against a live project, `supabase gen types typescript --linked`.
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "12.2.3 (519615d)";
  };
  public: {
    Tables: {
      shops: {
        Row: {
          id: number;
          name: string;
          address: string;
          is_active: boolean;
          created_at: string;
          closed_weekdays: number[] | null;
          closed_weekdays_since: string | null;
        };
        Insert: {
          id: number;
          name: string;
          address?: string;
          is_active?: boolean;
          created_at?: string;
          closed_weekdays?: number[] | null;
          closed_weekdays_since?: string | null;
        };
        Update: {
          id?: number;
          name?: string;
          address?: string;
          is_active?: boolean;
          created_at?: string;
          closed_weekdays?: number[] | null;
          closed_weekdays_since?: string | null;
        };
        Relationships: [];
      };
      suppliers: {
        Row: {
          id: string;
          name: string;
          tax_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          tax_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          tax_id?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      products: {
        Row: {
          id: string;
          name: string;
          category_bracket: Database["public"]["Enums"]["product_category"];
          image_url: string | null;
          default_crate_weight_grams: number;
          current_retail_price_per_kg: number;
          is_promo: boolean;
          is_active: boolean;
          created_at: string;
          updated_at: string;
          sold_by: string;
          iva_percent: number;
          units_per_case: number | null;
          min_units: number | null;
          unit_price: number | null;
          offer_units: number | null;
          offer_price: number | null;
        };
        Insert: {
          id?: string;
          name: string;
          category_bracket?: Database["public"]["Enums"]["product_category"];
          image_url?: string | null;
          default_crate_weight_grams?: number;
          current_retail_price_per_kg?: number;
          is_promo?: boolean;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
          sold_by?: string;
          iva_percent?: number;
          units_per_case?: number | null;
          min_units?: number | null;
          unit_price?: number | null;
          offer_units?: number | null;
          offer_price?: number | null;
        };
        Update: {
          id?: string;
          name?: string;
          category_bracket?: Database["public"]["Enums"]["product_category"];
          image_url?: string | null;
          default_crate_weight_grams?: number;
          current_retail_price_per_kg?: number;
          is_promo?: boolean;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
          sold_by?: string;
          iva_percent?: number;
          units_per_case?: number | null;
          min_units?: number | null;
          unit_price?: number | null;
          offer_units?: number | null;
          offer_price?: number | null;
        };
        Relationships: [];
      };
      invoices: {
        Row: {
          id: string;
          supplier_id: string | null;
          invoice_number: string | null;
          invoice_date: string;
          source: string;
          source_image_paths: string[];
          status: Database["public"]["Enums"]["invoice_status"];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          supplier_id?: string | null;
          invoice_number?: string | null;
          invoice_date?: string;
          source?: string;
          source_image_paths?: string[];
          status?: Database["public"]["Enums"]["invoice_status"];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          supplier_id?: string | null;
          invoice_number?: string | null;
          invoice_date?: string;
          source?: string;
          source_image_paths?: string[];
          status?: Database["public"]["Enums"]["invoice_status"];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "invoices_supplier_id_fkey";
            columns: ["supplier_id"];
            isOneToOne: false;
            referencedRelation: "suppliers";
            referencedColumns: ["id"];
          },
        ];
      };
      invoice_lines: {
        Row: {
          id: string;
          invoice_id: string;
          supplier_id: string | null;
          product_id: string;
          raw_product_name: string;
          brand_name: string | null;
          crates_bought: number;
          crates_unloaded: number;
          total_weight_grams: number | null;
          weight_per_crate_grams: number | null;
          cost_per_kg: number | null;
          markup_percent: number;
          final_retail_price_per_kg: number | null;
          is_promo: boolean;
          proposed_image_url: string | null;
          needs_review: boolean;
          status: Database["public"]["Enums"]["invoice_status"];
          created_at: string;
          updated_at: string;
          published_at: string | null;
          sold_by: string;
          iva_percent: number | null;
          iva_printed: number | null;
          units_per_case: number | null;
          line_amount: number | null;
          cost_per_unit: number | null;
          final_unit_price: number | null;
          leftover_closed_at: string | null;
          leftover_closed_reason: string | null;
          crates_left: number | null;
          offer_said: boolean;
          offer_units: number | null;
          offer_price: number | null;
        };
        Insert: {
          id?: string;
          invoice_id: string;
          supplier_id?: string | null;
          product_id: string;
          raw_product_name?: string;
          brand_name?: string | null;
          crates_bought: number;
          crates_unloaded?: number;
          total_weight_grams?: number | null;
          weight_per_crate_grams?: never;
          cost_per_kg?: number | null;
          markup_percent?: number;
          final_retail_price_per_kg?: number | null;
          is_promo?: boolean;
          proposed_image_url?: string | null;
          needs_review?: boolean;
          status?: Database["public"]["Enums"]["invoice_status"];
          created_at?: string;
          updated_at?: string;
          published_at?: string | null;
          sold_by?: string;
          iva_percent?: number | null;
          iva_printed?: number | null;
          units_per_case?: number | null;
          line_amount?: number | null;
          cost_per_unit?: number | null;
          final_unit_price?: number | null;
          leftover_closed_at?: string | null;
          leftover_closed_reason?: string | null;
          crates_left?: never;
          offer_said?: boolean;
          offer_units?: number | null;
          offer_price?: number | null;
        };
        Update: {
          id?: string;
          invoice_id?: string;
          supplier_id?: string | null;
          product_id?: string;
          raw_product_name?: string;
          brand_name?: string | null;
          crates_bought?: number;
          crates_unloaded?: number;
          total_weight_grams?: number | null;
          weight_per_crate_grams?: never;
          cost_per_kg?: number | null;
          markup_percent?: number;
          final_retail_price_per_kg?: number | null;
          is_promo?: boolean;
          proposed_image_url?: string | null;
          needs_review?: boolean;
          status?: Database["public"]["Enums"]["invoice_status"];
          created_at?: string;
          updated_at?: string;
          published_at?: string | null;
          sold_by?: string;
          iva_percent?: number | null;
          iva_printed?: number | null;
          units_per_case?: number | null;
          line_amount?: number | null;
          cost_per_unit?: number | null;
          final_unit_price?: number | null;
          leftover_closed_at?: string | null;
          leftover_closed_reason?: string | null;
          crates_left?: never;
          offer_said?: boolean;
          offer_units?: number | null;
          offer_price?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "invoice_lines_invoice_id_fkey";
            columns: ["invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "invoice_lines_supplier_id_fkey";
            columns: ["supplier_id"];
            isOneToOne: false;
            referencedRelation: "suppliers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "invoice_lines_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      unloading_events: {
        Row: {
          id: string;
          invoice_line_id: string;
          shop_id: number;
          ai_detected_crates: number | null;
          confirmed_crates: number;
          photo_url: string | null;
          created_at: string;
          posted_to_ledger_at: string | null;
        };
        Insert: {
          id?: string;
          invoice_line_id: string;
          shop_id: number;
          ai_detected_crates?: number | null;
          confirmed_crates: number;
          photo_url?: string | null;
          created_at?: string;
          posted_to_ledger_at?: string | null;
        };
        Update: {
          id?: string;
          invoice_line_id?: string;
          shop_id?: number;
          ai_detected_crates?: number | null;
          confirmed_crates?: number;
          photo_url?: string | null;
          created_at?: string;
          posted_to_ledger_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "unloading_events_invoice_line_id_fkey";
            columns: ["invoice_line_id"];
            isOneToOne: false;
            referencedRelation: "invoice_lines";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "unloading_events_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      inventory_ledger: {
        Row: {
          id: number;
          shop_id: number;
          product_id: string;
          grams_delta: number | null;
          movement_type: Database["public"]["Enums"]["movement_type"];
          reference_id: string | null;
          note: string | null;
          created_at: string;
          units_delta: number | null;
          happened_at: string | null;
          corrects_id: number | null;
        };
        Insert: {
          id?: never;
          shop_id: number;
          product_id: string;
          grams_delta?: number | null;
          movement_type: Database["public"]["Enums"]["movement_type"];
          reference_id?: string | null;
          note?: string | null;
          created_at?: string;
          units_delta?: number | null;
          happened_at?: string | null;
          corrects_id?: number | null;
        };
        Update: {
          id?: never;
          shop_id?: number;
          product_id?: string;
          grams_delta?: number | null;
          movement_type?: Database["public"]["Enums"]["movement_type"];
          reference_id?: string | null;
          note?: string | null;
          created_at?: string;
          units_delta?: number | null;
          happened_at?: string | null;
          corrects_id?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "inventory_ledger_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inventory_ledger_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inventory_ledger_corrects_id_fkey";
            columns: ["corrects_id"];
            isOneToOne: false;
            referencedRelation: "inventory_ledger";
            referencedColumns: ["id"];
          },
        ];
      };
      sales: {
        Row: {
          id: string;
          shop_id: number;
          total_amount: number;
          payment_method: Database["public"]["Enums"]["payment_method"];
          device_id: string | null;
          created_at: string;
          received_at: string;
        };
        Insert: {
          id?: string;
          shop_id: number;
          total_amount: number;
          payment_method: Database["public"]["Enums"]["payment_method"];
          device_id?: string | null;
          created_at?: string;
          received_at?: string;
        };
        Update: {
          id?: string;
          shop_id?: number;
          total_amount?: number;
          payment_method?: Database["public"]["Enums"]["payment_method"];
          device_id?: string | null;
          created_at?: string;
          received_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "sales_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      sale_items: {
        Row: {
          id: string;
          sale_id: string;
          product_id: string;
          grams_sold: number | null;
          price_per_kg_snapshot: number | null;
          cost_per_kg_snapshot: number | null;
          line_total: number;
          created_at: string;
          list_price_per_kg: number | null;
          units_sold: number | null;
          unit_price_snapshot: number | null;
          offer_units: number | null;
          offer_price: number | null;
          cost_per_unit_snapshot: number | null;
          list_line_total: number | null;
        };
        Insert: {
          id?: string;
          sale_id: string;
          product_id: string;
          grams_sold?: number | null;
          price_per_kg_snapshot?: number | null;
          cost_per_kg_snapshot?: number | null;
          line_total: number;
          created_at?: string;
          list_price_per_kg?: number | null;
          units_sold?: number | null;
          unit_price_snapshot?: number | null;
          offer_units?: number | null;
          offer_price?: number | null;
          cost_per_unit_snapshot?: number | null;
          list_line_total?: number | null;
        };
        Update: {
          id?: string;
          sale_id?: string;
          product_id?: string;
          grams_sold?: number | null;
          price_per_kg_snapshot?: number | null;
          cost_per_kg_snapshot?: number | null;
          line_total?: number;
          created_at?: string;
          list_price_per_kg?: number | null;
          units_sold?: number | null;
          unit_price_snapshot?: number | null;
          offer_units?: number | null;
          offer_price?: number | null;
          cost_per_unit_snapshot?: number | null;
          list_line_total?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "sale_items_sale_id_fkey";
            columns: ["sale_id"];
            isOneToOne: false;
            referencedRelation: "sales";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "sale_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      stock_transfers: {
        Row: {
          id: string;
          from_shop_id: number;
          to_shop_id: number;
          product_id: string;
          crates_requested: number;
          grams_amount: number | null;
          status: Database["public"]["Enums"]["transfer_status"];
          requested_at: string;
          resolved_at: string | null;
          requested_by: string | null;
          resolution_note: string | null;
          notified_at: string | null;
          notification_channel: string | null;
          notification_message_ref: string | null;
          units_amount: number | null;
        };
        Insert: {
          id?: string;
          from_shop_id: number;
          to_shop_id: number;
          product_id: string;
          crates_requested: number;
          grams_amount?: number | null;
          status?: Database["public"]["Enums"]["transfer_status"];
          requested_at?: string;
          resolved_at?: string | null;
          requested_by?: string | null;
          resolution_note?: string | null;
          notified_at?: string | null;
          notification_channel?: string | null;
          notification_message_ref?: string | null;
          units_amount?: number | null;
        };
        Update: {
          id?: string;
          from_shop_id?: number;
          to_shop_id?: number;
          product_id?: string;
          crates_requested?: number;
          grams_amount?: number | null;
          status?: Database["public"]["Enums"]["transfer_status"];
          requested_at?: string;
          resolved_at?: string | null;
          requested_by?: string | null;
          resolution_note?: string | null;
          notified_at?: string | null;
          notification_channel?: string | null;
          notification_message_ref?: string | null;
          units_amount?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "stock_transfers_from_shop_id_fkey";
            columns: ["from_shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_transfers_to_shop_id_fkey";
            columns: ["to_shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_transfers_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      calendar_events: {
        Row: {
          id: string;
          event_date: string;
          event_name: string;
          demand_multiplier: number;
          affected_categories: string[];
          affected_product_ids: string[];
          affected_product_patterns: string[];
          shops_closed: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          event_date: string;
          event_name: string;
          demand_multiplier?: number;
          affected_categories?: string[];
          affected_product_ids?: string[];
          affected_product_patterns?: string[];
          shops_closed?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          event_date?: string;
          event_name?: string;
          demand_multiplier?: number;
          affected_categories?: string[];
          affected_product_ids?: string[];
          affected_product_patterns?: string[];
          shops_closed?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      purchase_baselines: {
        Row: {
          product_id: string;
          weekday: number;
          baseline_crates: number;
          updated_at: string;
        };
        Insert: {
          product_id: string;
          weekday: number;
          baseline_crates: number;
          updated_at?: string;
        };
        Update: {
          product_id?: string;
          weekday?: number;
          baseline_crates?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "purchase_baselines_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      webhook_events: {
        Row: {
          source: string;
          event_id: string;
          received_at: string;
        };
        Insert: {
          source: string;
          event_id: string;
          received_at?: string;
        };
        Update: {
          source?: string;
          event_id?: string;
          received_at?: string;
        };
        Relationships: [];
      };
      cron_runs: {
        Row: {
          job_name: string;
          run_date: string;
          status: string;
          started_at: string;
          finished_at: string | null;
          details: Json | null;
        };
        Insert: {
          job_name: string;
          run_date: string;
          status?: string;
          started_at?: string;
          finished_at?: string | null;
          details?: Json | null;
        };
        Update: {
          job_name?: string;
          run_date?: string;
          status?: string;
          started_at?: string;
          finished_at?: string | null;
          details?: Json | null;
        };
        Relationships: [];
      };
      auth_pin_attempts: {
        Row: {
          id: number;
          client_key: string;
          succeeded: boolean;
          created_at: string;
        };
        Insert: {
          id?: never;
          client_key: string;
          succeeded: boolean;
          created_at?: string;
        };
        Update: {
          id?: never;
          client_key?: string;
          succeeded?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      shop_closed_days: {
        Row: {
          shop_id: number;
          day: string;
          marked_at: string;
        };
        Insert: {
          shop_id: number;
          day: string;
          marked_at?: string;
        };
        Update: {
          shop_id?: number;
          day?: string;
          marked_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "shop_closed_days_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      shop_stock_restarts: {
        Row: {
          shop_id: number;
          day: string;
          restarted_at: string;
        };
        Insert: {
          shop_id: number;
          day: string;
          restarted_at?: string;
        };
        Update: {
          shop_id?: number;
          day?: string;
          restarted_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "shop_stock_restarts_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      feature_settings: {
        Row: {
          key: string;
          shop_id: number | null;
          enabled: boolean;
          updated_at: string;
          updated_by: string;
          baseline: boolean;
        };
        Insert: {
          key: string;
          shop_id?: number | null;
          enabled: boolean;
          updated_at?: string;
          updated_by: string;
          baseline?: boolean;
        };
        Update: {
          key?: string;
          shop_id?: number | null;
          enabled?: boolean;
          updated_at?: string;
          updated_by?: string;
          baseline?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "feature_settings_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      feature_setting_changes: {
        Row: {
          id: number;
          key: string;
          shop_id: number | null;
          old_enabled: boolean | null;
          new_enabled: boolean | null;
          changed_by: string;
          changed_from: string | null;
          changed_at: string;
        };
        Insert: {
          id?: never;
          key: string;
          shop_id?: number | null;
          old_enabled?: boolean | null;
          new_enabled?: boolean | null;
          changed_by: string;
          changed_from?: string | null;
          changed_at?: string;
        };
        Update: {
          id?: never;
          key?: string;
          shop_id?: number | null;
          old_enabled?: boolean | null;
          new_enabled?: boolean | null;
          changed_by?: string;
          changed_from?: string | null;
          changed_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "feature_setting_changes_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      manual_item_requests: {
        Row: {
          request_id: string;
          result: Json;
          created_at: string;
        };
        Insert: {
          request_id: string;
          result: Json;
          created_at?: string;
        };
        Update: {
          request_id?: string;
          result?: Json;
          created_at?: string;
        };
        Relationships: [];
      };
      stock_counts: {
        Row: {
          id: string;
          seq: number;
          event_id: string;
          shop_id: number;
          product_id: string;
          counted_at: string;
          closing_day: string | null;
          grams: number | null;
          units: number | null;
          quarters: number | null;
          doubtful: boolean;
          voided_at: string | null;
          created_at: string;
        };
        Insert: {
          id: string;
          seq?: never;
          event_id: string;
          shop_id: number;
          product_id: string;
          counted_at: string;
          closing_day?: string | null;
          grams?: number | null;
          units?: number | null;
          quarters?: number | null;
          doubtful?: boolean;
          voided_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          seq?: never;
          event_id?: string;
          shop_id?: number;
          product_id?: string;
          counted_at?: string;
          closing_day?: string | null;
          grams?: number | null;
          units?: number | null;
          quarters?: number | null;
          doubtful?: boolean;
          voided_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "stock_counts_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_counts_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      stock_levels: {
        Row: {
          shop_id: number;
          product_id: string;
          grams: number | null;
          units: number | null;
          first_at: string;
          first_in_at: string | null;
          last_in_at: string | null;
        };
        Insert: {
          shop_id: number;
          product_id: string;
          grams?: number | null;
          units?: number | null;
          first_at: string;
          first_in_at?: string | null;
          last_in_at?: string | null;
        };
        Update: {
          shop_id?: number;
          product_id?: string;
          grams?: number | null;
          units?: number | null;
          first_at?: string;
          first_in_at?: string | null;
          last_in_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "stock_levels_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "stock_levels_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      product_prices: {
        Row: {
          id: number;
          product_id: string;
          valid_from: string;
          price_per_kg: number | null;
          unit_price: number | null;
          offer_units: number | null;
          offer_price: number | null;
          source: string;
        };
        Insert: {
          id?: never;
          product_id: string;
          valid_from?: string;
          price_per_kg?: number | null;
          unit_price?: number | null;
          offer_units?: number | null;
          offer_price?: number | null;
          source: string;
        };
        Update: {
          id?: never;
          product_id?: string;
          valid_from?: string;
          price_per_kg?: number | null;
          unit_price?: number | null;
          offer_units?: number | null;
          offer_price?: number | null;
          source?: string;
        };
        Relationships: [
          {
            foreignKeyName: "product_prices_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      shop_closings: {
        Row: {
          shop_id: number;
          day: string;
          count_list: string[] | null;
          finished_at: string | null;
          finish_received_at: string | null;
        };
        Insert: {
          shop_id: number;
          day: string;
          count_list?: string[] | null;
          finished_at?: string | null;
          finish_received_at?: string | null;
        };
        Update: {
          shop_id?: number;
          day?: string;
          count_list?: string[] | null;
          finished_at?: string | null;
          finish_received_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "shop_closings_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      till_events: {
        Row: {
          event_id: string;
          kind: string;
          shop_id: number;
          day: string;
          occurred_at: string;
          received_at: string;
          actor: string;
          device_id: string | null;
          unsent_sales: number;
          clock_offset: string;
          payload: Json;
          result: Json | null;
          doubtful: boolean;
          late: boolean;
        };
        Insert: {
          event_id: string;
          kind: string;
          shop_id: number;
          day: string;
          occurred_at: string;
          received_at?: string;
          actor: string;
          device_id?: string | null;
          unsent_sales?: number;
          clock_offset?: string;
          payload: Json;
          result?: Json | null;
          doubtful?: boolean;
          late?: never;
        };
        Update: {
          event_id?: string;
          kind?: string;
          shop_id?: number;
          day?: string;
          occurred_at?: string;
          received_at?: string;
          actor?: string;
          device_id?: string | null;
          unsent_sales?: number;
          clock_offset?: string;
          payload?: Json;
          result?: Json | null;
          doubtful?: boolean;
          late?: never;
        };
        Relationships: [
          {
            foreignKeyName: "till_events_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      scale_bookings: {
        Row: {
          id: string;
          shop_id: number;
          day_from: string;
          day_to: string;
          has_products: boolean;
          answers: Json;
          made_at: string;
          replaced_at: string | null;
          replaced_by: string | null;
          voided_at: string | null;
        };
        Insert: {
          id: string;
          shop_id: number;
          day_from: string;
          day_to: string;
          has_products?: boolean;
          answers?: Json;
          made_at: string;
          replaced_at?: string | null;
          replaced_by?: string | null;
          voided_at?: string | null;
        };
        Update: {
          id?: string;
          shop_id?: number;
          day_from?: string;
          day_to?: string;
          has_products?: boolean;
          answers?: Json;
          made_at?: string;
          replaced_at?: string | null;
          replaced_by?: string | null;
          voided_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "scale_bookings_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "scale_bookings_replaced_by_fkey";
            columns: ["replaced_by"];
            isOneToOne: false;
            referencedRelation: "scale_bookings";
            referencedColumns: ["id"];
          },
        ];
      };
      scale_reports: {
        Row: {
          id: string;
          booking_id: string;
          scale_no: number;
          source: string;
          unused: boolean;
          printed_total: number | null;
          was_reset: boolean | null;
          deducts_day: string | null;
          printed_articles: number | null;
          printed_operations: number | null;
          printed_grams: number | null;
          printed_amount: number | null;
          no_product_amount: number | null;
          returns_amount: number | null;
          discounts_amount: number | null;
          evidence: Json | null;
          corrections: Json | null;
        };
        Insert: {
          id?: string;
          booking_id: string;
          scale_no: number;
          source?: string;
          unused?: boolean;
          printed_total?: number | null;
          was_reset?: boolean | null;
          deducts_day?: string | null;
          printed_articles?: number | null;
          printed_operations?: number | null;
          printed_grams?: number | null;
          printed_amount?: number | null;
          no_product_amount?: number | null;
          returns_amount?: number | null;
          discounts_amount?: number | null;
          evidence?: Json | null;
          corrections?: Json | null;
        };
        Update: {
          id?: string;
          booking_id?: string;
          scale_no?: number;
          source?: string;
          unused?: boolean;
          printed_total?: number | null;
          was_reset?: boolean | null;
          deducts_day?: string | null;
          printed_articles?: number | null;
          printed_operations?: number | null;
          printed_grams?: number | null;
          printed_amount?: number | null;
          no_product_amount?: number | null;
          returns_amount?: number | null;
          discounts_amount?: number | null;
          evidence?: Json | null;
          corrections?: Json | null;
        };
        Relationships: [
          {
            foreignKeyName: "scale_reports_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "scale_bookings";
            referencedColumns: ["id"];
          },
        ];
      };
      scale_report_rows: {
        Row: {
          id: string;
          report_id: string;
          line_no: number;
          code: string | null;
          plu: string | null;
          printed_name: string | null;
          product_id: string | null;
          operations: number | null;
          grams: number | null;
          units: number | null;
          amount: number;
          list_price_per_kg: number | null;
          list_line_total: number | null;
          cost_per_kg_snapshot: number | null;
          cost_per_unit_snapshot: number | null;
        };
        Insert: {
          id?: string;
          report_id: string;
          line_no: number;
          code?: string | null;
          plu?: string | null;
          printed_name?: string | null;
          product_id?: string | null;
          operations?: number | null;
          grams?: number | null;
          units?: number | null;
          amount: number;
          list_price_per_kg?: number | null;
          list_line_total?: number | null;
          cost_per_kg_snapshot?: number | null;
          cost_per_unit_snapshot?: number | null;
        };
        Update: {
          id?: string;
          report_id?: string;
          line_no?: number;
          code?: string | null;
          plu?: string | null;
          printed_name?: string | null;
          product_id?: string | null;
          operations?: number | null;
          grams?: number | null;
          units?: number | null;
          amount?: number;
          list_price_per_kg?: number | null;
          list_line_total?: number | null;
          cost_per_kg_snapshot?: number | null;
          cost_per_unit_snapshot?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "scale_report_rows_report_id_fkey";
            columns: ["report_id"];
            isOneToOne: false;
            referencedRelation: "scale_reports";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "scale_report_rows_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      scale_codes: {
        Row: {
          shop_id: number;
          code: string;
          product_id: string;
          linked_at: string;
        };
        Insert: {
          shop_id: number;
          code: string;
          product_id: string;
          linked_at?: string;
        };
        Update: {
          shop_id?: number;
          code?: string;
          product_id?: string;
          linked_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "scale_codes_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "scale_codes_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      shop_weekly_closings: {
        Row: {
          shop_id: number;
          from_day: string;
          weekdays: number[];
        };
        Insert: {
          shop_id: number;
          from_day: string;
          weekdays: number[];
        };
        Update: {
          shop_id?: number;
          from_day?: string;
          weekdays?: number[];
        };
        Relationships: [
          {
            foreignKeyName: "shop_weekly_closings_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      cash_movements: {
        Row: {
          id: string;
          shop_id: number;
          day: string;
          direction: string;
          reason: string;
          amount: number;
          occurred_at: string;
          cancels: string | null;
        };
        Insert: {
          id: string;
          shop_id: number;
          day: string;
          direction: string;
          reason: string;
          amount: number;
          occurred_at: string;
          cancels?: string | null;
        };
        Update: {
          id?: string;
          shop_id?: number;
          day?: string;
          direction?: string;
          reason?: string;
          amount?: number;
          occurred_at?: string;
          cancels?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "cash_movements_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cash_movements_cancels_fkey";
            columns: ["cancels"];
            isOneToOne: false;
            referencedRelation: "cash_movements";
            referencedColumns: ["id"];
          },
        ];
      };
      cash_counts: {
        Row: {
          id: string;
          shop_id: number;
          day: string;
          counted_at: string;
          made_at: string;
          received_at: string;
          seq: number;
          opening_float: number | null;
          card_total: number | null;
          bizum_total: number | null;
          typed_takings: number | null;
          counted: number;
          float_left: number | null;
          unsent_sales: number;
          shown: Json | null;
          voided_at: string | null;
          device_id: string | null;
          opening_filled: boolean;
          bizum_by_tickets: boolean;
          card_at: string | null;
          bizum_at: string | null;
          counting_from: string | null;
          others_used: boolean | null;
          others_at: string | null;
          owner_used: boolean | null;
          owner_at: string | null;
        };
        Insert: {
          id: string;
          shop_id: number;
          day: string;
          counted_at: string;
          made_at: string;
          received_at?: string;
          seq?: never;
          opening_float?: number | null;
          card_total?: number | null;
          bizum_total?: number | null;
          typed_takings?: number | null;
          counted: number;
          float_left?: number | null;
          unsent_sales?: number;
          shown?: Json | null;
          voided_at?: string | null;
          device_id?: string | null;
          opening_filled?: boolean;
          bizum_by_tickets?: boolean;
          card_at?: string | null;
          bizum_at?: string | null;
          counting_from?: string | null;
          others_used?: boolean | null;
          others_at?: string | null;
          owner_used?: boolean | null;
          owner_at?: string | null;
        };
        Update: {
          id?: string;
          shop_id?: number;
          day?: string;
          counted_at?: string;
          made_at?: string;
          received_at?: string;
          seq?: never;
          opening_float?: number | null;
          card_total?: number | null;
          bizum_total?: number | null;
          typed_takings?: number | null;
          counted?: number;
          float_left?: number | null;
          unsent_sales?: number;
          shown?: Json | null;
          voided_at?: string | null;
          device_id?: string | null;
          opening_filled?: boolean;
          bizum_by_tickets?: boolean;
          card_at?: string | null;
          bizum_at?: string | null;
          counting_from?: string | null;
          others_used?: boolean | null;
          others_at?: string | null;
          owner_used?: boolean | null;
          owner_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "cash_counts_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      till_devices: {
        Row: {
          shop_id: number;
          device_id: string;
          seen_at: string;
          waiting: string[];
          first_seen_at: string;
          session: string | null;
          worked: boolean;
          answered_at: string | null;
          retired_at: string | null;
          used_at: string | null;
          owner_used: boolean | null;
          owner_at: string | null;
        };
        Insert: {
          shop_id: number;
          device_id: string;
          seen_at: string;
          waiting?: string[];
          first_seen_at?: string;
          session?: string | null;
          worked?: boolean;
          answered_at?: string | null;
          retired_at?: string | null;
          used_at?: string | null;
          owner_used?: boolean | null;
          owner_at?: string | null;
        };
        Update: {
          shop_id?: number;
          device_id?: string;
          seen_at?: string;
          waiting?: string[];
          first_seen_at?: string;
          session?: string | null;
          worked?: boolean;
          answered_at?: string | null;
          retired_at?: string | null;
          used_at?: string | null;
          owner_used?: boolean | null;
          owner_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "till_devices_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      scale_prices_set: {
        Row: {
          event_id: string;
          shop_id: number;
          product_id: string;
          set_at: string;
          seq: number;
          price_per_kg: number | null;
          unit_price: number | null;
          offer_units: number | null;
          offer_price: number | null;
        };
        Insert: {
          event_id: string;
          shop_id: number;
          product_id: string;
          set_at: string;
          seq?: never;
          price_per_kg?: number | null;
          unit_price?: number | null;
          offer_units?: number | null;
          offer_price?: number | null;
        };
        Update: {
          event_id?: string;
          shop_id?: number;
          product_id?: string;
          set_at?: string;
          seq?: never;
          price_per_kg?: number | null;
          unit_price?: number | null;
          offer_units?: number | null;
          offer_price?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "scale_prices_set_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "scale_prices_set_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      scale_list_start: {
        Row: {
          only_one: boolean;
          installed_at: string;
        };
        Insert: {
          only_one?: boolean;
          installed_at?: string;
        };
        Update: {
          only_one?: boolean;
          installed_at?: string;
        };
        Relationships: [];
      };
      purchase_orders: {
        Row: {
          market_day: string;
          budget: number | null;
          budget_set: boolean;
          budget_at: string | null;
          updated_at: string;
        };
        Insert: {
          market_day: string;
          budget?: number | null;
          budget_set?: boolean;
          budget_at?: string | null;
          updated_at?: string;
        };
        Update: {
          market_day?: string;
          budget?: number | null;
          budget_set?: boolean;
          budget_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      purchase_order_lines: {
        Row: {
          market_day: string;
          product_id: string;
          crates: number | null;
          calculated_crates: number | null;
          written_at: string;
        };
        Insert: {
          market_day: string;
          product_id: string;
          crates?: number | null;
          calculated_crates?: number | null;
          written_at: string;
        };
        Update: {
          market_day?: string;
          product_id?: string;
          crates?: number | null;
          calculated_crates?: number | null;
          written_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "purchase_order_lines_market_day_fkey";
            columns: ["market_day"];
            isOneToOne: false;
            referencedRelation: "purchase_orders";
            referencedColumns: ["market_day"];
          },
          {
            foreignKeyName: "purchase_order_lines_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["id"];
          },
        ];
      };
      cash_verdicts: {
        Row: {
          id: number;
          shop_id: number;
          day: string;
          at: string;
          status: string;
          difference: number | null;
          missing: string[];
          previous_day: string | null;
          preview: boolean;
          cause: string;
          detail: Json;
          by_owner: boolean;
          figures: Json;
        };
        Insert: {
          id?: never;
          shop_id: number;
          day: string;
          at?: string;
          status: string;
          difference?: number | null;
          missing?: string[];
          previous_day?: string | null;
          preview?: boolean;
          cause: string;
          detail?: Json;
          by_owner?: boolean;
          figures?: Json;
        };
        Update: {
          id?: never;
          shop_id?: number;
          day?: string;
          at?: string;
          status?: string;
          difference?: number | null;
          missing?: string[];
          previous_day?: string | null;
          preview?: boolean;
          cause?: string;
          detail?: Json;
          by_owner?: boolean;
          figures?: Json;
        };
        Relationships: [];
      };
      till_names: {
        Row: {
          did: string;
          name: string;
          created_at: string;
        };
        Insert: {
          did: string;
          name: string;
          created_at?: string;
        };
        Update: {
          did?: string;
          name?: string;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      v_shop_live_inventory: {
        Row: {
          shop_id: number | null;
          shop_name: string | null;
          product_id: string | null;
          product_name: string | null;
          category_bracket: Database["public"]["Enums"]["product_category"] | null;
          is_active: boolean | null;
          is_promo: boolean | null;
          default_crate_weight_grams: number | null;
          current_retail_price_per_kg: number | null;
          remaining_grams: number | null;
          remaining_kg: number | null;
          remaining_crates: number | null;
          last_movement_at: string | null;
        };
        Relationships: [];
      };
      v_daily_shop_sales: {
        Row: {
          day: string | null;
          shop_id: number | null;
          tickets: number | null;
          line_items: number | null;
          revenue: number | null;
          avg_basket: number | null;
          gross_margin_eur: number | null;
        };
        Relationships: [];
      };
      v_calendar_events: {
        Row: {
          id: string | null;
          event_date: string | null;
          event_name: string | null;
          demand_multiplier: number | null;
          affected_categories: string[] | null;
          affected_product_ids: string[] | null;
          affected_product_patterns: string[] | null;
          shops_closed: boolean | null;
          created_at: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      record_sale: {
        Args: {
          p_shop_id: number;
          p_payment_method: Database["public"]["Enums"]["payment_method"];
          p_items: Json;
          p_sale_id?: string;
          p_sold_at?: string;
          p_device_id?: string;
        };
        Returns: Json;
      };
      approve_stock_transfer: {
        Args: { transfer_id: string };
        Returns: Json;
      };
      reject_stock_transfer: {
        Args: { transfer_id: string; p_reason?: string };
        Returns: Json;
      };
      request_stock_transfer: {
        Args: {
          p_from_shop_id: number;
          p_to_shop_id: number;
          p_product_id: string;
          p_crates_requested: number;
          p_requested_by?: string;
        };
        Returns: Json;
      };
      ingest_parsed_invoice: {
        Args: { p_payload: Json };
        Returns: Json;
      };
      record_unloading_event: {
        Args: {
          p_invoice_line_id: string;
          p_shop_id: number;
          p_confirmed_crates: number;
          p_ai_detected_crates?: number;
          p_photo_url?: string;
        };
        Returns: Json;
      };
      delete_unloading_event: {
        Args: { p_event_id: string };
        Returns: Json;
      };
      publish_invoice_lines: {
        Args: { p_items: Json };
        Returns: Json;
      };
      create_manual_item: {
        Args: { p_payload: Json };
        Returns: Json;
      };
      inventory_snapshot: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      daily_shop_sales: {
        Args: { p_from: string; p_to: string };
        Returns: {
          day: string;
          shop_id: number;
          tickets: number;
          line_items: number;
          revenue: number;
          avg_basket: number;
          gross_margin_eur: number;
        }[];
      };
      report_sales_by_product_shop: {
        Args: { p_day: string };
        Returns: {
          product_id: string;
          product_name: string;
          category_bracket: Database["public"]["Enums"]["product_category"];
          shop_id: number;
          grams_sold: number;
          revenue: number;
          cost_eur: number;
          gross_margin_eur: number;
          lines_without_cost: number;
          cost_known_revenue: number;
        }[];
      };
      daily_spoilage: {
        Args: { p_day: string };
        Returns: { shop_id: number; product_id: string; product_name: string; grams: number }[];
      };
      forecast_inputs: {
        Args: { p_day: string };
        Returns: {
          product_id: string;
          product_name: string;
          category_bracket: Database["public"]["Enums"]["product_category"];
          default_crate_weight_grams: number;
          grams_sold_7d: number;
          open_days_7d: number;
          current_stock_grams: number;
          configured_baseline_crates: number | null;
          historical_baseline_crates: number | null;
        }[];
      };
      try_start_cron_run: {
        Args: { p_job_name: string; p_run_date: string };
        Returns: boolean;
      };
      finish_cron_run: {
        Args: { p_job_name: string; p_run_date: string; p_status: string; p_details?: Json };
        Returns: undefined;
      };
      claim_webhook_event: {
        Args: { p_source: string; p_event_id: string };
        Returns: boolean;
      };
      begin_pin_attempt: {
        Args: { p_client_key: string; p_trusted?: boolean };
        Returns: Json;
      };
      mark_pin_attempt_succeeded: {
        Args: { p_attempt_id: number };
        Returns: undefined;
      };
      daily_price_mismatches: {
        Args: { p_day: string };
        Returns: {
          shop_id: number;
          product_id: string;
          product_name: string;
          sold_price_per_kg: number;
          list_price_per_kg: number;
          lines: number;
        }[];
      };
      daily_costed_sales: {
        Args: { p_from: string; p_to: string };
        Returns: {
          day: string;
          shop_id: number;
          cost_known_revenue: number;
          margin: number;
          lines_without_cost: number;
        }[];
      };
      day_close: {
        Args: { p_day: string; p_report_time?: string };
        Returns: Json;
      };
      stock_history: {
        Args: { p_from: string; p_to: string };
        Returns: Json;
      };
      set_shop_closed_weekdays: {
        Args: { p_shop_id: number; p_weekdays: number[] };
        Returns: undefined;
      };
      mark_shop_not_opened: {
        Args: { p_shop_id: number; p_day: string; p_did_not_open: boolean };
        Returns: undefined;
      };
      restart_shop_stock: {
        Args: { p_shop_id: number };
        Returns: Json;
      };
      stock_currency: {
        Args: { p_day: string };
        Returns: Json;
      };
      feature_settings_snapshot: {
        Args: { p_history?: number };
        Returns: Json;
      };
      set_feature_settings: {
        Args: { p_changes: Json; p_expected_revision: number; p_changed_by: string; p_changed_from?: string };
        Returns: Json;
      };
      create_manual_item_once: {
        Args: { p_request_id: string; p_payload: Json };
        Returns: Json;
      };
      record_spoilage: {
        Args: {
          p_event_id: string;
          p_shop_id: number;
          p_product_id: string;
          p_grams?: number;
          p_note?: string;
          p_units?: number;
          p_happened_at?: string;
        };
        Returns: Json;
      };
      void_spoilage: {
        Args: { p_event_id: string };
        Returns: Json;
      };
      shop_day_sales: {
        Args: { p_from: string; p_to: string };
        Returns: Json;
      };
      product_day_sales: {
        Args: { p_day: string };
        Returns: Json;
      };
      product_stock: {
        Args: { p_shop_id: number; p_product_id: string };
        Returns: Json;
      };
      close_leftover_lines: {
        Args: { p_invoice_line_ids: string[]; p_reason: string };
        Returns: number;
      };
      close_leftover_line: {
        Args: { p_invoice_line_id: string; p_reason: string };
        Returns: undefined;
      };
      set_product_price: {
        Args: { p_product_id: string; p_price: Json };
        Returns: Json;
      };
      price_book: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      submit_till_event: {
        Args: { p_event: Json };
        Returns: Json;
      };
      day_counts: {
        Args: { p_from: string; p_to: string };
        Returns: Json;
      };
      void_stock_counts: {
        Args: { p_count_ids: string[] };
        Returns: Json;
      };
      void_scale_booking: {
        Args: { p_booking_id: string };
        Returns: Json;
      };
      till_seen: {
        Args: { p_shop_id: number; p_device_id: string; p_as_of: string; p_waiting: string[]; p_session?: string };
        Returns: boolean;
      };
      cash_days: {
        Args: { p_shop_id: number; p_from: string; p_to: string };
        Returns: Json;
      };
      preview_cash_count: {
        Args: { p_event: Json };
        Returns: Json;
      };
      void_cash_count: {
        Args: { p_count_id: string };
        Returns: Json;
      };
      answer_silent_tablet: {
        Args: { p_count_id: string; p_answer: string };
        Returns: Json;
      };
      till_snapshot: {
        Args: { p_shop_id?: number };
        Returns: Json;
      };
      closing_info: {
        Args: { p_shop_id: number; p_day: string };
        Returns: Json;
      };
      closing_overview: {
        Args: { p_day: string };
        Returns: Json;
      };
      scale_price_status: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      save_purchase_order: {
        Args: { p_market_day: string; p_changes: Json };
        Returns: Json;
      };
      set_usual_order: {
        Args: { p_product_id: string; p_weekday: number; p_crates: number };
        Returns: undefined;
      };
      buying_inputs: {
        Args: { p_day: string };
        Returns: Json;
      };
      set_min_units: {
        Args: { p_product_id: string; p_min_units: number };
        Returns: undefined;
      };
      set_draft_sold_by: {
        Args: {
          p_invoice_line_id: string;
          p_sold_by: string;
          p_units_per_case?: number;
          p_total_weight_grams?: number;
          p_category_bracket?: Database["public"]["Enums"]["product_category"];
        };
        Returns: Json;
      };
      note_cash_preview: {
        Args: { p_event: Json };
        Returns: Json;
      };
      claim_till_name: {
        Args: { p_did: string; p_name: string };
        Returns: string;
      };
      typed_against_tickets: {
        Args: { p_shop_id: number; p_from: string; p_to: string };
        Returns: Json;
      };
    };
    Enums: {
      product_category: "Fruta" | "Verdura" | "Hortaliza" | "Frutos Secos" | "Otros" | "Envasados";
      invoice_status: "draft" | "published";
      movement_type: "unloading" | "sale" | "transfer_in" | "transfer_out" | "spoilage" | "count";
      transfer_status: "pending" | "approved" | "rejected";
      payment_method: "cash" | "card" | "bizum";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type PublicSchema = Database["public"];

export type Tables<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Row"];
export type TablesInsert<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Insert"];
export type TablesUpdate<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Update"];
export type Views<T extends keyof PublicSchema["Views"]> = PublicSchema["Views"][T]["Row"];
export type Enums<T extends keyof PublicSchema["Enums"]> = PublicSchema["Enums"][T];
export type RpcArgs<T extends keyof PublicSchema["Functions"]> = PublicSchema["Functions"][T]["Args"];
export type RpcReturns<T extends keyof PublicSchema["Functions"]> = PublicSchema["Functions"][T]["Returns"];
