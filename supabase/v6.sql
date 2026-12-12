-- =====================================================================
--  Gastos v6: orden y visibilidad de los widgets de la pantalla de inicio (por persona)
-- =====================================================================
alter table public.household_members add column if not exists home_layout jsonb
  check (home_layout is null or (jsonb_typeof(home_layout) = 'object' and pg_column_size(home_layout) < 4000));
grant update (home_layout) on public.household_members to authenticated;
-- la política existente "hm_update" ya limita cada persona a su propia fila (user_id = auth.uid())
