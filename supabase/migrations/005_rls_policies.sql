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
