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
