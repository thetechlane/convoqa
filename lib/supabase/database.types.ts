export type PlanId = "free" | "starter" | "pro" | "agency";
export type MemberRole = "owner" | "member";
export type MemberStatus = "invited" | "active" | "revoked";
export type BotStatus = "draft" | "crawling" | "ready" | "error" | "paused";
export type SourceKind = "url" | "pdf" | "docx" | "qa";
export type SourceStatus = "pending" | "fetching" | "ready" | "error" | "skipped";
export type JobKind =
  | "discover"
  | "fetch_page"
  | "embed_source"
  | "resync_source"
  | "recrawl_all"
  | "demo_expire";
export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type ConversationChannel = "web" | "whatsapp" | "demo" | "playground";
export type ConversationStatus = "open" | "closed";
export type MessageRole = "user" | "assistant" | "agent";
export type UnansweredStatus = "open" | "trained" | "dismissed";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

type WorkspaceRow = {
  id: string;
  name: string;
  slug: string;
  plan: PlanId;
  created_at: string;
  updated_at: string;
};

type MemberRow = {
  id: string;
  workspace_id: string;
  user_id: string | null;
  email: string;
  role: MemberRole;
  status: MemberStatus;
  invite_token_hash: string | null;
  invited_by: string | null;
  created_at: string;
  accepted_at: string | null;
};

type SubscriptionRow = {
  id: string;
  workspace_id: string;
  provider: "none" | "stripe" | "razorpay" | "paypal";
  provider_customer_id: string | null;
  provider_subscription_id: string | null;
  plan: PlanId;
  billing_interval: "none" | "month" | "year";
  status: "free" | "active" | "past_due" | "canceled" | "incomplete";
  currency: "usd" | "inr";
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  created_at: string;
  updated_at: string;
};

type AuditRow = {
  id: string;
  workspace_id: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
};

type UsageRow = {
  plan: string;
  bots: number;
  pages: number;
  messages: number;
  bot_cap: number;
  page_cap: number;
  message_cap: number;
};

type BotRow = {
  id: string;
  workspace_id: string | null;
  name: string;
  website_url: string | null;
  status: BotStatus;
  persona: string;
  tone: string;
  welcome_message: string;
  fallback_message: string;
  suggested_questions: Json;
  primary_color: string;
  position: "left" | "right";
  avatar_url: string | null;
  launcher_text: string;
  show_branding: boolean;
  custom_logo_url: string | null;
  widget_host: string | null;
  allowed_domains: string[];
  lead_capture_enabled: boolean;
  lead_after_messages: number;
  lead_intent_keywords: string[];
  lead_fields: Json;
  lead_webhook_url: string | null;
  is_demo: boolean;
  demo_expires_at: string | null;
  created_at: string;
  updated_at: string;
};

type SourceRow = {
  id: string;
  workspace_id: string | null;
  bot_id: string;
  kind: SourceKind;
  url: string | null;
  title: string;
  storage_path: string | null;
  status: SourceStatus;
  error: string | null;
  content_hash: string | null;
  body: string | null;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
};

type ChunkRow = {
  id: string;
  workspace_id: string | null;
  bot_id: string;
  source_id: string;
  chunk_index: number;
  content: string;
  token_count: number;
  embedding: number[] | null;
  source_url: string | null;
  title: string | null;
  created_at: string;
};

