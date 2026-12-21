-- =====================================================================
--  Gastos v8: keepalive sin privilegios (solo evita que el proyecto gratuito se pause)
--  Los periódicos los genera pg_cron cada hora y la app al abrirse.
-- =====================================================================
create or replace function public.keepalive() returns integer
language sql stable security invoker set search_path = '' as $$ select 1 $$;
revoke execute on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;
