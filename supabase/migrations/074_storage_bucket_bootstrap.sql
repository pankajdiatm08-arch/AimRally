-- ═══════════════════════════════════════════════════════════════════════
-- 074 — PRIVATE STORAGE BUCKET BOOTSTRAP
--
-- Production must not depend on a dashboard click that can be forgotten.
-- The application stores object paths and issues short-lived signed URLs;
-- all buckets therefore remain private.
-- ═══════════════════════════════════════════════════════════════════════

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('verification-documents', 'verification-documents', false, 26214400,
    array['application/pdf','image/jpeg','image/png','image/webp']),
  ('session-materials', 'session-materials', false, 2147483648,
    array[
      'application/pdf','text/plain','text/csv','application/zip',
      'image/jpeg','image/png','image/webp',
      'video/mp4','video/webm','audio/mpeg','audio/mp4','audio/webm',
      'text/vtt'
    ])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
