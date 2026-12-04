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
