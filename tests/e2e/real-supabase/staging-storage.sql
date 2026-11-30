-- Storage buckets and policies exactly as production (read 1 Dec 2026).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('message-attachments', 'message-attachments', false, 10485760, array['image/jpeg','image/png','image/webp','image/gif','image/heic','application/pdf']),
  ('milestone-evidence', 'milestone-evidence', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic','application/pdf']),
  ('portfolio', 'portfolio', true, 52428800, array['image/jpeg','image/png','image/webp','image/gif','image/heic','video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists message_attachments_participant_insert on storage.objects;
drop policy if exists message_attachments_participant_read on storage.objects;
drop policy if exists milestone_evidence_read on storage.objects;
drop policy if exists milestone_evidence_upload on storage.objects;
drop policy if exists portfolio_owner_delete on storage.objects;
drop policy if exists portfolio_owner_write on storage.objects;
drop policy if exists portfolio_public_read on storage.objects;
create policy message_attachments_participant_insert on storage.objects for insert to authenticated
  with check ((bucket_id = 'message-attachments'::text) and public.is_conversation_participant((((storage.foldername(name))[1] || ':'::text) || (storage.foldername(name))[2])));
create policy message_attachments_participant_read on storage.objects for select to authenticated
  using ((bucket_id = 'message-attachments'::text) and public.is_conversation_participant((((storage.foldername(name))[1] || ':'::text) || (storage.foldername(name))[2]))
         and ((owner_id = ((select auth.uid() as uid))::text) or public.attachment_readable(name)));
create policy milestone_evidence_read on storage.objects for select to authenticated
  using ((bucket_id = 'milestone-evidence'::text) and public.is_payment_plan_party((storage.foldername(name))[1]));
create policy milestone_evidence_upload on storage.objects for insert to authenticated
  with check ((bucket_id = 'milestone-evidence'::text) and public.is_payment_plan_party((storage.foldername(name))[1], true));
create policy portfolio_owner_delete on storage.objects for delete to public
  using ((bucket_id = 'portfolio'::text) and (((select auth.uid() as uid))::text = (storage.foldername(name))[1]));
create policy portfolio_owner_write on storage.objects for insert to public
  with check ((bucket_id = 'portfolio'::text) and (((select auth.uid() as uid))::text = (storage.foldername(name))[1]));
create policy portfolio_public_read on storage.objects for select to public
  using (bucket_id = 'portfolio'::text);
