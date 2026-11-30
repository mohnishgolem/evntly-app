-- Reference rows production has (read 1 Dec 2026). No personal data.
insert into public.legal_document_versions (document, version, updated_at) values
  ('customer_terms', '2026-10-24', '2026-10-25T07:20:43.519952+00:00'),
  ('privacy_policy', '2026-10-24', '2026-10-25T07:20:43.519952+00:00'),
  ('cancellation_policy', '2026-10-24', '2026-10-25T07:20:43.519952+00:00'),
  ('vendor_agreement', '2026-10-24', '2026-10-25T07:20:43.519952+00:00'),
  ('vendor_fee_schedule', '2026-10-24', '2026-10-25T07:20:43.519952+00:00'),
  ('marketing_emails', '2026-10-24', '2026-10-25T07:20:43.519952+00:00')
on conflict do nothing;
insert into public.beta_program (id, capacity, invite_expiry_days, daily_send_limit, batch_size_limit)
values (1, 200, 14, 50, 10) on conflict do nothing;
