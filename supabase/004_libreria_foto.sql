-- Libreria: immagini dei libri. Spazio privato nuovo; ogni regola vale solo per 'libreria-foto'.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('libreria-foto', 'libreria-foto', false, 1048576, array['image/jpeg']);
-- Percorso: <libreria>/<libro>/<immagine>.jpg — entra solo chi fa parte di quella libreria.
create policy libreria_foto_read on storage.objects for select to authenticated
  using (bucket_id = 'libreria-foto' and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then public.libreria_is_member(((storage.foldername(name))[1])::uuid) else false end);
create policy libreria_foto_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'libreria-foto' and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then public.libreria_is_member(((storage.foldername(name))[1])::uuid) else false end);
create policy libreria_foto_delete on storage.objects for delete to authenticated
  using (bucket_id = 'libreria-foto' and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then public.libreria_is_member(((storage.foldername(name))[1])::uuid) else false end);
