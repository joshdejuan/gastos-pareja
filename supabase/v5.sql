-- =====================================================================
--  Gastos v5: foto del ticket en cada movimiento (Supabase Storage, privado)
--  Ruta de cada foto: <id del hogar>/<id aleatorio>.jpg
-- =====================================================================

alter table public.transactions add column if not exists receipt_path text
  check (receipt_path is null or receipt_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$');
grant update (receipt_path) on public.transactions to authenticated;

-- La foto tiene que estar en la carpeta del propio hogar
create or replace function public.check_receipt_path() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.receipt_path is not null and split_part(new.receipt_path, '/', 1) <> new.household_id::text then
    raise exception 'Ticket no válido';
  end if;
  return new;
end $$;
drop trigger if exists tx_receipt on public.transactions;
create trigger tx_receipt before insert or update of receipt_path on public.transactions
  for each row execute function public.check_receipt_path();

-- Almacén privado: máx. 5 MB por foto, solo imágenes
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tickets', 'tickets', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Cada hogar solo ve, sube y borra fotos de su propia carpeta
drop policy if exists tickets_select on storage.objects;
drop policy if exists tickets_insert on storage.objects;
drop policy if exists tickets_delete on storage.objects;
create policy tickets_select on storage.objects for select to authenticated
  using (bucket_id = 'tickets' and (storage.foldername(name))[1] = public.my_household_id()::text);
create policy tickets_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'tickets' and (storage.foldername(name))[1] = public.my_household_id()::text);
create policy tickets_delete on storage.objects for delete to authenticated
  using (bucket_id = 'tickets' and (storage.foldername(name))[1] = public.my_household_id()::text);
