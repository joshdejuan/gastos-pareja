-- =====================================================================
--  Gastos v7: cambiar la frecuencia, el día y la hora de un movimiento periódico
-- =====================================================================
alter table public.recurring add column if not exists run_time time;   -- hora (Madrid) a la que se apunta; vacía = al empezar el día

-- Un periódico "toca" cuando llega su fecha y, si tiene hora, esa hora (horario de Madrid)
create or replace function public.run_recurring_internal(p_household uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; v_n integer := 0; v_step interval; v_now timestamp := (now() at time zone 'Europe/Madrid');
begin
  for r in select * from public.recurring
           where active and (next_date + coalesce(run_time, time '00:00')) <= v_now
             and (end_date is null or next_date <= end_date)
             and (p_household is null or household_id = p_household)
           for update skip locked
  loop
    v_step := public.recurring_step(r.frequency, r.interval_count);
    while (r.next_date + coalesce(r.run_time, time '00:00')) <= v_now and (r.end_date is null or r.next_date <= r.end_date) and v_n < 1000 loop
      insert into public.transactions (household_id, kind, category_id, paid_by, amount_cents, description,
                                       payer_share_pct, spent_on, recurring_id, created_by, tag_ids)
      values (r.household_id, r.kind, r.category_id, r.paid_by, r.amount_cents, r.description,
              r.payer_share_pct, r.next_date, r.id, r.created_by, r.tag_ids);
      r.occurrences := r.occurrences + 1;
      r.next_date := (r.start_date + r.occurrences * v_step)::date;
      v_n := v_n + 1;
    end loop;
    update public.recurring set occurrences = r.occurrences, next_date = r.next_date where id = r.id;
  end loop;
  return v_n;
end $$;
revoke execute on function public.run_recurring_internal(uuid) from public, anon, authenticated;

-- Cambia frecuencia, próxima fecha y hora. Los movimientos ya creados no cambian.
-- Si ya existe uno de esta serie en la nueva fecha, empieza en la siguiente para no duplicarlo.
create or replace function public.reschedule_recurring(p_id uuid, p_next date, p_frequency text, p_every integer, p_time time)
returns date
language plpgsql security definer set search_path = '' as $$
declare r public.recurring; v_step interval; v_dup boolean;
begin
  select * into r from public.recurring where id = p_id for update;
  if r.id is null or r.household_id is distinct from public.my_household_id() then raise exception 'Movimiento periódico no encontrado'; end if;
  if p_frequency not in ('weekly', 'monthly', 'yearly') or p_every is null or p_every not between 1 and 12 then raise exception 'Frecuencia no válida'; end if;
  if p_next is null or p_next < public.today_local() - 366 or p_next > public.today_local() + 3660 then raise exception 'Fecha no válida'; end if;
  if r.end_date is not null and r.end_date < p_next then raise exception 'La próxima fecha es posterior a la fecha en que termina'; end if;
  v_step := public.recurring_step(p_frequency, p_every::smallint);
  v_dup := exists (select 1 from public.transactions t where t.recurring_id = p_id and t.spent_on = p_next);
  update public.recurring
     set frequency = p_frequency, interval_count = p_every, run_time = p_time, start_date = p_next,
         occurrences = case when v_dup then 1 else 0 end,
         next_date = case when v_dup then (p_next + v_step)::date else p_next end
   where id = p_id;
  return case when v_dup then (p_next + v_step)::date else p_next end;
end $$;
revoke execute on function public.reschedule_recurring(uuid, date, text, integer, time) from public, anon;
grant execute on function public.reschedule_recurring(uuid, date, text, integer, time) to authenticated;