type JobRow = {
  id: string;
  workspace_id: string | null;
  bot_id: string | null;
  kind: JobKind;
  payload: Json;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  run_after: string;
  locked_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

type LlmCallRow = {
  id: string;
  workspace_id: string | null;
  bot_id: string | null;
  purpose: "embed" | "chat";
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  cost_usd: number;
  latency_ms: number;
  status: "ok" | "error";
  error: string | null;
  created_at: string;
};

export type Database = {
  public: {
    Tables: {
      workspaces: {
        Row: WorkspaceRow;
        Insert: {
          id?: string;
          name: string;
          slug: string;
          plan?: PlanId;
        };
        Update: {
          name?: string;
          plan?: PlanId;
        };
        Relationships: [];
      };
      workspace_members: {
        Row: MemberRow;
        Insert: {
          id?: string;
          workspace_id: string;
          user_id?: string | null;
          email: string;
          role: MemberRole;
          status?: MemberStatus;
          invite_token_hash?: string | null;
          invited_by?: string | null;
          accepted_at?: string | null;
        };
        Update: {
          role?: MemberRole;
          status?: MemberStatus;
          invite_token_hash?: string | null;
          user_id?: string | null;
          accepted_at?: string | null;
        };
        Relationships: [];
      };
      subscriptions: {
        Row: SubscriptionRow;
        Insert: {
          workspace_id: string;
          plan?: PlanId;
          provider?: SubscriptionRow["provider"];
          status?: SubscriptionRow["status"];
          currency?: SubscriptionRow["currency"];
          billing_interval?: SubscriptionRow["billing_interval"];
        };
        Update: Partial<SubscriptionRow>;
        Relationships: [];
      };
      audit_log: {
        Row: AuditRow;
        Insert: {
          workspace_id: string;
          actor_id?: string | null;
          action: string;
          entity_type: string;
          entity_id?: string | null;
          metadata?: Record<string, unknown>;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      bots: {
        Row: BotRow;
        Insert: {
          workspace_id?: string | null;
          name: string;
          website_url?: string | null;
          status?: BotStatus;
          persona?: string;
          tone?: string;
          welcome_message?: string;
          fallback_message?: string;
          is_demo?: boolean;
          demo_expires_at?: string | null;
        };
        Update: {
          name?: string;
          website_url?: string | null;
          status?: BotStatus;
          persona?: string;
          tone?: string;
          welcome_message?: string;
          fallback_message?: string;
          suggested_questions?: Json;
          primary_color?: string;
          position?: "left" | "right";
          avatar_url?: string | null;
          launcher_text?: string;
          show_branding?: boolean;
          custom_logo_url?: string | null;
          widget_host?: string | null;
          allowed_domains?: string[];
          lead_capture_enabled?: boolean;
          lead_after_messages?: number;
          lead_intent_keywords?: string[];
          lead_fields?: Json;
          lead_webhook_url?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      sources: {
        Row: SourceRow;
        Insert: {
          workspace_id?: string | null;
          bot_id: string;
          kind: SourceKind;
          title: string;
          url?: string | null;
          storage_path?: string | null;
          status?: SourceStatus;
          error?: string | null;
          content_hash?: string | null;
          body?: string | null;
          last_synced_at?: string | null;
        };
        Update: {
          title?: string;
          url?: string | null;
          storage_path?: string | null;
          status?: SourceStatus;
          error?: string | null;
          content_hash?: string | null;
          body?: string | null;
          last_synced_at?: string | null;
        };
        Relationships: [];
      };
      chunks: {
        Row: ChunkRow;
        Insert: {
          workspace_id: string;
          bot_id: string;
          source_id: string;
          chunk_index: number;
          content: string;
          token_count: number;
          embedding?: number[] | null;
          source_url?: string | null;
          title?: string | null;
        };
        Update: {
          embedding?: number[] | null;
          content?: string;
          token_count?: number;
        };
        Relationships: [];
      };
      jobs: {
        Row: JobRow;
        Insert: {
          workspace_id?: string | null;
          bot_id?: string | null;
          kind: JobKind;
          payload?: Json;
          status?: JobStatus;
          run_after?: string;
          last_error?: string | null;
        };
        Update: {
          status?: JobStatus;
          payload?: Json;
          locked_at?: string | null;
          last_error?: string | null;
          run_after?: string;
        };
        Relationships: [];
      };
      llm_calls: {
        Row: LlmCallRow;
        Insert: {
          workspace_id?: string | null;
          bot_id: string;
          purpose: "embed" | "chat";
          model: string;
          prompt_tokens: number;
          completion_tokens: number;
          cost_usd: number;
          latency_ms: number;
          status: "ok" | "error";
          error?: string | null;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      conversations: {
        Row: {
          id: string;
          workspace_id: string | null;
          bot_id: string;
          channel: ConversationChannel;
          visitor_id: string | null;
          visitor_token_hash: string | null;
          external_id: string | null;
          status: ConversationStatus;
          human_takeover: boolean;
          taken_over_by: string | null;
          message_count: number;
          lead_prompted: boolean;
          last_message_at: string;
          created_at: string;
        };
        Insert: {
          workspace_id?: string | null;
          bot_id: string;
          channel: ConversationChannel;
          visitor_id?: string | null;
          visitor_token_hash?: string | null;
          external_id?: string | null;
          status?: ConversationStatus;
          human_takeover?: boolean;
        };
        Update: {
          message_count?: number;
          last_message_at?: string;
          status?: ConversationStatus;
          lead_prompted?: boolean;
          human_takeover?: boolean;
          taken_over_by?: string | null;
          external_id?: string | null;
        };
        Relationships: [];
      };
      messages: {
        Row: {
          id: string;
          conversation_id: string;
          workspace_id: string | null;
          bot_id: string;
          role: MessageRole;
          content: string;
          citations: Json;
          confidence: number | null;
          model: string | null;
          prompt_tokens: number | null;
          completion_tokens: number | null;
          created_at: string;
        };
        Insert: {
          conversation_id: string;
          workspace_id?: string | null;
          bot_id: string;
          role: MessageRole;
          content: string;
          citations?: Json;
          confidence?: number | null;
          model?: string | null;
          prompt_tokens?: number | null;
          completion_tokens?: number | null;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      leads: {
        Row: {
          id: string;
          workspace_id: string | null;
          bot_id: string;
          conversation_id: string | null;
          channel: ConversationChannel;
          name: string | null;
          email: string | null;
          phone: string | null;
          custom_fields: Json;
          trigger: "after_n" | "intent" | "fallback" | "limit" | "manual";
          created_at: string;
        };
        Insert: {
          workspace_id: string;
          bot_id: string;
          conversation_id?: string | null;
          channel: ConversationChannel;
          name?: string | null;
          email?: string | null;
          phone?: string | null;
          custom_fields?: Json;
          trigger: "after_n" | "intent" | "fallback" | "limit" | "manual";
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      unanswered_questions: {
        Row: {
          id: string;
          workspace_id: string | null;
          bot_id: string;
          conversation_id: string | null;
          question: string;
          status: UnansweredStatus;
          trained_source_id: string | null;
          created_at: string;
        };
        Insert: {
          workspace_id?: string | null;
          bot_id: string;
          conversation_id?: string | null;
          question: string;
          status?: UnansweredStatus;
          trained_source_id?: string | null;
        };
        Update: {
          status?: UnansweredStatus;
          trained_source_id?: string | null;
        };
        Relationships: [];
      };
      usage_counters: {
        Row: {
          workspace_id: string;
          period_start: string;
          messages_count: number;
          limit_notified_at: string | null;
        };
        Insert: {
          workspace_id: string;
          period_start: string;
          messages_count?: number;
          limit_notified_at?: string | null;
        };
        Update: {
          messages_count?: number;
          limit_notified_at?: string | null;
        };
        Relationships: [];
      };
      whatsapp_connections: {
        Row: {
          id: string;
          workspace_id: string;
          bot_id: string;
          phone_number_id: string;
          waba_id: string;
          display_phone: string;
          access_token_ciphertext: string;
          access_token_iv: string;
          status: "connected" | "disabled" | "error";
          created_at: string;
          updated_at: string;
        };
        Insert: {
          workspace_id: string;
          bot_id: string;
          phone_number_id: string;
          waba_id: string;
          display_phone: string;
          access_token_ciphertext: string;
          access_token_iv: string;
          status?: "connected" | "disabled" | "error";
        };
        Update: {
          phone_number_id?: string;
          waba_id?: string;
          display_phone?: string;
          access_token_ciphertext?: string;
          access_token_iv?: string;
          status?: "connected" | "disabled" | "error";
        };
        Relationships: [];
      };
      rate_limits: {
        Row: {
          bucket_key: string;
          window_start: string;
          count: number;
        };
        Insert: {
          bucket_key: string;
          window_start: string;
          count: number;
        };
        Update: {
          count?: number;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      create_workspace: {
        Args: { p_name: string; p_slug: string };
        Returns: string;
      };
      rename_workspace: {
        Args: { p_workspace_id: string; p_name: string };
        Returns: undefined;
      };
      accept_invite: {
        Args: { p_token: string };
        Returns: string;
      };
      workspace_usage: {
        Args: { p_workspace_id: string };
        Returns: UsageRow[];
      };
      claim_jobs: {
        Args: { p_limit: number; p_workspace_id?: string | null };
        Returns: JobRow[];
      };
      bump_crawl_progress: {
        Args: {
          p_job_id: string;
          p_found: number;
          p_done: number;
          p_failed: number;
          p_current_url?: string | null;
        };
        Returns: undefined;
      };
      consume_message: {
        Args: { p_workspace_id: string };
        Returns: { allowed: boolean; messages: number; message_cap: number }[];
      };
      match_chunks: {
        Args: {
          p_bot_id: string;
          p_query: string;
          p_match_count: number;
          p_min_similarity: number;
        };
        Returns: {
          id: string;
          content: string;
          source_url: string | null;
          title: string | null;
          similarity: number;
        }[];
      };
      claim_limit_notification: {
        Args: { p_workspace_id: string };
        Returns: boolean;
      };
    };
  };
};
