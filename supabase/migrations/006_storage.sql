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

