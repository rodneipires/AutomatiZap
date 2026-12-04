-- ============================================================
-- AutomatiZap: instalação completa do banco (7 migrations)
--
-- Uso: num projeto Supabase NOVO, abra o SQL Editor, cole este
-- arquivo inteiro e clique em Run. Rode uma única vez.
--
-- Arquivo gerado: é a concatenação, em ordem, de
-- supabase/migrations/*.sql (001_extensions_and_types.sql até 007_realtime.sql).
-- Não edite aqui. Para mudar o banco, crie uma nova migration e
-- rode: npm run db:bundle
-- ============================================================


-- ============================================================
-- 001_extensions_and_types.sql
-- ============================================================

-- ============================================================
-- 001 · Extensões e tipos
-- ============================================================
--
-- uuid-ossp: geração de UUIDs; vector (pgvector): busca semântica da base
-- de conhecimento da IA. pgcrypto e as demais já vêm em todo projeto Supabase.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
-- vector fica em public: a coluna ai_knowledge_chunks.embedding e as funções
-- de busca usam o tipo public.vector.
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
-- btree_gist: permite a restrição que impede agendamentos sobrepostos (appointments_no_overlap).
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- Papel de um membro dentro da conta.
CREATE TYPE public.account_role_enum AS ENUM (
    'owner',
    'admin',
    'agent',
    'viewer'
);


-- ============================================================
-- 002_tables.sql
-- ============================================================

-- ============================================================
-- 002 · Tabelas
-- ============================================================
--
-- Todas as tabelas com colunas, chaves, restrições e índices, agrupadas por
-- área do sistema. As chaves estrangeiras ficam no fim do arquivo, depois que
-- todas as tabelas existem. RLS é habilitado em todas as tabelas aqui; as
-- políticas estão em 005_rls_policies.sql.
-- ============================================================


-- ============================================================
-- Contas, equipe e integrações
-- ============================================================

-- ---------- accounts ----------

CREATE TABLE public.accounts (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    name text NOT NULL,
    owner_user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    default_currency text DEFAULT 'USD'::text NOT NULL,
    CONSTRAINT accounts_default_currency_format CHECK ((default_currency ~ '^[A-Z]{3}$'::text))
);

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX idx_accounts_one_per_owner ON public.accounts USING btree (owner_user_id);

ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;

-- ---------- profiles ----------

CREATE TABLE public.profiles (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    full_name text NOT NULL,
    email text NOT NULL,
    avatar_url text,
    role text DEFAULT 'user'::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    beta_features text[] DEFAULT ARRAY[]::text[] NOT NULL,
    account_id uuid NOT NULL,
    account_role public.account_role_enum NOT NULL
);

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_user_id_key UNIQUE (user_id);

CREATE INDEX idx_profiles_account_role ON public.profiles USING btree (account_id, account_role);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- ---------- account_invitations ----------

CREATE TABLE public.account_invitations (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    account_id uuid NOT NULL,
    token_hash text NOT NULL,
    role public.account_role_enum NOT NULL,
    created_by_user_id uuid,
    label text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    accepted_at timestamp with time zone,
    accepted_by_user_id uuid,
    CONSTRAINT account_invitations_role_check CHECK ((role <> 'owner'::public.account_role_enum))
);

ALTER TABLE ONLY public.account_invitations
    ADD CONSTRAINT account_invitations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.account_invitations
    ADD CONSTRAINT account_invitations_token_hash_key UNIQUE (token_hash);

CREATE INDEX idx_account_invitations_account_pending ON public.account_invitations USING btree (account_id, expires_at) WHERE (accepted_at IS NULL);

ALTER TABLE public.account_invitations ENABLE ROW LEVEL SECURITY;

-- ---------- member_presence ----------

CREATE TABLE public.member_presence (
    user_id uuid NOT NULL,
    account_id uuid NOT NULL,
    status text DEFAULT 'online'::text NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT member_presence_status_check CHECK ((status = ANY (ARRAY['online'::text, 'away'::text])))
);

ALTER TABLE ONLY public.member_presence
    ADD CONSTRAINT member_presence_pkey PRIMARY KEY (user_id);

CREATE INDEX member_presence_account_idx ON public.member_presence USING btree (account_id);

ALTER TABLE public.member_presence ENABLE ROW LEVEL SECURITY;

-- ---------- notifications ----------

CREATE TABLE public.notifications (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    account_id uuid NOT NULL,
    user_id uuid NOT NULL,
    type text DEFAULT 'conversation_assigned'::text NOT NULL,
    conversation_id uuid,
    contact_id uuid,
    actor_user_id uuid,
    actor_name text,
    contact_name text,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT notifications_type_check CHECK ((type = 'conversation_assigned'::text))
);

ALTER TABLE ONLY public.notifications REPLICA IDENTITY FULL;

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);

CREATE INDEX idx_notifications_user_created ON public.notifications USING btree (user_id, created_at DESC);

CREATE INDEX idx_notifications_user_unread ON public.notifications USING btree (user_id) WHERE (read_at IS NULL);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- ---------- api_keys ----------

CREATE TABLE public.api_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    created_by uuid,
    name text NOT NULL,
    key_prefix text NOT NULL,
    key_hash text NOT NULL,
    scopes text[] DEFAULT '{}'::text[] NOT NULL,
    last_used_at timestamp with time zone,
    expires_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_key_hash_key UNIQUE (key_hash);

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_pkey PRIMARY KEY (id);

CREATE INDEX api_keys_account_id_idx ON public.api_keys USING btree (account_id);

CREATE INDEX api_keys_key_hash_idx ON public.api_keys USING btree (key_hash);

ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;

-- ---------- webhook_endpoints ----------

CREATE TABLE public.webhook_endpoints (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    created_by uuid,
    url text NOT NULL,
    secret text NOT NULL,
    events text[] DEFAULT '{}'::text[] NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    last_delivery_at timestamp with time zone,
    failure_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.webhook_endpoints
    ADD CONSTRAINT webhook_endpoints_pkey PRIMARY KEY (id);

CREATE INDEX webhook_endpoints_account_id_idx ON public.webhook_endpoints USING btree (account_id);

ALTER TABLE public.webhook_endpoints ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- Contatos
-- ============================================================

-- ---------- contacts ----------

CREATE TABLE public.contacts (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    phone text NOT NULL,
    name text,
    email text,
    company text,
    avatar_url text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    account_id uuid NOT NULL,
    phone_normalized text GENERATED ALWAYS AS (regexp_replace(phone, '\D'::text, ''::text, 'g'::text)) STORED,
    marketing_opted_out boolean DEFAULT false NOT NULL,
    marketing_opted_out_at timestamp with time zone,
    wa_user_id text,
    wa_parent_user_id text
);

ALTER TABLE ONLY public.contacts
    ADD CONSTRAINT contacts_pkey PRIMARY KEY (id);

CREATE INDEX idx_contacts_account ON public.contacts USING btree (account_id);

CREATE UNIQUE INDEX idx_contacts_account_phone_normalized ON public.contacts USING btree (account_id, phone_normalized) WHERE (phone_normalized <> ''::text);

CREATE UNIQUE INDEX idx_contacts_account_wa_user_id ON public.contacts USING btree (account_id, wa_user_id) WHERE (wa_user_id IS NOT NULL);

CREATE INDEX idx_contacts_phone ON public.contacts USING btree (phone);

CREATE INDEX idx_contacts_user_id ON public.contacts USING btree (user_id);

ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;

-- ---------- tags ----------

CREATE TABLE public.tags (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    color text DEFAULT '#3b82f6'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    account_id uuid NOT NULL
);

ALTER TABLE ONLY public.tags
    ADD CONSTRAINT tags_pkey PRIMARY KEY (id);

CREATE INDEX idx_tags_account ON public.tags USING btree (account_id);

ALTER TABLE public.tags ENABLE ROW LEVEL SECURITY;

-- ---------- contact_tags ----------

CREATE TABLE public.contact_tags (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    contact_id uuid NOT NULL,
    tag_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

ALTER TABLE ONLY public.contact_tags
    ADD CONSTRAINT contact_tags_contact_id_tag_id_key UNIQUE (contact_id, tag_id);

ALTER TABLE ONLY public.contact_tags
    ADD CONSTRAINT contact_tags_pkey PRIMARY KEY (id);

CREATE INDEX idx_contact_tags_contact ON public.contact_tags USING btree (contact_id);

CREATE INDEX idx_contact_tags_tag ON public.contact_tags USING btree (tag_id);

ALTER TABLE public.contact_tags ENABLE ROW LEVEL SECURITY;

-- ---------- custom_fields ----------

CREATE TABLE public.custom_fields (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    field_name text NOT NULL,
    field_type text DEFAULT 'text'::text NOT NULL,
    field_options jsonb,
    created_at timestamp with time zone DEFAULT now(),
    account_id uuid NOT NULL
);

ALTER TABLE ONLY public.custom_fields
    ADD CONSTRAINT custom_fields_pkey PRIMARY KEY (id);

CREATE INDEX idx_custom_fields_account ON public.custom_fields USING btree (account_id);

ALTER TABLE public.custom_fields ENABLE ROW LEVEL SECURITY;

-- ---------- contact_custom_values ----------

CREATE TABLE public.contact_custom_values (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    contact_id uuid NOT NULL,
    custom_field_id uuid NOT NULL,
    value text,
    created_at timestamp with time zone DEFAULT now()
);

ALTER TABLE ONLY public.contact_custom_values
    ADD CONSTRAINT contact_custom_values_contact_id_custom_field_id_key UNIQUE (contact_id, custom_field_id);

ALTER TABLE ONLY public.contact_custom_values
    ADD CONSTRAINT contact_custom_values_pkey PRIMARY KEY (id);

ALTER TABLE public.contact_custom_values ENABLE ROW LEVEL SECURITY;

-- ---------- contact_notes ----------

CREATE TABLE public.contact_notes (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    contact_id uuid NOT NULL,
    user_id uuid NOT NULL,
    note_text text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    account_id uuid NOT NULL
);

ALTER TABLE ONLY public.contact_notes
    ADD CONSTRAINT contact_notes_pkey PRIMARY KEY (id);

CREATE INDEX idx_contact_notes_account ON public.contact_notes USING btree (account_id);

ALTER TABLE public.contact_notes ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- WhatsApp, conversas e mensagens
-- ============================================================

-- ---------- whatsapp_config ----------

CREATE TABLE public.whatsapp_config (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    phone_number_id text NOT NULL,
    waba_id text,
    access_token text NOT NULL,
    verify_token text,
    status text DEFAULT 'disconnected'::text NOT NULL,
    connected_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    registered_at timestamp with time zone,
    subscribed_apps_at timestamp with time zone,
    last_registration_error text,
    account_id uuid NOT NULL,
    business_id text,
    onboarding_method text DEFAULT 'manual'::text NOT NULL,
    is_coexistence boolean DEFAULT false NOT NULL,
    coexistence_sync_status text,
    display_phone_number text,
    verified_name text,
    quality_event text,
    messaging_limit_tier text,
    quality_updated_at timestamp with time zone,
    quality_rating text,
    CONSTRAINT whatsapp_config_onboarding_method_check CHECK ((onboarding_method = ANY (ARRAY['manual'::text, 'embedded_signup'::text]))),
    CONSTRAINT whatsapp_config_status_check CHECK ((status = ANY (ARRAY['connected'::text, 'disconnected'::text])))
);

ALTER TABLE ONLY public.whatsapp_config
    ADD CONSTRAINT whatsapp_config_account_id_key UNIQUE (account_id);

ALTER TABLE ONLY public.whatsapp_config
    ADD CONSTRAINT whatsapp_config_phone_number_id_key UNIQUE (phone_number_id);

ALTER TABLE ONLY public.whatsapp_config
    ADD CONSTRAINT whatsapp_config_pkey PRIMARY KEY (id);

CREATE INDEX idx_whatsapp_config_account ON public.whatsapp_config USING btree (account_id);

CREATE INDEX idx_whatsapp_config_registered_at ON public.whatsapp_config USING btree (registered_at) WHERE (registered_at IS NULL);

ALTER TABLE public.whatsapp_config ENABLE ROW LEVEL SECURITY;

-- ---------- conversations ----------

CREATE TABLE public.conversations (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    contact_id uuid NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    assigned_agent_id uuid,
    last_message_text text,
    last_message_at timestamp with time zone,
    unread_count integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    account_id uuid NOT NULL,
    ai_autoreply_disabled boolean DEFAULT false NOT NULL,
    ai_reply_count integer DEFAULT 0 NOT NULL,
    ai_handoff_summary text,
    CONSTRAINT conversations_status_check CHECK ((status = ANY (ARRAY['open'::text, 'pending'::text, 'closed'::text])))
);

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_pkey PRIMARY KEY (id);

CREATE INDEX idx_conversations_account ON public.conversations USING btree (account_id);

CREATE UNIQUE INDEX idx_conversations_account_contact ON public.conversations USING btree (account_id, contact_id);

CREATE INDEX idx_conversations_contact_id ON public.conversations USING btree (contact_id);

CREATE INDEX idx_conversations_user_id ON public.conversations USING btree (user_id);

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;

-- ---------- messages ----------

CREATE TABLE public.messages (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    conversation_id uuid NOT NULL,
    sender_type text NOT NULL,
    sender_id uuid,
    content_type text DEFAULT 'text'::text NOT NULL,
    content_text text,
    media_url text,
    template_name text,
    message_id text,
    status text DEFAULT 'sent'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    reply_to_message_id uuid,
    interactive_reply_id text,
    ai_generated boolean DEFAULT false NOT NULL,
    interactive_payload jsonb,
    deleted_at timestamp with time zone,
    edited_at timestamp with time zone,
    template_components jsonb,
    media_mime_type text,
    ai_transcript text,
    CONSTRAINT messages_content_type_check CHECK ((content_type = ANY (ARRAY['text'::text, 'image'::text, 'document'::text, 'audio'::text, 'video'::text, 'location'::text, 'template'::text, 'interactive'::text]))),
    CONSTRAINT messages_sender_type_check CHECK ((sender_type = ANY (ARRAY['customer'::text, 'agent'::text, 'bot'::text]))),
    CONSTRAINT messages_status_check CHECK ((status = ANY (ARRAY['sending'::text, 'sent'::text, 'delivered'::text, 'read'::text, 'failed'::text])))
);

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);

CREATE INDEX idx_messages_conversation ON public.messages USING btree (conversation_id);

CREATE INDEX idx_messages_message_id ON public.messages USING btree (message_id);

CREATE INDEX idx_messages_reply_to ON public.messages USING btree (reply_to_message_id) WHERE (reply_to_message_id IS NOT NULL);

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- ---------- message_reactions ----------

CREATE TABLE public.message_reactions (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    message_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    actor_type text NOT NULL,
    actor_id uuid,
    emoji text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT message_reactions_actor_type_check CHECK ((actor_type = ANY (ARRAY['customer'::text, 'agent'::text])))
);

ALTER TABLE ONLY public.message_reactions
    ADD CONSTRAINT message_reactions_message_id_actor_type_actor_id_key UNIQUE (message_id, actor_type, actor_id);

ALTER TABLE ONLY public.message_reactions
    ADD CONSTRAINT message_reactions_pkey PRIMARY KEY (id);

CREATE INDEX idx_message_reactions_conversation ON public.message_reactions USING btree (conversation_id);

CREATE INDEX idx_message_reactions_message ON public.message_reactions USING btree (message_id);

ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;

-- ---------- message_templates ----------

CREATE TABLE public.message_templates (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    category text DEFAULT 'Marketing'::text NOT NULL,
    language text DEFAULT 'en_US'::text,
    header_type text,
    header_content text,
    body_text text NOT NULL,
    footer_text text,
    buttons jsonb,
    status text DEFAULT 'DRAFT'::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    sample_values jsonb,
    meta_template_id text,
    rejection_reason text,
    quality_score text,
    header_handle text,
    header_media_url text,
    submission_error text,
    last_submitted_at timestamp with time zone,
    account_id uuid NOT NULL,
    header_filename text,
    CONSTRAINT message_templates_buttons_shape_check CHECK (((buttons IS NULL) OR ((jsonb_typeof(buttons) = 'array'::text) AND (jsonb_array_length(buttons) <= 10)))),
    CONSTRAINT message_templates_category_check CHECK ((category = ANY (ARRAY['Marketing'::text, 'Utility'::text, 'Authentication'::text]))),
    CONSTRAINT message_templates_header_type_check CHECK ((header_type = ANY (ARRAY['text'::text, 'image'::text, 'video'::text, 'document'::text]))),
    CONSTRAINT message_templates_quality_score_check CHECK (((quality_score IS NULL) OR (quality_score = ANY (ARRAY['GREEN'::text, 'YELLOW'::text, 'RED'::text])))),
    CONSTRAINT message_templates_status_meta_check CHECK ((status = ANY (ARRAY['DRAFT'::text, 'PENDING'::text, 'APPROVED'::text, 'REJECTED'::text, 'PAUSED'::text, 'DISABLED'::text, 'IN_APPEAL'::text, 'PENDING_DELETION'::text])))
);

ALTER TABLE ONLY public.message_templates
    ADD CONSTRAINT message_templates_pkey PRIMARY KEY (id);

CREATE INDEX idx_message_templates_account ON public.message_templates USING btree (account_id);

CREATE INDEX idx_message_templates_meta_template_id ON public.message_templates USING btree (meta_template_id) WHERE (meta_template_id IS NOT NULL);

CREATE UNIQUE INDEX message_templates_user_name_language_key ON public.message_templates USING btree (user_id, name, language);

ALTER TABLE public.message_templates ENABLE ROW LEVEL SECURITY;

-- ---------- quick_replies ----------

CREATE TABLE public.quick_replies (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    account_id uuid NOT NULL,
    user_id uuid NOT NULL,
    title text NOT NULL,
    kind text DEFAULT 'text'::text NOT NULL,
    content_text text,
    interactive_payload jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT quick_replies_kind_check CHECK ((kind = ANY (ARRAY['text'::text, 'interactive'::text])))
);

ALTER TABLE ONLY public.quick_replies
    ADD CONSTRAINT quick_replies_pkey PRIMARY KEY (id);

CREATE INDEX idx_quick_replies_account ON public.quick_replies USING btree (account_id);

ALTER TABLE public.quick_replies ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- Funis e negócios
-- ============================================================

-- ---------- pipelines ----------

CREATE TABLE public.pipelines (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    account_id uuid NOT NULL
);

ALTER TABLE ONLY public.pipelines
    ADD CONSTRAINT pipelines_pkey PRIMARY KEY (id);

CREATE INDEX idx_pipelines_account ON public.pipelines USING btree (account_id);

ALTER TABLE public.pipelines ENABLE ROW LEVEL SECURITY;

-- ---------- pipeline_stages ----------

CREATE TABLE public.pipeline_stages (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    pipeline_id uuid NOT NULL,
    name text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    color text DEFAULT '#3b82f6'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

ALTER TABLE ONLY public.pipeline_stages
    ADD CONSTRAINT pipeline_stages_pkey PRIMARY KEY (id);

CREATE INDEX idx_pipeline_stages_pipeline ON public.pipeline_stages USING btree (pipeline_id);

ALTER TABLE public.pipeline_stages ENABLE ROW LEVEL SECURITY;

-- ---------- deals ----------

CREATE TABLE public.deals (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    pipeline_id uuid NOT NULL,
    stage_id uuid NOT NULL,
    contact_id uuid,
    conversation_id uuid,
    title text NOT NULL,
    value numeric(12,2) DEFAULT 0 NOT NULL,
    currency text DEFAULT 'USD'::text,
    notes text,
    expected_close_date date,
    status text DEFAULT 'open'::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    assigned_to uuid,
    account_id uuid NOT NULL,
    CONSTRAINT deals_status_check CHECK ((status = ANY (ARRAY['open'::text, 'won'::text, 'lost'::text])))
);

ALTER TABLE ONLY public.deals
    ADD CONSTRAINT deals_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX deals_one_open_per_contact_pipeline_idx ON public.deals USING btree (contact_id, pipeline_id) WHERE (status = 'open'::text);

CREATE INDEX idx_deals_account ON public.deals USING btree (account_id);

CREATE INDEX idx_deals_assigned_to ON public.deals USING btree (assigned_to);

CREATE INDEX idx_deals_pipeline ON public.deals USING btree (pipeline_id);

CREATE INDEX idx_deals_stage ON public.deals USING btree (stage_id);

ALTER TABLE public.deals ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- Campanhas
-- ============================================================

-- ---------- broadcasts ----------

CREATE TABLE public.broadcasts (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    template_name text NOT NULL,
    template_language text DEFAULT 'en_US'::text NOT NULL,
    template_variables jsonb,
    audience_filter jsonb,
    scheduled_at timestamp with time zone,
    status text DEFAULT 'draft'::text NOT NULL,
    total_recipients integer DEFAULT 0,
    sent_count integer DEFAULT 0,
    delivered_count integer DEFAULT 0,
    read_count integer DEFAULT 0,
    replied_count integer DEFAULT 0,
    failed_count integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    account_id uuid NOT NULL,
    CONSTRAINT broadcasts_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'scheduled'::text, 'sending'::text, 'sent'::text, 'failed'::text])))
);

ALTER TABLE ONLY public.broadcasts
    ADD CONSTRAINT broadcasts_pkey PRIMARY KEY (id);

CREATE INDEX idx_broadcasts_account ON public.broadcasts USING btree (account_id);

ALTER TABLE public.broadcasts ENABLE ROW LEVEL SECURITY;

-- ---------- broadcast_recipients ----------

CREATE TABLE public.broadcast_recipients (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    broadcast_id uuid NOT NULL,
    contact_id uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    sent_at timestamp with time zone,
    delivered_at timestamp with time zone,
    read_at timestamp with time zone,
    replied_at timestamp with time zone,
    error_message text,
    created_at timestamp with time zone DEFAULT now(),
    whatsapp_message_id text,
    CONSTRAINT broadcast_recipients_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'delivered'::text, 'read'::text, 'replied'::text, 'failed'::text])))
);

ALTER TABLE ONLY public.broadcast_recipients
    ADD CONSTRAINT broadcast_recipients_pkey PRIMARY KEY (id);

CREATE INDEX idx_broadcast_recipients_broadcast ON public.broadcast_recipients USING btree (broadcast_id);

CREATE INDEX idx_broadcast_recipients_broadcast_status ON public.broadcast_recipients USING btree (broadcast_id, status);

CREATE UNIQUE INDEX idx_broadcast_recipients_wamid ON public.broadcast_recipients USING btree (whatsapp_message_id) WHERE (whatsapp_message_id IS NOT NULL);

ALTER TABLE public.broadcast_recipients ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- Automações
-- ============================================================

-- ---------- automations ----------

CREATE TABLE public.automations (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    description text,
    trigger_type text NOT NULL,
    trigger_config jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_active boolean DEFAULT false NOT NULL,
    execution_count integer DEFAULT 0 NOT NULL,
    last_executed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    account_id uuid NOT NULL,
    time_based_last_fired_at timestamp with time zone
);

ALTER TABLE ONLY public.automations
    ADD CONSTRAINT automations_pkey PRIMARY KEY (id);

CREATE INDEX idx_automations_account ON public.automations USING btree (account_id);

CREATE INDEX idx_automations_account_active_trigger ON public.automations USING btree (account_id, trigger_type) WHERE (is_active = true);

CREATE INDEX idx_automations_active_trigger ON public.automations USING btree (trigger_type) WHERE (is_active = true);

CREATE INDEX idx_automations_user_id ON public.automations USING btree (user_id);

ALTER TABLE public.automations ENABLE ROW LEVEL SECURITY;

-- ---------- automation_steps ----------

CREATE TABLE public.automation_steps (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    automation_id uuid NOT NULL,
    parent_step_id uuid,
    branch text,
    step_type text NOT NULL,
    step_config jsonb DEFAULT '{}'::jsonb NOT NULL,
    "position" integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT automation_steps_branch_check CHECK ((branch = ANY (ARRAY['yes'::text, 'no'::text])))
);

ALTER TABLE ONLY public.automation_steps
    ADD CONSTRAINT automation_steps_pkey PRIMARY KEY (id);

CREATE INDEX idx_automation_steps_automation_id ON public.automation_steps USING btree (automation_id, "position");

CREATE INDEX idx_automation_steps_parent ON public.automation_steps USING btree (parent_step_id) WHERE (parent_step_id IS NOT NULL);

ALTER TABLE public.automation_steps ENABLE ROW LEVEL SECURITY;

-- ---------- automation_logs ----------

CREATE TABLE public.automation_logs (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    automation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    contact_id uuid,
    trigger_event text NOT NULL,
    steps_executed jsonb DEFAULT '[]'::jsonb NOT NULL,
    status text NOT NULL,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    account_id uuid NOT NULL,
    CONSTRAINT automation_logs_status_check CHECK ((status = ANY (ARRAY['success'::text, 'partial'::text, 'failed'::text])))
);

ALTER TABLE ONLY public.automation_logs
    ADD CONSTRAINT automation_logs_pkey PRIMARY KEY (id);

CREATE INDEX idx_automation_logs_account ON public.automation_logs USING btree (account_id);

CREATE INDEX idx_automation_logs_automation ON public.automation_logs USING btree (automation_id, created_at DESC);

CREATE INDEX idx_automation_logs_user ON public.automation_logs USING btree (user_id);

ALTER TABLE public.automation_logs ENABLE ROW LEVEL SECURITY;

-- ---------- automation_pending_executions ----------

CREATE TABLE public.automation_pending_executions (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    automation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    contact_id uuid,
    log_id uuid,
    parent_step_id uuid,
    branch text,
    next_step_position integer NOT NULL,
    context jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    run_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    account_id uuid NOT NULL,
    CONSTRAINT automation_pending_executions_branch_check CHECK ((branch = ANY (ARRAY['yes'::text, 'no'::text]))),
    CONSTRAINT automation_pending_executions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'failed'::text])))
);

ALTER TABLE ONLY public.automation_pending_executions
    ADD CONSTRAINT automation_pending_executions_pkey PRIMARY KEY (id);

CREATE INDEX idx_automation_pending_account ON public.automation_pending_executions USING btree (account_id);

CREATE INDEX idx_automation_pending_due ON public.automation_pending_executions USING btree (run_at) WHERE (status = 'pending'::text);

ALTER TABLE public.automation_pending_executions ENABLE ROW LEVEL SECURITY;

-- ---------- automation_scheduled_queue ----------

CREATE TABLE public.automation_scheduled_queue (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    automation_id uuid NOT NULL,
    account_id uuid NOT NULL,
    contact_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.automation_scheduled_queue
    ADD CONSTRAINT automation_scheduled_queue_pkey PRIMARY KEY (id);

CREATE INDEX idx_automation_scheduled_queue_automation ON public.automation_scheduled_queue USING btree (automation_id, created_at);

ALTER TABLE public.automation_scheduled_queue ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- Fluxos
-- ============================================================

-- ---------- flows ----------

CREATE TABLE public.flows (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    description text,
    status text DEFAULT 'draft'::text NOT NULL,
    trigger_type text NOT NULL,
    trigger_config jsonb DEFAULT '{}'::jsonb NOT NULL,
    entry_node_id text,
    fallback_policy jsonb DEFAULT '{"on_exhaust": "handoff", "max_reprompts": 2, "on_timeout_hours": 24, "on_unknown_reply": "reprompt"}'::jsonb NOT NULL,
    execution_count integer DEFAULT 0 NOT NULL,
    last_executed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    account_id uuid NOT NULL,
    CONSTRAINT flows_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'archived'::text]))),
    CONSTRAINT flows_trigger_type_check CHECK ((trigger_type = ANY (ARRAY['keyword'::text, 'first_inbound_message'::text, 'manual'::text])))
);

ALTER TABLE ONLY public.flows
    ADD CONSTRAINT flows_pkey PRIMARY KEY (id);

CREATE INDEX idx_flows_account ON public.flows USING btree (account_id);

CREATE INDEX idx_flows_account_active ON public.flows USING btree (account_id) WHERE (status = 'active'::text);

CREATE INDEX idx_flows_active_trigger ON public.flows USING btree (user_id, trigger_type) WHERE (status = 'active'::text);

ALTER TABLE public.flows ENABLE ROW LEVEL SECURITY;

-- ---------- flow_nodes ----------

CREATE TABLE public.flow_nodes (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    flow_id uuid NOT NULL,
    node_key text NOT NULL,
    node_type text NOT NULL,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    position_x integer DEFAULT 0 NOT NULL,
    position_y integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT flow_nodes_node_type_check CHECK ((node_type = ANY (ARRAY['start'::text, 'send_buttons'::text, 'send_list'::text, 'send_message'::text, 'send_media'::text, 'collect_input'::text, 'condition'::text, 'set_tag'::text, 'handoff'::text, 'http_fetch'::text, 'end'::text])))
);

ALTER TABLE ONLY public.flow_nodes
    ADD CONSTRAINT flow_nodes_flow_id_node_key_key UNIQUE (flow_id, node_key);

ALTER TABLE ONLY public.flow_nodes
    ADD CONSTRAINT flow_nodes_pkey PRIMARY KEY (id);

CREATE INDEX idx_flow_nodes_flow ON public.flow_nodes USING btree (flow_id);

ALTER TABLE public.flow_nodes ENABLE ROW LEVEL SECURITY;

-- ---------- flow_runs ----------

CREATE TABLE public.flow_runs (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    flow_id uuid NOT NULL,
    user_id uuid NOT NULL,
    contact_id uuid,
    conversation_id uuid,
    status text DEFAULT 'active'::text NOT NULL,
    current_node_key text,
    last_prompt_message_id uuid,
    vars jsonb DEFAULT '{}'::jsonb NOT NULL,
    reprompt_count integer DEFAULT 0 NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    last_advanced_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    end_reason text,
    account_id uuid NOT NULL,
    CONSTRAINT flow_runs_status_check CHECK ((status = ANY (ARRAY['active'::text, 'completed'::text, 'handed_off'::text, 'timed_out'::text, 'paused_by_agent'::text, 'failed'::text])))
);

ALTER TABLE ONLY public.flow_runs
    ADD CONSTRAINT flow_runs_pkey PRIMARY KEY (id);

CREATE INDEX idx_flow_runs_account ON public.flow_runs USING btree (account_id);

CREATE INDEX idx_flow_runs_active_advanced ON public.flow_runs USING btree (last_advanced_at) WHERE (status = 'active'::text);

CREATE INDEX idx_flow_runs_flow_started ON public.flow_runs USING btree (flow_id, started_at DESC);

CREATE UNIQUE INDEX idx_one_active_run_per_contact ON public.flow_runs USING btree (account_id, contact_id) WHERE (status = 'active'::text);

ALTER TABLE public.flow_runs ENABLE ROW LEVEL SECURITY;

-- ---------- flow_run_events ----------

CREATE TABLE public.flow_run_events (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    flow_run_id uuid NOT NULL,
    event_type text NOT NULL,
    node_key text,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT flow_run_events_event_type_check CHECK ((event_type = ANY (ARRAY['started'::text, 'node_entered'::text, 'message_sent'::text, 'reply_received'::text, 'fallback_fired'::text, 'handoff'::text, 'timeout'::text, 'error'::text, 'completed'::text])))
);

ALTER TABLE ONLY public.flow_run_events
    ADD CONSTRAINT flow_run_events_pkey PRIMARY KEY (id);

CREATE INDEX idx_flow_run_events_run_time ON public.flow_run_events USING btree (flow_run_id, created_at DESC);

CREATE INDEX idx_flow_run_events_run_type ON public.flow_run_events USING btree (flow_run_id, event_type);

ALTER TABLE public.flow_run_events ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- Agentes de IA
-- ============================================================

-- ---------- ai_configs ----------

CREATE TABLE public.ai_configs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    created_by uuid,
    model text NOT NULL,
    system_prompt text,
    is_active boolean DEFAULT false NOT NULL,
    auto_reply_enabled boolean DEFAULT false NOT NULL,
    auto_reply_max_per_conversation integer DEFAULT 3 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    handoff_agent_id uuid,
    CONSTRAINT ai_configs_auto_reply_max_per_conversation_check CHECK (((auto_reply_max_per_conversation >= 1) AND (auto_reply_max_per_conversation <= 20)))
);

ALTER TABLE ONLY public.ai_configs
    ADD CONSTRAINT ai_configs_account_id_key UNIQUE (account_id);

ALTER TABLE ONLY public.ai_configs
    ADD CONSTRAINT ai_configs_pkey PRIMARY KEY (id);

ALTER TABLE public.ai_configs ENABLE ROW LEVEL SECURITY;

-- ---------- ai_knowledge_documents ----------

CREATE TABLE public.ai_knowledge_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    created_by uuid,
    title text NOT NULL,
    content text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.ai_knowledge_documents
    ADD CONSTRAINT ai_knowledge_documents_pkey PRIMARY KEY (id);

CREATE INDEX ai_knowledge_documents_account_id_idx ON public.ai_knowledge_documents USING btree (account_id);

ALTER TABLE public.ai_knowledge_documents ENABLE ROW LEVEL SECURITY;

-- ---------- ai_knowledge_chunks ----------

CREATE TABLE public.ai_knowledge_chunks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    account_id uuid NOT NULL,
    chunk_index integer DEFAULT 0 NOT NULL,
    content text NOT NULL,
    fts tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, content)) STORED,
    embedding public.vector(1536),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.ai_knowledge_chunks
    ADD CONSTRAINT ai_knowledge_chunks_pkey PRIMARY KEY (id);

CREATE INDEX ai_knowledge_chunks_account_id_idx ON public.ai_knowledge_chunks USING btree (account_id);

CREATE INDEX ai_knowledge_chunks_document_id_idx ON public.ai_knowledge_chunks USING btree (document_id);

CREATE INDEX ai_knowledge_chunks_embedding_idx ON public.ai_knowledge_chunks USING hnsw (embedding public.vector_cosine_ops);

CREATE INDEX ai_knowledge_chunks_fts_idx ON public.ai_knowledge_chunks USING gin (fts);

ALTER TABLE public.ai_knowledge_chunks ENABLE ROW LEVEL SECURITY;

-- ---------- ai_usage_log ----------

CREATE TABLE public.ai_usage_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    conversation_id uuid,
    mode text NOT NULL,
    provider text NOT NULL,
    model text NOT NULL,
    prompt_tokens integer DEFAULT 0 NOT NULL,
    completion_tokens integer DEFAULT 0 NOT NULL,
    total_tokens integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_usage_log_mode_check CHECK ((mode = ANY (ARRAY['auto_reply'::text, 'draft'::text]))),
    CONSTRAINT ai_usage_log_provider_check CHECK ((provider = 'gemini'::text))
);

ALTER TABLE ONLY public.ai_usage_log
    ADD CONSTRAINT ai_usage_log_pkey PRIMARY KEY (id);

CREATE INDEX idx_ai_usage_log_account_created ON public.ai_usage_log USING btree (account_id, created_at DESC);

ALTER TABLE public.ai_usage_log ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- Cobrança da assinatura
-- ============================================================

-- ---------- billing_customers ----------

CREATE TABLE public.billing_customers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    provider text NOT NULL,
    provider_customer_id text,
    legal_name text NOT NULL,
    tax_id text NOT NULL,
    phone text NOT NULL,
    email text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    address text,
    address_number text,
    postal_code text,
    province text,
    pending_checkout_session_id text
);

ALTER TABLE ONLY public.billing_customers
    ADD CONSTRAINT billing_customers_account_id_provider_key UNIQUE (account_id, provider);

ALTER TABLE ONLY public.billing_customers
    ADD CONSTRAINT billing_customers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.billing_customers
    ADD CONSTRAINT billing_customers_provider_provider_customer_id_key UNIQUE (provider, provider_customer_id);

CREATE INDEX billing_customers_account_id_idx ON public.billing_customers USING btree (account_id);

CREATE INDEX billing_customers_pending_checkout_session_id_idx ON public.billing_customers USING btree (provider, pending_checkout_session_id);

ALTER TABLE public.billing_customers ENABLE ROW LEVEL SECURITY;

-- ---------- subscriptions ----------

CREATE TABLE public.subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    provider text NOT NULL,
    provider_subscription_id text NOT NULL,
    status text NOT NULL,
    plan_code text NOT NULL,
    cycle text NOT NULL,
    amount_cents integer NOT NULL,
    currency text DEFAULT 'BRL'::text NOT NULL,
    current_period_end timestamp with time zone,
    canceled_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT subscriptions_status_check CHECK ((status = ANY (ARRAY['incomplete'::text, 'active'::text, 'past_due'::text, 'canceled'::text])))
);

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_provider_provider_subscription_id_key UNIQUE (provider, provider_subscription_id);

CREATE INDEX subscriptions_account_id_idx ON public.subscriptions USING btree (account_id);

CREATE UNIQUE INDEX subscriptions_one_open_per_account_idx ON public.subscriptions USING btree (account_id) WHERE (status = ANY (ARRAY['incomplete'::text, 'active'::text, 'past_due'::text]));

ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

-- ---------- payments ----------

CREATE TABLE public.payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    subscription_id uuid,
    provider text NOT NULL,
    provider_payment_id text NOT NULL,
    status text NOT NULL,
    amount_cents integer NOT NULL,
    currency text DEFAULT 'BRL'::text NOT NULL,
    billing_type text,
    due_date date,
    paid_at timestamp with time zone,
    invoice_url text,
    description text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payments_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'paid'::text, 'overdue'::text, 'refunded'::text, 'failed'::text, 'canceled'::text])))
);

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_provider_provider_payment_id_key UNIQUE (provider, provider_payment_id);

CREATE INDEX payments_account_id_due_date_idx ON public.payments USING btree (account_id, due_date DESC);

CREATE INDEX payments_subscription_id_idx ON public.payments USING btree (subscription_id);

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- Tarefas
-- ============================================================

-- Quadro pessoal: cada usuário tem os próprios estágios e tarefas.

-- ---------- task_stages ----------

CREATE TABLE public.task_stages (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    account_id uuid NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    color text DEFAULT '#64748b'::text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT task_stages_name_not_blank CHECK ((length(btrim(name)) > 0))
);

ALTER TABLE ONLY public.task_stages
    ADD CONSTRAINT task_stages_pkey PRIMARY KEY (id);

-- Alvo da FK composta de tasks: uma tarefa nunca fica no estágio de outro usuário.
ALTER TABLE ONLY public.task_stages
    ADD CONSTRAINT task_stages_id_user_id_key UNIQUE (id, user_id);

CREATE INDEX idx_task_stages_owner ON public.task_stages USING btree (account_id, user_id, "position");

ALTER TABLE public.task_stages ENABLE ROW LEVEL SECURITY;

-- ---------- tasks ----------

-- "position" é decimal: ao soltar um card entre dois outros, ele recebe a
-- média das posições vizinhas, então só a tarefa movida é gravada.
CREATE TABLE public.tasks (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    account_id uuid NOT NULL,
    user_id uuid NOT NULL,
    stage_id uuid NOT NULL,
    title text NOT NULL,
    description text,
    due_date date,
    contact_id uuid,
    deal_id uuid,
    "position" double precision DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    CONSTRAINT tasks_title_not_blank CHECK ((length(btrim(title)) > 0))
);

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_pkey PRIMARY KEY (id);

CREATE INDEX idx_tasks_stage_position ON public.tasks USING btree (stage_id, "position");

CREATE INDEX idx_tasks_owner ON public.tasks USING btree (account_id, user_id);

CREATE INDEX idx_tasks_contact ON public.tasks USING btree (contact_id) WHERE (contact_id IS NOT NULL);

CREATE INDEX idx_tasks_deal ON public.tasks USING btree (deal_id) WHERE (deal_id IS NOT NULL);

-- Lista de arquivadas (mais recentes primeiro). archived_at vazio = tarefa ativa no quadro.
CREATE INDEX idx_tasks_archived ON public.tasks USING btree (user_id, archived_at DESC) WHERE (archived_at IS NOT NULL);

ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- Agenda
-- ============================================================

-- Uma agenda por conta. A IA consulta, agenda, remarca e cancela por ela.

-- ---------- calendar_settings ----------

-- weekly_hours: dia da semana (0 = domingo ... 6 = sábado) -> faixas de
-- atendimento no fuso da conta, ex.: {"1": [{"start": "09:00", "end": "12:00"},
-- {"start": "13:00", "end": "18:00"}]}. Dia sem faixas = fechado.
CREATE TABLE public.calendar_settings (
    account_id uuid NOT NULL,
    timezone text DEFAULT 'America/Sao_Paulo'::text NOT NULL,
    slot_minutes integer DEFAULT 30 NOT NULL,
    min_notice_minutes integer DEFAULT 60 NOT NULL,
    max_days_ahead integer DEFAULT 60 NOT NULL,
    weekly_hours jsonb DEFAULT '{"0": [], "1": [{"end": "18:00", "start": "09:00"}], "2": [{"end": "18:00", "start": "09:00"}], "3": [{"end": "18:00", "start": "09:00"}], "4": [{"end": "18:00", "start": "09:00"}], "5": [{"end": "18:00", "start": "09:00"}], "6": []}'::jsonb NOT NULL,
    ai_booking_enabled boolean DEFAULT false NOT NULL,
    reminder_enabled boolean DEFAULT false NOT NULL,
    reminder_hours_before integer DEFAULT 24 NOT NULL,
    reminder_template_name text,
    reminder_template_language text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT calendar_settings_slot_minutes_check CHECK (((slot_minutes >= 5) AND (slot_minutes <= 480))),
    CONSTRAINT calendar_settings_min_notice_check CHECK (((min_notice_minutes >= 0) AND (min_notice_minutes <= 10080))),
    CONSTRAINT calendar_settings_max_days_check CHECK (((max_days_ahead >= 1) AND (max_days_ahead <= 365))),
    CONSTRAINT calendar_settings_reminder_hours_check CHECK (((reminder_hours_before >= 1) AND (reminder_hours_before <= 168))),
    CONSTRAINT calendar_settings_weekly_hours_object CHECK ((jsonb_typeof(weekly_hours) = 'object'::text))
);

ALTER TABLE ONLY public.calendar_settings
    ADD CONSTRAINT calendar_settings_pkey PRIMARY KEY (account_id);

ALTER TABLE public.calendar_settings ENABLE ROW LEVEL SECURITY;

-- ---------- appointments ----------

CREATE TABLE public.appointments (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    account_id uuid NOT NULL,
    contact_id uuid,
    conversation_id uuid,
    title text NOT NULL,
    notes text,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    status text DEFAULT 'scheduled'::text NOT NULL,
    source text DEFAULT 'agent'::text NOT NULL,
    created_by uuid,
    reminder_sent_at timestamp with time zone,
    reminder_error text,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT appointments_title_not_blank CHECK ((length(btrim(title)) > 0)),
    CONSTRAINT appointments_ends_after_starts CHECK ((ends_at > starts_at)),
    CONSTRAINT appointments_status_check CHECK ((status = ANY (ARRAY['scheduled'::text, 'completed'::text, 'cancelled'::text, 'no_show'::text]))),
    CONSTRAINT appointments_source_check CHECK ((source = ANY (ARRAY['agent'::text, 'ai'::text])))
);

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_pkey PRIMARY KEY (id);

-- Nunca dois agendamentos ativos com horários sobrepostos na mesma conta,
-- nem quando duas conversas pedem o mesmo horário ao mesmo tempo.
ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_no_overlap EXCLUDE USING gist (account_id WITH =, tstzrange(starts_at, ends_at, '[)'::text) WITH &&) WHERE ((status = 'scheduled'::text));

CREATE INDEX idx_appointments_account_starts ON public.appointments USING btree (account_id, starts_at);

CREATE INDEX idx_appointments_contact ON public.appointments USING btree (contact_id) WHERE (contact_id IS NOT NULL);

-- Fila do lembrete: agendados que ainda não receberam aviso.
CREATE INDEX idx_appointments_reminder_due ON public.appointments USING btree (starts_at) WHERE ((status = 'scheduled'::text) AND (reminder_sent_at IS NULL));

ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- Chaves estrangeiras
-- ============================================================

-- accounts
ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES auth.users(id) ON DELETE RESTRICT;

-- profiles
ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- account_invitations
ALTER TABLE ONLY public.account_invitations
    ADD CONSTRAINT account_invitations_accepted_by_user_id_fkey FOREIGN KEY (accepted_by_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.account_invitations
    ADD CONSTRAINT account_invitations_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.account_invitations
    ADD CONSTRAINT account_invitations_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

-- member_presence
ALTER TABLE ONLY public.member_presence
    ADD CONSTRAINT member_presence_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.member_presence
    ADD CONSTRAINT member_presence_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- notifications
ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- api_keys
ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

-- webhook_endpoints
ALTER TABLE ONLY public.webhook_endpoints
    ADD CONSTRAINT webhook_endpoints_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.webhook_endpoints
    ADD CONSTRAINT webhook_endpoints_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

-- contacts
ALTER TABLE ONLY public.contacts
    ADD CONSTRAINT contacts_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.contacts
    ADD CONSTRAINT contacts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- tags
ALTER TABLE ONLY public.tags
    ADD CONSTRAINT tags_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.tags
    ADD CONSTRAINT tags_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- contact_tags
ALTER TABLE ONLY public.contact_tags
    ADD CONSTRAINT contact_tags_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.contact_tags
    ADD CONSTRAINT contact_tags_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES public.tags(id) ON DELETE CASCADE;

-- custom_fields
ALTER TABLE ONLY public.custom_fields
    ADD CONSTRAINT custom_fields_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.custom_fields
    ADD CONSTRAINT custom_fields_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- contact_custom_values
ALTER TABLE ONLY public.contact_custom_values
    ADD CONSTRAINT contact_custom_values_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.contact_custom_values
    ADD CONSTRAINT contact_custom_values_custom_field_id_fkey FOREIGN KEY (custom_field_id) REFERENCES public.custom_fields(id) ON DELETE CASCADE;

-- contact_notes
ALTER TABLE ONLY public.contact_notes
    ADD CONSTRAINT contact_notes_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.contact_notes
    ADD CONSTRAINT contact_notes_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.contact_notes
    ADD CONSTRAINT contact_notes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- whatsapp_config
ALTER TABLE ONLY public.whatsapp_config
    ADD CONSTRAINT whatsapp_config_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.whatsapp_config
    ADD CONSTRAINT whatsapp_config_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- conversations
ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- messages
ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_reply_to_message_id_fkey FOREIGN KEY (reply_to_message_id) REFERENCES public.messages(id) ON DELETE SET NULL;

-- message_reactions
ALTER TABLE ONLY public.message_reactions
    ADD CONSTRAINT message_reactions_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.message_reactions
    ADD CONSTRAINT message_reactions_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.messages(id) ON DELETE CASCADE;

-- message_templates
ALTER TABLE ONLY public.message_templates
    ADD CONSTRAINT message_templates_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.message_templates
    ADD CONSTRAINT message_templates_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- quick_replies
ALTER TABLE ONLY public.quick_replies
    ADD CONSTRAINT quick_replies_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.quick_replies
    ADD CONSTRAINT quick_replies_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- pipelines
ALTER TABLE ONLY public.pipelines
    ADD CONSTRAINT pipelines_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.pipelines
    ADD CONSTRAINT pipelines_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- pipeline_stages
ALTER TABLE ONLY public.pipeline_stages
    ADD CONSTRAINT pipeline_stages_pipeline_id_fkey FOREIGN KEY (pipeline_id) REFERENCES public.pipelines(id) ON DELETE CASCADE;

-- deals
ALTER TABLE ONLY public.deals
    ADD CONSTRAINT deals_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.deals
    ADD CONSTRAINT deals_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.deals
    ADD CONSTRAINT deals_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.deals
    ADD CONSTRAINT deals_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id);

ALTER TABLE ONLY public.deals
    ADD CONSTRAINT deals_pipeline_id_fkey FOREIGN KEY (pipeline_id) REFERENCES public.pipelines(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.deals
    ADD CONSTRAINT deals_stage_id_fkey FOREIGN KEY (stage_id) REFERENCES public.pipeline_stages(id);

ALTER TABLE ONLY public.deals
    ADD CONSTRAINT deals_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- broadcasts
ALTER TABLE ONLY public.broadcasts
    ADD CONSTRAINT broadcasts_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.broadcasts
    ADD CONSTRAINT broadcasts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- broadcast_recipients
ALTER TABLE ONLY public.broadcast_recipients
    ADD CONSTRAINT broadcast_recipients_broadcast_id_fkey FOREIGN KEY (broadcast_id) REFERENCES public.broadcasts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.broadcast_recipients
    ADD CONSTRAINT broadcast_recipients_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE SET NULL;

-- automations
ALTER TABLE ONLY public.automations
    ADD CONSTRAINT automations_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.automations
    ADD CONSTRAINT automations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- automation_steps
ALTER TABLE ONLY public.automation_steps
    ADD CONSTRAINT automation_steps_automation_id_fkey FOREIGN KEY (automation_id) REFERENCES public.automations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.automation_steps
    ADD CONSTRAINT automation_steps_parent_step_id_fkey FOREIGN KEY (parent_step_id) REFERENCES public.automation_steps(id) ON DELETE CASCADE;

-- automation_logs
ALTER TABLE ONLY public.automation_logs
    ADD CONSTRAINT automation_logs_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.automation_logs
    ADD CONSTRAINT automation_logs_automation_id_fkey FOREIGN KEY (automation_id) REFERENCES public.automations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.automation_logs
    ADD CONSTRAINT automation_logs_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.automation_logs
    ADD CONSTRAINT automation_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- automation_pending_executions
ALTER TABLE ONLY public.automation_pending_executions
    ADD CONSTRAINT automation_pending_executions_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.automation_pending_executions
    ADD CONSTRAINT automation_pending_executions_automation_id_fkey FOREIGN KEY (automation_id) REFERENCES public.automations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.automation_pending_executions
    ADD CONSTRAINT automation_pending_executions_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.automation_pending_executions
    ADD CONSTRAINT automation_pending_executions_log_id_fkey FOREIGN KEY (log_id) REFERENCES public.automation_logs(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.automation_pending_executions
    ADD CONSTRAINT automation_pending_executions_parent_step_id_fkey FOREIGN KEY (parent_step_id) REFERENCES public.automation_steps(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.automation_pending_executions
    ADD CONSTRAINT automation_pending_executions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- automation_scheduled_queue
ALTER TABLE ONLY public.automation_scheduled_queue
    ADD CONSTRAINT automation_scheduled_queue_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.automation_scheduled_queue
    ADD CONSTRAINT automation_scheduled_queue_automation_id_fkey FOREIGN KEY (automation_id) REFERENCES public.automations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.automation_scheduled_queue
    ADD CONSTRAINT automation_scheduled_queue_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE CASCADE;

-- flows
ALTER TABLE ONLY public.flows
    ADD CONSTRAINT flows_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.flows
    ADD CONSTRAINT flows_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- flow_nodes
ALTER TABLE ONLY public.flow_nodes
    ADD CONSTRAINT flow_nodes_flow_id_fkey FOREIGN KEY (flow_id) REFERENCES public.flows(id) ON DELETE CASCADE;

-- flow_runs
ALTER TABLE ONLY public.flow_runs
    ADD CONSTRAINT flow_runs_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.flow_runs
    ADD CONSTRAINT flow_runs_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.flow_runs
    ADD CONSTRAINT flow_runs_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.flow_runs
    ADD CONSTRAINT flow_runs_flow_id_fkey FOREIGN KEY (flow_id) REFERENCES public.flows(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.flow_runs
    ADD CONSTRAINT flow_runs_last_prompt_message_id_fkey FOREIGN KEY (last_prompt_message_id) REFERENCES public.messages(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.flow_runs
    ADD CONSTRAINT flow_runs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- flow_run_events
ALTER TABLE ONLY public.flow_run_events
    ADD CONSTRAINT flow_run_events_flow_run_id_fkey FOREIGN KEY (flow_run_id) REFERENCES public.flow_runs(id) ON DELETE CASCADE;

-- ai_configs
ALTER TABLE ONLY public.ai_configs
    ADD CONSTRAINT ai_configs_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_configs
    ADD CONSTRAINT ai_configs_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ai_configs
    ADD CONSTRAINT ai_configs_handoff_agent_id_fkey FOREIGN KEY (handoff_agent_id) REFERENCES auth.users(id) ON DELETE SET NULL;

-- ai_knowledge_documents
ALTER TABLE ONLY public.ai_knowledge_documents
    ADD CONSTRAINT ai_knowledge_documents_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_knowledge_documents
    ADD CONSTRAINT ai_knowledge_documents_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

-- ai_knowledge_chunks
ALTER TABLE ONLY public.ai_knowledge_chunks
    ADD CONSTRAINT ai_knowledge_chunks_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_knowledge_chunks
    ADD CONSTRAINT ai_knowledge_chunks_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.ai_knowledge_documents(id) ON DELETE CASCADE;

-- ai_usage_log
ALTER TABLE ONLY public.ai_usage_log
    ADD CONSTRAINT ai_usage_log_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_usage_log
    ADD CONSTRAINT ai_usage_log_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE SET NULL;

-- billing_customers
ALTER TABLE ONLY public.billing_customers
    ADD CONSTRAINT billing_customers_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

-- subscriptions
ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

-- payments
ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.subscriptions(id) ON DELETE SET NULL;

-- task_stages
ALTER TABLE ONLY public.task_stages
    ADD CONSTRAINT task_stages_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.task_stages
    ADD CONSTRAINT task_stages_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- tasks
ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_stage_owner_fkey FOREIGN KEY (stage_id, user_id) REFERENCES public.task_stages(id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_deal_id_fkey FOREIGN KEY (deal_id) REFERENCES public.deals(id) ON DELETE SET NULL;

-- calendar_settings
ALTER TABLE ONLY public.calendar_settings
    ADD CONSTRAINT calendar_settings_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

-- appointments
ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;


-- ============================================================
-- 003_functions.sql
-- ============================================================

-- ============================================================
-- 003 · Funções
-- ============================================================
--
-- Funções de trigger, RPCs chamadas pelo app e helpers de RLS.
-- No fim, as permissões das funções que NÃO podem ser executadas por
-- qualquer papel (as demais usam o padrão do Supabase).
-- ============================================================

SET check_function_bodies = false;

CREATE FUNCTION public._bcast_bump(bid uuid, col text, delta integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
BEGIN
  EXECUTE format(
    'UPDATE broadcasts SET %I = GREATEST(0, %I + $1), updated_at = NOW() WHERE id = $2',
    col, col
  ) USING delta, bid;
END;
$_$;

CREATE FUNCTION public._bcast_cols_for_status(s text) RETURNS text[]
    LANGUAGE plpgsql IMMUTABLE
    AS $$
BEGIN
  -- 'pending' contributes to nothing.
  IF s = 'pending' THEN RETURN ARRAY[]::TEXT[]; END IF;
  IF s = 'sent'      THEN RETURN ARRAY['sent_count']; END IF;
  IF s = 'delivered' THEN RETURN ARRAY['sent_count','delivered_count']; END IF;
  IF s = 'read'      THEN RETURN ARRAY['sent_count','delivered_count','read_count']; END IF;
  IF s = 'replied'   THEN RETURN ARRAY['sent_count','delivered_count','read_count','replied_count']; END IF;
  IF s = 'failed'    THEN RETURN ARRAY['failed_count']; END IF;
  RETURN ARRAY[]::TEXT[];
END;
$$;

CREATE FUNCTION public.broadcast_recipient_aggregate_trigger() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  old_cols TEXT[];
  new_cols TEXT[];
  c TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    new_cols := _bcast_cols_for_status(NEW.status);
    FOREACH c IN ARRAY new_cols LOOP
      PERFORM _bcast_bump(NEW.broadcast_id, c, 1);
    END LOOP;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    old_cols := _bcast_cols_for_status(OLD.status);
    FOREACH c IN ARRAY old_cols LOOP
      PERFORM _bcast_bump(OLD.broadcast_id, c, -1);
    END LOOP;
    RETURN OLD;
  END IF;

  -- UPDATE: only care if status changed.
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    old_cols := _bcast_cols_for_status(OLD.status);
    new_cols := _bcast_cols_for_status(NEW.status);
    -- Subtract the old contributions, add the new.
    FOREACH c IN ARRAY old_cols LOOP
      PERFORM _bcast_bump(NEW.broadcast_id, c, -1);
    END LOOP;
    FOREACH c IN ARRAY new_cols LOOP
      PERFORM _bcast_bump(NEW.broadcast_id, c, 1);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.claim_ai_reply_slot(conversation_id uuid, max_replies integer) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  WITH claimed AS (
    UPDATE conversations
    SET ai_reply_count = ai_reply_count + 1
    WHERE id = conversation_id
      AND ai_reply_count < max_replies
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$;

CREATE FUNCTION public.enforce_profile_privilege_columns() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  IF (NEW.account_role IS DISTINCT FROM OLD.account_role
      OR NEW.account_id IS DISTINCT FROM OLD.account_id)
     AND current_user = 'authenticated'
  THEN
    RAISE EXCEPTION
      'account_role and account_id cannot be changed directly; use the account member/invitation RPCs'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

CREATE FUNCTION public.filter_contacts_by_tags(p_tag_ids uuid[], p_search text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS TABLE(contact public.contacts, total_count bigint)
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  WITH matched AS (
    -- Distinct contacts having ANY of the selected tags (OR),
    -- narrowed by the same name/phone/email search as the list.
    SELECT DISTINCT c.id, c.created_at
    FROM contacts c
    JOIN contact_tags ct ON ct.contact_id = c.id
    WHERE ct.tag_id = ANY(p_tag_ids)
      AND (
        p_search IS NULL
        OR c.name ILIKE '%' || p_search || '%'
        OR c.phone ILIKE '%' || p_search || '%'
        OR c.email ILIKE '%' || p_search || '%'
      )
  ),
  page AS (
    -- count(*) OVER() is evaluated before LIMIT, so it is the full
    -- match total regardless of the page being returned.
    SELECT id, count(*) OVER() AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT p_limit OFFSET p_offset
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$$;

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_full_name TEXT;
  v_account_id UUID;
BEGIN
  v_full_name := COALESCE(NEW.raw_user_meta_data->>'full_name', '');

  INSERT INTO public.accounts (name, owner_user_id)
  VALUES (COALESCE(NULLIF(v_full_name, ''), NEW.email, 'My account'), NEW.id)
  RETURNING id INTO v_account_id;

  INSERT INTO public.profiles (user_id, full_name, email, account_id, account_role)
  VALUES (NEW.id, v_full_name, NEW.email, v_account_id, 'owner');

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to bootstrap account/profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.increment_automation_execution_count(p_automation_id uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  UPDATE automations
  SET
    execution_count = execution_count + 1,
    last_executed_at = NOW()
  WHERE id = p_automation_id;
$$;

CREATE FUNCTION public.increment_flow_execution_count(p_flow_id uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  UPDATE flows
  SET
    execution_count = execution_count + 1,
    last_executed_at = NOW()
  WHERE id = p_flow_id;
$$;

CREATE FUNCTION public.is_account_member(target_account_id uuid, min_role public.account_role_enum DEFAULT 'viewer'::public.account_role_enum) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND CASE p.account_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
        >=
          CASE min_role
            WHEN 'owner'  THEN 4
            WHEN 'admin'  THEN 3
            WHEN 'agent'  THEN 2
            WHEN 'viewer' THEN 1
          END
  );
$$;

CREATE FUNCTION public.match_ai_knowledge_fts(p_account_id uuid, p_query text, p_match_count integer) RETURNS TABLE(id uuid, content text, rank real)
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  SELECT c.id,
         c.content,
         ts_rank(c.fts, plainto_tsquery('simple', p_query)) AS rank
  FROM ai_knowledge_chunks c
  WHERE c.account_id = p_account_id
    AND c.fts @@ plainto_tsquery('simple', p_query)
  ORDER BY rank DESC
  LIMIT GREATEST(p_match_count, 0);
$$;

CREATE FUNCTION public.match_ai_knowledge_semantic(p_account_id uuid, p_query_embedding text, p_match_count integer) RETURNS TABLE(id uuid, content text, distance real)
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  SELECT c.id,
         c.content,
         (c.embedding <=> p_query_embedding::vector(1536)) AS distance
  FROM ai_knowledge_chunks c
  WHERE c.account_id = p_account_id
    AND c.embedding IS NOT NULL
  ORDER BY c.embedding <=> p_query_embedding::vector(1536)
  LIMIT GREATEST(p_match_count, 0);
$$;

CREATE FUNCTION public.notify_conversation_assigned() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_agent_id IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_agent_id IS NULL
       OR NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Skip self-assignment — nothing to notify the agent about.
  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  -- No pre-rendered English sentence here (previously 'New conversation
  -- assigned' + concatenated body) — the client composes translated
  -- text from `type` + actor_name/contact_name, so the notification
  -- reads in whichever language the recipient's account is set to.
  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, actor_name, contact_name
  ) VALUES (
    NEW.account_id,
    NEW.assigned_agent_id,
    'conversation_assigned',
    NEW.id,
    NEW.contact_id,
    auth.uid(),
    v_actor_name,
    v_contact_name
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never let a notification failure block the assignment itself.
  RAISE WARNING 'Failed to create assignment notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.peek_invitation(p_token_hash text) RETURNS json
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_inv account_invitations%ROWTYPE;
  v_account_name TEXT;
BEGIN
  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash;

  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'reason', 'not_found');
  END IF;

  IF v_inv.accepted_at IS NOT NULL THEN
    RETURN json_build_object('ok', false, 'reason', 'used');
  END IF;

  IF v_inv.expires_at <= NOW() THEN
    RETURN json_build_object('ok', false, 'reason', 'expired');
  END IF;

  SELECT name INTO v_account_name
  FROM accounts
  WHERE id = v_inv.account_id;

  RETURN json_build_object(
    'ok', true,
    'account_name', v_account_name,
    'role', v_inv.role,
    'expires_at', v_inv.expires_at
  );
END;
$$;

CREATE FUNCTION public.recompute_broadcast_counts(bid uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  UPDATE broadcasts b SET
    sent_count      = agg.sent_count,
    delivered_count = agg.delivered_count,
    read_count      = agg.read_count,
    replied_count   = agg.replied_count,
    failed_count    = agg.failed_count,
    updated_at      = NOW()
  FROM (
    SELECT
      COUNT(*) FILTER (WHERE status IN ('sent','delivered','read','replied')) AS sent_count,
      COUNT(*) FILTER (WHERE status IN ('delivered','read','replied'))        AS delivered_count,
      COUNT(*) FILTER (WHERE status IN ('read','replied'))                    AS read_count,
      COUNT(*) FILTER (WHERE status = 'replied')                              AS replied_count,
      COUNT(*) FILTER (WHERE status = 'failed')                               AS failed_count
    FROM broadcast_recipients
    WHERE broadcast_id = bid
  ) agg
  WHERE b.id = bid;
END;
$$;

CREATE FUNCTION public.record_webhook_failure(endpoint_id uuid, max_failures integer) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  UPDATE webhook_endpoints
  SET failure_count = failure_count + 1,
      is_active = CASE
        WHEN failure_count + 1 >= max_failures THEN false
        ELSE is_active
      END
  WHERE id = endpoint_id;
$$;

CREATE FUNCTION public.redeem_invitation(p_token_hash text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  -- Caller's current account + its owner.
  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id;

  IF v_old_account_id IS NULL THEN
    -- Defensive — every authenticated user has a profile post-017.
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  -- Edge case: the inviter sent themselves a link, or the
  -- caller is somehow already in the inviter's account.
  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  -- Safety: the caller must be the SOLE OWNER of their current
  -- account (i.e. their fresh personal account from signup or a
  -- prior removal). Any other state means they're either:
  --   - a member of another shared account (joining a second
  --     would silently orphan their access to the first), or
  --   - the owner of an account with teammates (they'd abandon
  --     their team to join the inviter's).
  -- Either way, the safe answer is "make a different login".
  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Belt: even if they own their account, refuse if it has any
  -- domain data — joining would orphan their contacts, deals,
  -- broadcasts, automations, flows, templates, etc.
  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Move the profile first so the cascade-on-delete of the old
  -- account doesn't try to nuke this user's profile too.
  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  -- Clean up the orphan personal account. Empty by the checks
  -- above, so this is purely housekeeping — no cascades fire
  -- because no other rows reference it.
  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

CREATE FUNCTION public.remove_account_member(p_user_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot remove the account owner; transfer ownership first'
      USING ERRCODE = '22023';
  END IF;

  -- Spin up a fresh personal account for the removed user. Mirror
  -- of handle_new_user's logic — keep them whole, just relocated.
  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

CREATE FUNCTION public.set_member_role(p_user_id uuid, p_new_role public.account_role_enum) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  -- Caller must be authenticated.
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  -- Resolve caller's account + role.
  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  -- Caller must be admin+.
  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  -- Can't change own role via this endpoint.
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  -- Resolve target.
  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  -- Target must be in caller's account.
  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  -- Owner role changes go through transfer_account_ownership.
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to demote an owner'
      USING ERRCODE = '22023';
  END IF;
  IF p_new_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to promote to owner'
      USING ERRCODE = '22023';
  END IF;

  UPDATE profiles
  SET account_role = p_new_role
  WHERE user_id = p_user_id;
END;
$$;

CREATE FUNCTION public.touch_presence(p_status text DEFAULT 'online'::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('online', 'away') THEN
    RAISE EXCEPTION 'Invalid presence status: %', p_status
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id INTO v_account_id
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'No account for caller' USING ERRCODE = '22023';
  END IF;

  INSERT INTO member_presence (user_id, account_id, status, last_seen_at)
  VALUES (auth.uid(), v_account_id, p_status, now())
  ON CONFLICT (user_id) DO UPDATE
    SET status       = excluded.status,
        last_seen_at = now(),
        account_id   = excluded.account_id;
END;
$$;

-- Renumbers every task of one of the CALLER's stages to 1024, 2048, ...,
-- keeping the current order. Called when two neighbours' fractional
-- positions get too close (see src/lib/tasks/ordering.ts). Runs as the
-- caller (SECURITY INVOKER): RLS plus the user_id filter keep it to their
-- own tasks, including ones not loaded on screen.
CREATE FUNCTION public.renumber_task_stage(p_stage_id uuid) RETURNS void
    LANGUAGE sql
    SET search_path TO 'public'
    AS $$
  UPDATE public.tasks t
  SET "position" = r.rn * 1024
  FROM (
    SELECT id, row_number() OVER (ORDER BY "position", id) AS rn
    FROM public.tasks
    WHERE stage_id = p_stage_id AND user_id = auth.uid()
  ) r
  WHERE t.id = r.id;
$$;

CREATE FUNCTION public.transfer_account_ownership(p_new_owner_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'Only the account owner can transfer ownership'
      USING ERRCODE = '42501';
  END IF;

  IF p_new_owner_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You are already the owner'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_new_owner_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  -- Demote current owner first so the temporary state where the
  -- account has zero owners is never visible — both writes happen
  -- in the same function transaction.
  UPDATE profiles SET account_role = 'admin'
  WHERE user_id = auth.uid();

  UPDATE profiles SET account_role = 'owner'
  WHERE user_id = p_new_owner_user_id;

  UPDATE accounts SET owner_user_id = p_new_owner_user_id
  WHERE id = v_caller_account_id;
END;
$$;

CREATE FUNCTION public.update_ai_configs_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_ai_knowledge_documents_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- Joins two contacts of the same person into one. Typical case: a customer
-- wrote while hiding their number behind a WhatsApp username, so a contact
-- was created with only the BSUID (wa_user_id); later their phone shows up
-- and matches an older contact. p_loser is folded into p_survivor:
--   * the loser's conversation (one per contact) is merged into the
--     survivor's: messages, reactions, deals, flow runs, notifications and
--     AI usage move over, unread counts add up, the newest last message wins;
--   * every contact-scoped row moves over (tags and custom values keep the
--     survivor's on conflict);
--   * the survivor keeps its own data and only fills what it lacks;
--     marketing opt-out keeps the strictest choice (consent).
-- All in one transaction. Server-only (service_role).
CREATE FUNCTION public.merge_contacts(p_survivor uuid, p_loser uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  s       contacts%ROWTYPE;
  l       contacts%ROWTYPE;
  v_sconv conversations%ROWTYPE;
  v_lconv conversations%ROWTYPE;
BEGIN
  IF p_survivor IS NULL OR p_loser IS NULL OR p_survivor = p_loser THEN
    RAISE EXCEPTION 'merge_contacts: two different contact ids are required';
  END IF;

  -- Lock both rows in a stable order so concurrent webhooks can't deadlock.
  PERFORM 1 FROM contacts WHERE id IN (p_survivor, p_loser) ORDER BY id FOR UPDATE;
  SELECT * INTO s FROM contacts WHERE id = p_survivor;
  SELECT * INTO l FROM contacts WHERE id = p_loser;
  IF s.id IS NULL OR l.id IS NULL THEN
    RAISE EXCEPTION 'merge_contacts: contact not found';
  END IF;
  IF s.account_id <> l.account_id THEN
    RAISE EXCEPTION 'merge_contacts: contacts belong to different accounts';
  END IF;

  -- 1. Conversation. UNIQUE (account_id, contact_id): at most one each.
  SELECT * INTO v_lconv FROM conversations WHERE contact_id = p_loser FOR UPDATE;
  IF v_lconv.id IS NOT NULL THEN
    SELECT * INTO v_sconv FROM conversations WHERE contact_id = p_survivor FOR UPDATE;
    IF v_sconv.id IS NULL THEN
      UPDATE conversations SET contact_id = p_survivor, updated_at = now()
        WHERE id = v_lconv.id;
    ELSE
      -- Re-point every conversation-scoped row BEFORE deleting the loser's
      -- conversation (messages etc. cascade; deals has no ON DELETE rule
      -- and would block the delete).
      UPDATE messages          SET conversation_id = v_sconv.id WHERE conversation_id = v_lconv.id;
      UPDATE message_reactions SET conversation_id = v_sconv.id WHERE conversation_id = v_lconv.id;
      UPDATE deals             SET conversation_id = v_sconv.id WHERE conversation_id = v_lconv.id;
      UPDATE flow_runs         SET conversation_id = v_sconv.id WHERE conversation_id = v_lconv.id;
      UPDATE notifications     SET conversation_id = v_sconv.id WHERE conversation_id = v_lconv.id;
      UPDATE ai_usage_log      SET conversation_id = v_sconv.id WHERE conversation_id = v_lconv.id;

      UPDATE conversations SET
        unread_count = COALESCE(v_sconv.unread_count, 0) + COALESCE(v_lconv.unread_count, 0),
        status = CASE
          WHEN 'open'    IN (v_sconv.status, v_lconv.status) THEN 'open'
          WHEN 'pending' IN (v_sconv.status, v_lconv.status) THEN 'pending'
          ELSE 'closed' END,
        assigned_agent_id     = COALESCE(v_sconv.assigned_agent_id, v_lconv.assigned_agent_id),
        ai_autoreply_disabled = v_sconv.ai_autoreply_disabled OR v_lconv.ai_autoreply_disabled,
        ai_reply_count        = v_sconv.ai_reply_count + v_lconv.ai_reply_count,
        ai_handoff_summary    = COALESCE(v_sconv.ai_handoff_summary, v_lconv.ai_handoff_summary),
        last_message_text = CASE
          WHEN v_lconv.last_message_at IS NOT NULL
           AND (v_sconv.last_message_at IS NULL OR v_lconv.last_message_at > v_sconv.last_message_at)
          THEN v_lconv.last_message_text ELSE v_sconv.last_message_text END,
        last_message_at = GREATEST(v_sconv.last_message_at, v_lconv.last_message_at),
        updated_at = now()
      WHERE id = v_sconv.id;

      DELETE FROM conversations WHERE id = v_lconv.id;
    END IF;
  END IF;

  -- 2. Contact-scoped rows with no per-contact uniqueness.
  UPDATE contact_notes                 SET contact_id = p_survivor WHERE contact_id = p_loser;
  UPDATE broadcast_recipients          SET contact_id = p_survivor WHERE contact_id = p_loser;
  UPDATE automation_logs               SET contact_id = p_survivor WHERE contact_id = p_loser;
  UPDATE automation_pending_executions SET contact_id = p_survivor WHERE contact_id = p_loser;
  UPDATE notifications                 SET contact_id = p_survivor WHERE contact_id = p_loser;

  -- Scheduled automations: don't queue the same automation twice.
  DELETE FROM automation_scheduled_queue q
    WHERE q.contact_id = p_loser
      AND EXISTS (SELECT 1 FROM automation_scheduled_queue x
                  WHERE x.contact_id = p_survivor AND x.automation_id = q.automation_id);
  UPDATE automation_scheduled_queue SET contact_id = p_survivor WHERE contact_id = p_loser;

  -- UNIQUE (contact_id, tag_id) / (contact_id, custom_field_id): the
  -- survivor's own row wins; the loser's duplicate goes with the loser.
  UPDATE contact_tags t SET contact_id = p_survivor
    WHERE t.contact_id = p_loser
      AND NOT EXISTS (SELECT 1 FROM contact_tags x
                      WHERE x.contact_id = p_survivor AND x.tag_id = t.tag_id);
  UPDATE contact_custom_values v SET contact_id = p_survivor
    WHERE v.contact_id = p_loser
      AND NOT EXISTS (SELECT 1 FROM contact_custom_values x
                      WHERE x.contact_id = p_survivor AND x.custom_field_id = v.custom_field_id);

  -- One open deal per contact per pipeline: a clashing open deal of the
  -- loser stays as it is and loses its contact link (ON DELETE SET NULL)
  -- instead of being changed or deleted.
  UPDATE deals d SET contact_id = p_survivor
    WHERE d.contact_id = p_loser
      AND NOT (d.status = 'open' AND EXISTS (
        SELECT 1 FROM deals x
        WHERE x.contact_id = p_survivor AND x.pipeline_id = d.pipeline_id AND x.status = 'open'));

  -- One active flow run per contact: history always moves; the loser's
  -- active run moves only if the survivor has none.
  UPDATE flow_runs SET contact_id = p_survivor
    WHERE contact_id = p_loser AND status <> 'active';
  UPDATE flow_runs SET contact_id = p_survivor
    WHERE contact_id = p_loser AND status = 'active'
      AND NOT EXISTS (SELECT 1 FROM flow_runs x
                      WHERE x.contact_id = p_survivor AND x.status = 'active');

  -- 3. Drop the loser first (frees its unique phone / wa_user_id), then
  -- fill the survivor's gaps.
  DELETE FROM contacts WHERE id = p_loser;

  UPDATE contacts SET
    phone             = CASE WHEN COALESCE(s.phone, '') = '' THEN COALESCE(l.phone, '') ELSE s.phone END,
    name              = COALESCE(NULLIF(s.name, ''), NULLIF(l.name, ''), s.name),
    email             = COALESCE(NULLIF(s.email, ''), l.email),
    company           = COALESCE(NULLIF(s.company, ''), l.company),
    avatar_url        = COALESCE(NULLIF(s.avatar_url, ''), l.avatar_url),
    wa_user_id        = COALESCE(s.wa_user_id, l.wa_user_id),
    wa_parent_user_id = COALESCE(s.wa_parent_user_id, l.wa_parent_user_id),
    marketing_opted_out    = s.marketing_opted_out OR l.marketing_opted_out,
    marketing_opted_out_at = CASE
      WHEN s.marketing_opted_out AND l.marketing_opted_out
        THEN LEAST(s.marketing_opted_out_at, l.marketing_opted_out_at)
      WHEN s.marketing_opted_out THEN s.marketing_opted_out_at
      WHEN l.marketing_opted_out THEN l.marketing_opted_out_at
      ELSE NULL END,
    updated_at = now()
  WHERE id = p_survivor;

  RETURN p_survivor;
END;
$$;


-- ============================================================
-- Permissões restritas
-- ============================================================

-- Só o servidor (service_role): rodam com privilégio de dono e não
-- verificam quem chama, então não podem ficar expostas na API.
REVOKE ALL ON FUNCTION public._bcast_bump(bid uuid, col text, delta integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public._bcast_bump(bid uuid, col text, delta integer) TO service_role;

REVOKE ALL ON FUNCTION public.claim_ai_reply_slot(conversation_id uuid, max_replies integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.claim_ai_reply_slot(conversation_id uuid, max_replies integer) TO service_role;

REVOKE ALL ON FUNCTION public.merge_contacts(p_survivor uuid, p_loser uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.merge_contacts(p_survivor uuid, p_loser uuid) TO service_role;

REVOKE ALL ON FUNCTION public.recompute_broadcast_counts(bid uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.recompute_broadcast_counts(bid uuid) TO service_role;

REVOKE ALL ON FUNCTION public.record_webhook_failure(endpoint_id uuid, max_failures integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.record_webhook_failure(endpoint_id uuid, max_failures integer) TO service_role;

REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(p_tag_ids uuid[], p_search text, p_limit integer, p_offset integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.filter_contacts_by_tags(p_tag_ids uuid[], p_search text, p_limit integer, p_offset integer) TO anon;
GRANT ALL ON FUNCTION public.filter_contacts_by_tags(p_tag_ids uuid[], p_search text, p_limit integer, p_offset integer) TO authenticated;
GRANT ALL ON FUNCTION public.filter_contacts_by_tags(p_tag_ids uuid[], p_search text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.increment_automation_execution_count(p_automation_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.increment_automation_execution_count(p_automation_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.increment_flow_execution_count(p_flow_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.increment_flow_execution_count(p_flow_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(p_account_id uuid, p_query text, p_match_count integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.match_ai_knowledge_fts(p_account_id uuid, p_query text, p_match_count integer) TO anon;
GRANT ALL ON FUNCTION public.match_ai_knowledge_fts(p_account_id uuid, p_query text, p_match_count integer) TO authenticated;
GRANT ALL ON FUNCTION public.match_ai_knowledge_fts(p_account_id uuid, p_query text, p_match_count integer) TO service_role;

REVOKE ALL ON FUNCTION public.match_ai_knowledge_semantic(p_account_id uuid, p_query_embedding text, p_match_count integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.match_ai_knowledge_semantic(p_account_id uuid, p_query_embedding text, p_match_count integer) TO anon;
GRANT ALL ON FUNCTION public.match_ai_knowledge_semantic(p_account_id uuid, p_query_embedding text, p_match_count integer) TO authenticated;
GRANT ALL ON FUNCTION public.match_ai_knowledge_semantic(p_account_id uuid, p_query_embedding text, p_match_count integer) TO service_role;

REVOKE ALL ON FUNCTION public.peek_invitation(p_token_hash text) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.peek_invitation(p_token_hash text) TO anon;
GRANT ALL ON FUNCTION public.peek_invitation(p_token_hash text) TO authenticated;
GRANT ALL ON FUNCTION public.peek_invitation(p_token_hash text) TO service_role;

REVOKE ALL ON FUNCTION public.redeem_invitation(p_token_hash text) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.redeem_invitation(p_token_hash text) TO anon;
GRANT ALL ON FUNCTION public.redeem_invitation(p_token_hash text) TO authenticated;
GRANT ALL ON FUNCTION public.redeem_invitation(p_token_hash text) TO service_role;

REVOKE ALL ON FUNCTION public.remove_account_member(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.remove_account_member(p_user_id uuid) TO anon;
GRANT ALL ON FUNCTION public.remove_account_member(p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.remove_account_member(p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.set_member_role(p_user_id uuid, p_new_role public.account_role_enum) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.set_member_role(p_user_id uuid, p_new_role public.account_role_enum) TO anon;
GRANT ALL ON FUNCTION public.set_member_role(p_user_id uuid, p_new_role public.account_role_enum) TO authenticated;
GRANT ALL ON FUNCTION public.set_member_role(p_user_id uuid, p_new_role public.account_role_enum) TO service_role;

REVOKE ALL ON FUNCTION public.renumber_task_stage(p_stage_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.renumber_task_stage(p_stage_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.renumber_task_stage(p_stage_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.transfer_account_ownership(p_new_owner_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON FUNCTION public.transfer_account_ownership(p_new_owner_user_id uuid) TO anon;
GRANT ALL ON FUNCTION public.transfer_account_ownership(p_new_owner_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.transfer_account_ownership(p_new_owner_user_id uuid) TO service_role;


-- ============================================================
-- 004_triggers.sql
-- ============================================================

-- ============================================================
-- 004 · Triggers
-- ============================================================
--
-- updated_at automático, contadores de campanha, notificações e o
-- cadastro: todo usuário novo em auth.users ganha conta e perfil.
-- ============================================================

CREATE TRIGGER ai_configs_updated_at BEFORE UPDATE ON public.ai_configs FOR EACH ROW EXECUTE FUNCTION public.update_ai_configs_updated_at();

CREATE TRIGGER ai_knowledge_documents_updated_at BEFORE UPDATE ON public.ai_knowledge_documents FOR EACH ROW EXECUTE FUNCTION public.update_ai_knowledge_documents_updated_at();

CREATE TRIGGER broadcast_recipients_aggregate AFTER INSERT OR DELETE OR UPDATE ON public.broadcast_recipients FOR EACH ROW EXECUTE FUNCTION public.broadcast_recipient_aggregate_trigger();

CREATE TRIGGER enforce_profile_privilege_columns BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_privilege_columns();

CREATE TRIGGER on_conversation_assigned AFTER INSERT OR UPDATE OF assigned_agent_id ON public.conversations FOR EACH ROW EXECUTE FUNCTION public.notify_conversation_assigned();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.accounts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.automations FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.broadcasts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.contacts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.conversations FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.deals FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.flows FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.message_templates FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.quick_replies FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.whatsapp_config FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.task_stages FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.calendar_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Cria a conta e o perfil de cada novo usuário (public.handle_new_user).
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();


-- ============================================================
-- 005_rls_policies.sql
-- ============================================================

-- ============================================================
-- 005 · Políticas de RLS
-- ============================================================
--
-- Quem pode ler e escrever cada tabela. Quase tudo é isolado por conta
-- (account_id) via public.is_account_member().
-- ============================================================


-- ============================================================
-- Contas, equipe e integrações
-- ============================================================

-- ---------- accounts ----------

CREATE POLICY accounts_select ON public.accounts FOR SELECT USING (public.is_account_member(id));

CREATE POLICY accounts_update ON public.accounts FOR UPDATE USING (public.is_account_member(id, 'admin'::public.account_role_enum)) WITH CHECK (public.is_account_member(id, 'admin'::public.account_role_enum));

-- ---------- profiles ----------

CREATE POLICY profiles_insert ON public.profiles FOR INSERT WITH CHECK ((auth.uid() = user_id));

CREATE POLICY profiles_select ON public.profiles FOR SELECT USING (((auth.uid() = user_id) OR public.is_account_member(account_id)));

CREATE POLICY profiles_update ON public.profiles FOR UPDATE USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

-- ---------- account_invitations ----------

CREATE POLICY account_invitations_modify ON public.account_invitations USING (public.is_account_member(account_id, 'admin'::public.account_role_enum)) WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY account_invitations_select ON public.account_invitations FOR SELECT USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

-- ---------- member_presence ----------

CREATE POLICY member_presence_select ON public.member_presence FOR SELECT USING (public.is_account_member(account_id));

-- ---------- notifications ----------

CREATE POLICY notifications_select ON public.notifications FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY notifications_update ON public.notifications FOR UPDATE USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

-- ---------- api_keys ----------

CREATE POLICY api_keys_delete ON public.api_keys FOR DELETE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY api_keys_insert ON public.api_keys FOR INSERT WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY api_keys_select ON public.api_keys FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY api_keys_update ON public.api_keys FOR UPDATE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

-- ---------- webhook_endpoints ----------

CREATE POLICY webhook_endpoints_delete ON public.webhook_endpoints FOR DELETE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY webhook_endpoints_insert ON public.webhook_endpoints FOR INSERT WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY webhook_endpoints_select ON public.webhook_endpoints FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY webhook_endpoints_update ON public.webhook_endpoints FOR UPDATE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));


-- ============================================================
-- Contatos
-- ============================================================

-- ---------- contacts ----------

CREATE POLICY contacts_delete ON public.contacts FOR DELETE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY contacts_insert ON public.contacts FOR INSERT WITH CHECK (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY contacts_select ON public.contacts FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY contacts_update ON public.contacts FOR UPDATE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

-- ---------- tags ----------

CREATE POLICY tags_delete ON public.tags FOR DELETE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY tags_insert ON public.tags FOR INSERT WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY tags_select ON public.tags FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY tags_update ON public.tags FOR UPDATE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

-- ---------- contact_tags ----------

CREATE POLICY contact_tags_modify ON public.contact_tags USING ((EXISTS ( SELECT 1
   FROM public.contacts c
  WHERE ((c.id = contact_tags.contact_id) AND public.is_account_member(c.account_id, 'agent'::public.account_role_enum))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.contacts c
  WHERE ((c.id = contact_tags.contact_id) AND public.is_account_member(c.account_id, 'agent'::public.account_role_enum)))));

CREATE POLICY contact_tags_select ON public.contact_tags FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.contacts c
  WHERE ((c.id = contact_tags.contact_id) AND public.is_account_member(c.account_id)))));

-- ---------- custom_fields ----------

CREATE POLICY custom_fields_delete ON public.custom_fields FOR DELETE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY custom_fields_insert ON public.custom_fields FOR INSERT WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY custom_fields_select ON public.custom_fields FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY custom_fields_update ON public.custom_fields FOR UPDATE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

-- ---------- contact_custom_values ----------

CREATE POLICY contact_custom_values_modify ON public.contact_custom_values USING ((EXISTS ( SELECT 1
   FROM public.contacts c
  WHERE ((c.id = contact_custom_values.contact_id) AND public.is_account_member(c.account_id, 'agent'::public.account_role_enum))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.contacts c
  WHERE ((c.id = contact_custom_values.contact_id) AND public.is_account_member(c.account_id, 'agent'::public.account_role_enum)))));

CREATE POLICY contact_custom_values_select ON public.contact_custom_values FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.contacts c
  WHERE ((c.id = contact_custom_values.contact_id) AND public.is_account_member(c.account_id)))));

-- ---------- contact_notes ----------

CREATE POLICY contact_notes_delete ON public.contact_notes FOR DELETE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY contact_notes_insert ON public.contact_notes FOR INSERT WITH CHECK (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY contact_notes_select ON public.contact_notes FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY contact_notes_update ON public.contact_notes FOR UPDATE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));


-- ============================================================
-- WhatsApp, conversas e mensagens
-- ============================================================

-- ---------- whatsapp_config ----------

CREATE POLICY whatsapp_config_delete ON public.whatsapp_config FOR DELETE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY whatsapp_config_insert ON public.whatsapp_config FOR INSERT WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY whatsapp_config_select ON public.whatsapp_config FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY whatsapp_config_update ON public.whatsapp_config FOR UPDATE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

-- ---------- conversations ----------

CREATE POLICY conversations_delete ON public.conversations FOR DELETE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY conversations_insert ON public.conversations FOR INSERT WITH CHECK (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY conversations_select ON public.conversations FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY conversations_update ON public.conversations FOR UPDATE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

-- ---------- messages ----------

CREATE POLICY messages_modify ON public.messages USING ((EXISTS ( SELECT 1
   FROM public.conversations c
  WHERE ((c.id = messages.conversation_id) AND public.is_account_member(c.account_id, 'agent'::public.account_role_enum))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.conversations c
  WHERE ((c.id = messages.conversation_id) AND public.is_account_member(c.account_id, 'agent'::public.account_role_enum)))));

CREATE POLICY messages_select ON public.messages FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.conversations c
  WHERE ((c.id = messages.conversation_id) AND public.is_account_member(c.account_id)))));

-- ---------- message_reactions ----------

CREATE POLICY message_reactions_modify ON public.message_reactions USING ((EXISTS ( SELECT 1
   FROM (public.messages m
     JOIN public.conversations c ON ((c.id = m.conversation_id)))
  WHERE ((m.id = message_reactions.message_id) AND public.is_account_member(c.account_id, 'agent'::public.account_role_enum))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.messages m
     JOIN public.conversations c ON ((c.id = m.conversation_id)))
  WHERE ((m.id = message_reactions.message_id) AND public.is_account_member(c.account_id, 'agent'::public.account_role_enum)))));

CREATE POLICY message_reactions_select ON public.message_reactions FOR SELECT USING ((EXISTS ( SELECT 1
   FROM (public.messages m
     JOIN public.conversations c ON ((c.id = m.conversation_id)))
  WHERE ((m.id = message_reactions.message_id) AND public.is_account_member(c.account_id)))));

-- ---------- message_templates ----------

CREATE POLICY message_templates_delete ON public.message_templates FOR DELETE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY message_templates_insert ON public.message_templates FOR INSERT WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY message_templates_select ON public.message_templates FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY message_templates_update ON public.message_templates FOR UPDATE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

-- ---------- quick_replies ----------

CREATE POLICY quick_replies_delete ON public.quick_replies FOR DELETE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY quick_replies_insert ON public.quick_replies FOR INSERT WITH CHECK (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY quick_replies_select ON public.quick_replies FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY quick_replies_update ON public.quick_replies FOR UPDATE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));


-- ============================================================
-- Funis e negócios
-- ============================================================

-- ---------- pipelines ----------

CREATE POLICY pipelines_delete ON public.pipelines FOR DELETE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY pipelines_insert ON public.pipelines FOR INSERT WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY pipelines_select ON public.pipelines FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY pipelines_update ON public.pipelines FOR UPDATE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

-- ---------- pipeline_stages ----------

CREATE POLICY pipeline_stages_modify ON public.pipeline_stages USING ((EXISTS ( SELECT 1
   FROM public.pipelines p
  WHERE ((p.id = pipeline_stages.pipeline_id) AND public.is_account_member(p.account_id, 'admin'::public.account_role_enum))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.pipelines p
  WHERE ((p.id = pipeline_stages.pipeline_id) AND public.is_account_member(p.account_id, 'admin'::public.account_role_enum)))));

CREATE POLICY pipeline_stages_select ON public.pipeline_stages FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.pipelines p
  WHERE ((p.id = pipeline_stages.pipeline_id) AND public.is_account_member(p.account_id)))));

-- ---------- deals ----------

CREATE POLICY deals_delete ON public.deals FOR DELETE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY deals_insert ON public.deals FOR INSERT WITH CHECK (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY deals_select ON public.deals FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY deals_update ON public.deals FOR UPDATE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));


-- ============================================================
-- Campanhas
-- ============================================================

-- ---------- broadcasts ----------

CREATE POLICY broadcasts_delete ON public.broadcasts FOR DELETE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY broadcasts_insert ON public.broadcasts FOR INSERT WITH CHECK (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY broadcasts_select ON public.broadcasts FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY broadcasts_update ON public.broadcasts FOR UPDATE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

-- ---------- broadcast_recipients ----------

CREATE POLICY broadcast_recipients_modify ON public.broadcast_recipients USING ((EXISTS ( SELECT 1
   FROM public.broadcasts b
  WHERE ((b.id = broadcast_recipients.broadcast_id) AND public.is_account_member(b.account_id, 'agent'::public.account_role_enum))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.broadcasts b
  WHERE ((b.id = broadcast_recipients.broadcast_id) AND public.is_account_member(b.account_id, 'agent'::public.account_role_enum)))));

CREATE POLICY broadcast_recipients_select ON public.broadcast_recipients FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.broadcasts b
  WHERE ((b.id = broadcast_recipients.broadcast_id) AND public.is_account_member(b.account_id)))));


-- ============================================================
-- Automações
-- ============================================================

-- ---------- automations ----------

CREATE POLICY automations_delete ON public.automations FOR DELETE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY automations_insert ON public.automations FOR INSERT WITH CHECK (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY automations_select ON public.automations FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY automations_update ON public.automations FOR UPDATE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

-- ---------- automation_steps ----------

CREATE POLICY automation_steps_modify ON public.automation_steps USING ((EXISTS ( SELECT 1
   FROM public.automations a
  WHERE ((a.id = automation_steps.automation_id) AND public.is_account_member(a.account_id, 'agent'::public.account_role_enum))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.automations a
  WHERE ((a.id = automation_steps.automation_id) AND public.is_account_member(a.account_id, 'agent'::public.account_role_enum)))));

CREATE POLICY automation_steps_select ON public.automation_steps FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.automations a
  WHERE ((a.id = automation_steps.automation_id) AND public.is_account_member(a.account_id)))));

-- ---------- automation_logs ----------

CREATE POLICY automation_logs_select ON public.automation_logs FOR SELECT USING (public.is_account_member(account_id));


-- ============================================================
-- Fluxos
-- ============================================================

-- ---------- flows ----------

CREATE POLICY flows_delete ON public.flows FOR DELETE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY flows_insert ON public.flows FOR INSERT WITH CHECK (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY flows_select ON public.flows FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY flows_update ON public.flows FOR UPDATE USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

-- ---------- flow_nodes ----------

CREATE POLICY flow_nodes_modify ON public.flow_nodes USING ((EXISTS ( SELECT 1
   FROM public.flows f
  WHERE ((f.id = flow_nodes.flow_id) AND public.is_account_member(f.account_id, 'agent'::public.account_role_enum))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.flows f
  WHERE ((f.id = flow_nodes.flow_id) AND public.is_account_member(f.account_id, 'agent'::public.account_role_enum)))));

CREATE POLICY flow_nodes_select ON public.flow_nodes FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.flows f
  WHERE ((f.id = flow_nodes.flow_id) AND public.is_account_member(f.account_id)))));

-- ---------- flow_runs ----------

CREATE POLICY flow_runs_select ON public.flow_runs FOR SELECT USING (public.is_account_member(account_id));

-- ---------- flow_run_events ----------

CREATE POLICY flow_run_events_select ON public.flow_run_events FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.flow_runs r
  WHERE ((r.id = flow_run_events.flow_run_id) AND public.is_account_member(r.account_id)))));


-- ============================================================
-- Agentes de IA
-- ============================================================

-- ---------- ai_configs ----------

CREATE POLICY ai_configs_delete ON public.ai_configs FOR DELETE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY ai_configs_insert ON public.ai_configs FOR INSERT WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY ai_configs_select ON public.ai_configs FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY ai_configs_update ON public.ai_configs FOR UPDATE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

-- ---------- ai_knowledge_documents ----------

CREATE POLICY ai_knowledge_documents_delete ON public.ai_knowledge_documents FOR DELETE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY ai_knowledge_documents_insert ON public.ai_knowledge_documents FOR INSERT WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY ai_knowledge_documents_select ON public.ai_knowledge_documents FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY ai_knowledge_documents_update ON public.ai_knowledge_documents FOR UPDATE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

-- ---------- ai_knowledge_chunks ----------

CREATE POLICY ai_knowledge_chunks_delete ON public.ai_knowledge_chunks FOR DELETE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY ai_knowledge_chunks_insert ON public.ai_knowledge_chunks FOR INSERT WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY ai_knowledge_chunks_select ON public.ai_knowledge_chunks FOR SELECT USING (public.is_account_member(account_id));

CREATE POLICY ai_knowledge_chunks_update ON public.ai_knowledge_chunks FOR UPDATE USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));

-- ---------- ai_usage_log ----------

CREATE POLICY ai_usage_log_select ON public.ai_usage_log FOR SELECT USING (public.is_account_member(account_id, 'admin'::public.account_role_enum));


-- ============================================================
-- Cobrança da assinatura
-- ============================================================

-- ---------- subscriptions ----------

CREATE POLICY subscriptions_select ON public.subscriptions FOR SELECT USING (public.is_account_member(account_id));

-- ---------- payments ----------

CREATE POLICY payments_select ON public.payments FOR SELECT USING (public.is_account_member(account_id));


-- ============================================================
-- Tarefas
-- ============================================================

-- Quadro pessoal: só o dono (user_id) vê e edita, e só enquanto for membro
-- da conta. Contato e negócio vinculados precisam ser da mesma conta.

-- ---------- task_stages ----------

CREATE POLICY task_stages_delete ON public.task_stages FOR DELETE TO authenticated USING (((user_id = auth.uid()) AND public.is_account_member(account_id)));

CREATE POLICY task_stages_insert ON public.task_stages FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND public.is_account_member(account_id)));

CREATE POLICY task_stages_select ON public.task_stages FOR SELECT TO authenticated USING (((user_id = auth.uid()) AND public.is_account_member(account_id)));

CREATE POLICY task_stages_update ON public.task_stages FOR UPDATE TO authenticated USING (((user_id = auth.uid()) AND public.is_account_member(account_id))) WITH CHECK (((user_id = auth.uid()) AND public.is_account_member(account_id)));

-- ---------- tasks ----------

CREATE POLICY tasks_delete ON public.tasks FOR DELETE TO authenticated USING (((user_id = auth.uid()) AND public.is_account_member(account_id)));

CREATE POLICY tasks_insert ON public.tasks FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND public.is_account_member(account_id) AND ((contact_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.contacts c
  WHERE ((c.id = tasks.contact_id) AND (c.account_id = tasks.account_id))))) AND ((deal_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.deals d
  WHERE ((d.id = tasks.deal_id) AND (d.account_id = tasks.account_id)))))));

CREATE POLICY tasks_select ON public.tasks FOR SELECT TO authenticated USING (((user_id = auth.uid()) AND public.is_account_member(account_id)));

CREATE POLICY tasks_update ON public.tasks FOR UPDATE TO authenticated USING (((user_id = auth.uid()) AND public.is_account_member(account_id))) WITH CHECK (((user_id = auth.uid()) AND public.is_account_member(account_id) AND ((contact_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.contacts c
  WHERE ((c.id = tasks.contact_id) AND (c.account_id = tasks.account_id))))) AND ((deal_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.deals d
  WHERE ((d.id = tasks.deal_id) AND (d.account_id = tasks.account_id)))))));


-- ============================================================
-- Agenda
-- ============================================================

-- Agenda da conta: todos os membros veem; agentes em diante marcam e
-- alteram; só admins mudam as configurações. A IA grava pelo servidor
-- (service_role), fora da RLS.

-- ---------- calendar_settings ----------

CREATE POLICY calendar_settings_insert ON public.calendar_settings FOR INSERT TO authenticated WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

CREATE POLICY calendar_settings_select ON public.calendar_settings FOR SELECT TO authenticated USING (public.is_account_member(account_id));

CREATE POLICY calendar_settings_update ON public.calendar_settings FOR UPDATE TO authenticated USING (public.is_account_member(account_id, 'admin'::public.account_role_enum)) WITH CHECK (public.is_account_member(account_id, 'admin'::public.account_role_enum));

-- ---------- appointments ----------

CREATE POLICY appointments_delete ON public.appointments FOR DELETE TO authenticated USING (public.is_account_member(account_id, 'agent'::public.account_role_enum));

CREATE POLICY appointments_insert ON public.appointments FOR INSERT TO authenticated WITH CHECK ((public.is_account_member(account_id, 'agent'::public.account_role_enum) AND ((contact_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.contacts c
  WHERE ((c.id = appointments.contact_id) AND (c.account_id = appointments.account_id)))))));

CREATE POLICY appointments_select ON public.appointments FOR SELECT TO authenticated USING (public.is_account_member(account_id));

CREATE POLICY appointments_update ON public.appointments FOR UPDATE TO authenticated USING (public.is_account_member(account_id, 'agent'::public.account_role_enum)) WITH CHECK ((public.is_account_member(account_id, 'agent'::public.account_role_enum) AND ((contact_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.contacts c
  WHERE ((c.id = appointments.contact_id) AND (c.account_id = appointments.account_id)))))));


-- ============================================================
-- Permissões restritas de tabelas e colunas
-- ============================================================

REVOKE ALL ON TABLE public.notifications FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON TABLE public.notifications TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.notifications TO authenticated;
GRANT ALL ON TABLE public.notifications TO service_role;

GRANT UPDATE(read_at) ON TABLE public.notifications TO authenticated;


-- ============================================================
-- 006_storage.sql
-- ============================================================

-- ============================================================
-- 006 · Storage
-- ============================================================
--
-- Buckets públicos de arquivos e quem pode enviar, alterar e apagar.
-- avatars: foto de perfil (pasta = id do usuário).
-- chat-media / flow-media: mídia da conta (pasta = account-<id da conta>).
-- ============================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', true, 2097152, ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
ON CONFLICT (id) DO NOTHING;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('chat-media', 'chat-media', true, 16777216, ARRAY['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/3gpp', 'application/pdf', 'application/vnd.ms-powerpoint', 'application/msword', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/plain', 'audio/ogg', 'audio/mpeg', 'audio/aac', 'audio/mp4', 'audio/amr'])
ON CONFLICT (id) DO NOTHING;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('flow-media', 'flow-media', true, 16777216, ARRAY['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/3gpp', 'application/pdf', 'application/vnd.ms-powerpoint', 'application/msword', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/plain'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Avatars are publicly readable" ON storage.objects FOR SELECT
  USING ((bucket_id = 'avatars'::text));

CREATE POLICY "Chat media is publicly readable" ON storage.objects FOR SELECT
  USING ((bucket_id = 'chat-media'::text));

CREATE POLICY "Flow media is publicly readable" ON storage.objects FOR SELECT
  USING ((bucket_id = 'flow-media'::text));

CREATE POLICY "Members can delete chat media" ON storage.objects FOR DELETE
  USING (((bucket_id = 'chat-media'::text) AND (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (('account-'::text || (p.account_id)::text) = (storage.foldername(objects.name))[1]))))));

CREATE POLICY "Members can delete flow media" ON storage.objects FOR DELETE
  USING (((bucket_id = 'flow-media'::text) AND ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (('account-'::text || (p.account_id)::text) = (storage.foldername(objects.name))[1])))) OR ((auth.uid())::text = (storage.foldername(name))[1]))));

CREATE POLICY "Members can update chat media" ON storage.objects FOR UPDATE
  USING (((bucket_id = 'chat-media'::text) AND (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (('account-'::text || (p.account_id)::text) = (storage.foldername(objects.name))[1]))))));

CREATE POLICY "Members can update flow media" ON storage.objects FOR UPDATE
  USING (((bucket_id = 'flow-media'::text) AND ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (('account-'::text || (p.account_id)::text) = (storage.foldername(objects.name))[1])))) OR ((auth.uid())::text = (storage.foldername(name))[1]))));

CREATE POLICY "Members can upload chat media" ON storage.objects FOR INSERT
  WITH CHECK (((bucket_id = 'chat-media'::text) AND (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (('account-'::text || (p.account_id)::text) = (storage.foldername(objects.name))[1]))))));

CREATE POLICY "Members can upload flow media" ON storage.objects FOR INSERT
  WITH CHECK (((bucket_id = 'flow-media'::text) AND ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (('account-'::text || (p.account_id)::text) = (storage.foldername(objects.name))[1])))) OR ((auth.uid())::text = (storage.foldername(name))[1]))));

CREATE POLICY "Users can delete their own avatar" ON storage.objects FOR DELETE
  USING (((bucket_id = 'avatars'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));

CREATE POLICY "Users can update their own avatar" ON storage.objects FOR UPDATE
  USING (((bucket_id = 'avatars'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));

CREATE POLICY "Users can upload their own avatar" ON storage.objects FOR INSERT
  WITH CHECK (((bucket_id = 'avatars'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));



-- ============================================================
-- 007_realtime.sql
-- ============================================================

-- ============================================================
-- 007 · Realtime
-- ============================================================
--
-- Tabelas que o app escuta ao vivo (caixa de entrada, presença, notificações).
-- ============================================================

ALTER PUBLICATION supabase_realtime ADD TABLE public.conversations;
ALTER PUBLICATION supabase_realtime ADD TABLE public.flow_runs;
ALTER PUBLICATION supabase_realtime ADD TABLE public.member_presence;
ALTER PUBLICATION supabase_realtime ADD TABLE public.message_reactions;
ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
ALTER PUBLICATION supabase_realtime ADD TABLE public.appointments;
