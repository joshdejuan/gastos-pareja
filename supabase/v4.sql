-- =====================================================================
--  Gastos v4: etiquetas, reglas de categoría automática, plantillas y avisos
--  (se aplica después de schema.sql y v3.sql)
-- =====================================================================

-- ---------- Etiquetas ----------
create table if not exists public.tags (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 30),
  color        text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at   timestamptz not null default now()
);
create unique index if not exists tags_name_uq on public.tags (household_id, lower(name));

alter table public.transactions add column if not exists tag_ids uuid[] not null default '{}';
alter table public.recurring    add column if not exists tag_ids uuid[] not null default '{}';
create index if not exists transactions_tags_idx on public.transactions using gin (tag_ids);

-- ---------- Reglas: "si el concepto contiene X → categoría Y" ----------
create table if not exists public.rules (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  pattern      text not null check (char_length(btrim(pattern)) between 2 and 60),
  category_id  uuid not null,
  created_by   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at   timestamptz not null default now(),
  foreign key (category_id, household_id) references public.categories(id, household_id) on delete cascade
);
create unique index if not exists rules_pattern_uq on public.rules (household_id, lower(btrim(pattern)));

-- ---------- Plantillas ----------
create table if not exists public.templates (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  kind         text not null check (kind in ('expense', 'income')),
  category_id  uuid not null,
  amount_cents integer check (amount_cents is null or (amount_cents > 0 and amount_cents <= 100000000)),
  description  text not null check (char_length(description) between 1 and 120),
  tag_ids      uuid[] not null default '{}',
  created_by   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at   timestamptz not null default now(),
  foreign key (category_id, household_id) references public.categories(id, household_id) on delete cascade
);

-- ---------- Avisos del hogar ----------
alter table public.households
  add column if not exists balance_alert_cents integer check (balance_alert_cents is null or balance_alert_cents between -100000000 and 100000000),
  add column if not exists budget_alert_pct smallint default 80 check (budget_alert_pct is null or budget_alert_pct between 50 and 100);
grant update (balance_alert_cents, budget_alert_pct) on public.households to authenticated;

-- ---------- Validación de etiquetas (máx. 10, todas del mismo hogar) ----------
create or replace function public.check_tag_ids() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  if new.tag_ids is null then new.tag_ids := '{}'; end if;
  new.tag_ids := array(select distinct x from unnest(new.tag_ids) x);
  if cardinality(new.tag_ids) > 10 then raise exception 'Máximo 10 etiquetas por movimiento'; end if;
  if cardinality(new.tag_ids) > 0 then
    select count(*) into v_n from public.tags t where t.id = any(new.tag_ids) and t.household_id = new.household_id;
    if v_n <> cardinality(new.tag_ids) then raise exception 'Etiqueta no válida'; end if;
  end if;
  return new;
end $$;
drop trigger if exists tx_tags on public.transactions;
create trigger tx_tags before insert or update of tag_ids on public.transactions for each row execute function public.check_tag_ids();
drop trigger if exists rec_tags on public.recurring;
create trigger rec_tags before insert or update of tag_ids on public.recurring for each row execute function public.check_tag_ids();
drop trigger if exists tpl_tags on public.templates;
create trigger tpl_tags before insert or update of tag_ids on public.templates for each row execute function public.check_tag_ids();
drop trigger if exists tpl_category_kind on public.templates;
create trigger tpl_category_kind before insert or update on public.templates for each row execute function public.check_category_kind();

-- Al borrar una etiqueta, se quita de todos los movimientos, periódicos y plantillas
create or replace function public.untag_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.transactions set tag_ids = array_remove(tag_ids, old.id) where household_id = old.household_id and old.id = any(tag_ids);
  update public.recurring    set tag_ids = array_remove(tag_ids, old.id) where household_id = old.household_id and old.id = any(tag_ids);
  update public.templates    set tag_ids = array_remove(tag_ids, old.id) where household_id = old.household_id and old.id = any(tag_ids);
  return old;
end $$;
drop trigger if exists tags_untag on public.tags;
create trigger tags_untag after delete on public.tags for each row execute function public.untag_deleted();
revoke execute on function public.untag_deleted(), public.check_tag_ids() from public, anon, authenticated;

-- ---------- Permisos y RLS ----------
alter table public.tags      enable row level security;
alter table public.rules     enable row level security;
alter table public.templates enable row level security;
revoke all on public.tags, public.rules, public.templates from anon, authenticated;

grant select, insert, delete on public.tags to authenticated;
grant update (name, color) on public.tags to authenticated;
grant select, insert, delete on public.rules to authenticated;
grant update (pattern, category_id) on public.rules to authenticated;
grant select, insert, delete on public.templates to authenticated;
grant update (category_id, amount_cents, description, tag_ids) on public.templates to authenticated;
grant update (tag_ids) on public.transactions, public.recurring to authenticated;

drop policy if exists tag_select on public.tags;  drop policy if exists tag_insert on public.tags;
drop policy if exists tag_update on public.tags;  drop policy if exists tag_delete on public.tags;
create policy tag_select on public.tags for select to authenticated using (household_id = public.my_household_id());
create policy tag_insert on public.tags for insert to authenticated with check (household_id = public.my_household_id());
create policy tag_update on public.tags for update to authenticated using (household_id = public.my_household_id());
create policy tag_delete on public.tags for delete to authenticated using (household_id = public.my_household_id());

drop policy if exists rule_select on public.rules; drop policy if exists rule_insert on public.rules;
drop policy if exists rule_update on public.rules; drop policy if exists rule_delete on public.rules;
create policy rule_select on public.rules for select to authenticated using (household_id = public.my_household_id());
create policy rule_insert on public.rules for insert to authenticated with check (household_id = public.my_household_id() and created_by = auth.uid());
create policy rule_update on public.rules for update to authenticated using (household_id = public.my_household_id());
create policy rule_delete on public.rules for delete to authenticated using (household_id = public.my_household_id());

drop policy if exists tpl_select on public.templates; drop policy if exists tpl_insert on public.templates;
drop policy if exists tpl_update on public.templates; drop policy if exists tpl_delete on public.templates;
create policy tpl_select on public.templates for select to authenticated using (household_id = public.my_household_id());
create policy tpl_insert on public.templates for insert to authenticated with check (household_id = public.my_household_id() and created_by = auth.uid());
create policy tpl_update on public.templates for update to authenticated using (household_id = public.my_household_id());
create policy tpl_delete on public.templates for delete to authenticated using (household_id = public.my_household_id());

-- ---------- Periódicos: copiar también las etiquetas ----------
create or replace function public.run_recurring_internal(p_household uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; v_n integer := 0; v_step interval; v_today date := public.today_local();
begin
  for r in select * from public.recurring
           where active and next_date <= v_today
             and (end_date is null or next_date <= end_date)
             and (p_household is null or household_id = p_household)
           for update skip locked
  loop
    v_step := public.recurring_step(r.frequency, r.interval_count);
    while r.next_date <= v_today and (r.end_date is null or r.next_date <= r.end_date) and v_n < 1000 loop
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

-- ---------- Tiempo real ----------
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.tags, public.rules, public.templates;
  end if;
end $$;
