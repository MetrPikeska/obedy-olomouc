-- obedy-olomouc: dish tags and menus read from a photo of the menu board (OCR)
-- Run after 0001 in the Supabase SQL editor.

-- ---------------------------------------------------------------- dish tags

alter table public.dishes add column if not exists tags text[];
alter table public.dishes add constraint dishes_tags_known check (
  tags is null or tags <@ array['maso', 'kure', 'ryba', 'vege', 'testoviny', 'asie', 'burger', 'sladke']
);

-- today's menu now carries the tags (new column goes last, so replace works)
create or replace view public.today_menu_items with (security_invoker = true) as
select m.restaurant_id, m.date, m.source, mi.position, mi.price,
       d.id as dish_id, d.name, d.slug, d.category, d.tags
from public.menus m
join public.menu_items mi on mi.menu_id = m.id
join public.dishes d on d.id = mi.dish_id
where m.date = (now() at time zone 'Europe/Prague')::date;

-- Batch tags from scripts/tag_dishes.py: [{id, tags: [...]}] (service role only)
create or replace function public.set_dish_tags(p jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update dishes d set tags = array(select jsonb_array_elements_text(x->'tags'))
  from jsonb_array_elements(p) x
  where d.id = (x->>'id')::bigint;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.set_dish_tags(jsonb) from public, anon, authenticated;
grant execute on function public.set_dish_tags(jsonb) to service_role;

-- ---------------------------------------------------------------- OCR submissions

create table public.menu_submissions (
  id            bigint generated always as identity primary key,
  user_id       uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  restaurant_id bigint not null references public.restaurants(id) on delete cascade,
  photo_path    text not null unique,
  status        text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected')),
  raw_json      jsonb,
  menu_id       bigint references public.menus(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index menu_submissions_user_idx on public.menu_submissions (user_id, created_at desc);

-- 10 photos a day per user, the photo must sit in the user's own storage folder
create or replace function public.limit_menu_submissions() returns trigger
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  select count(*) into n from menu_submissions
    where user_id = new.user_id and created_at > now() - interval '24 hours';
  if n >= 10 then raise exception 'Limit 10 fotek menu za 24 hodin'; end if;
  if split_part(new.photo_path, '/', 1) <> new.user_id::text then
    raise exception 'Fotka musí ležet ve vlastní složce';
  end if;
  return new;
end $$;
revoke execute on function public.limit_menu_submissions() from public, anon, authenticated;

create trigger menu_submissions_limits before insert on public.menu_submissions
  for each row execute function public.limit_menu_submissions();

alter table public.menu_submissions enable row level security;
create policy "own submissions" on public.menu_submissions for select to authenticated using (user_id = auth.uid());
create policy "own submission" on public.menu_submissions for insert to authenticated with check (user_id = auth.uid());
create policy "own pending upd" on public.menu_submissions for update to authenticated
  using (user_id = auth.uid() and status = 'pending') with check (user_id = auth.uid() and status = 'pending');

grant select on public.menu_submissions to authenticated;
grant insert (restaurant_id, photo_path) on public.menu_submissions to authenticated;
grant update (raw_json) on public.menu_submissions to authenticated;
grant all on public.menu_submissions to service_role;

-- Confirm a reviewed OCR result as today's menu of the place (source 'ocr').
-- p_items: [{name, price, category, tags}], checked here again: the browser can send anything.
create or replace function public.confirm_menu_submission(p_id bigint, p_items jsonb) returns bigint
language plpgsql security definer set search_path = public, extensions as $$
declare
  s menu_submissions; rslug text; mid bigint; did bigint; it jsonb; pos int := 0;
  dname text; dcat text; dprice int; dtags text[];
  today date := (now() at time zone 'Europe/Prague')::date;
begin
  select * into s from menu_submissions where id = p_id for update;
  if s.id is null or s.user_id <> auth.uid() then raise exception 'Neznámé menu'; end if;
  if s.status <> 'pending' then raise exception 'Menu už bylo zpracováno'; end if;
  if s.created_at < now() - interval '12 hours' then raise exception 'Fotka je starší než 12 hodin'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 30 then
    raise exception 'Menu musí mít 1 až 30 jídel';
  end if;
  if exists (select 1 from menus where restaurant_id = s.restaurant_id and date = today and source = 'menicka') then
    raise exception 'Podnik má dnešní menu z meníčka, fotka není potřeba';
  end if;

  select slug into rslug from restaurants where id = s.restaurant_id;
  insert into menus (restaurant_id, date, source) values (s.restaurant_id, today, 'ocr')
    on conflict (restaurant_id, date, source) do update set created_at = now()
    returning id into mid;
  delete from menu_items where menu_id = mid;

  for it in select * from jsonb_array_elements(p_items) loop
    dname := left(regexp_replace(trim(coalesce(it->>'name', '')), '\s+', ' ', 'g'), 200);
    continue when char_length(dname) < 3;
    dcat := case when it->>'category' in ('soup', 'main', 'dessert') then it->>'category' else 'main' end;
    dprice := case when (it->>'price') ~ '^\d{1,4}$' and (it->>'price')::int between 1 and 2000 then (it->>'price')::int end;
    dtags := array(
      select distinct t from jsonb_array_elements_text(case when jsonb_typeof(it->'tags') = 'array' then it->'tags' else '[]' end) t
      where t in ('maso', 'kure', 'ryba', 'vege', 'testoviny', 'asie', 'burger', 'sladke')
    );
    insert into dishes (restaurant_id, name, name_norm, category, slug, tags)
    values (s.restaurant_id, dname, normalize_dish(dname), dcat,
            left(rslug || '--' || trim(both '-' from regexp_replace(lower(unaccent(dname)), '[^a-z0-9]+', '-', 'g')), 120),
            nullif(dtags, '{}'))
    on conflict (restaurant_id, name_norm) do update set tags = coalesce(dishes.tags, excluded.tags)
    returning id into did;
    pos := pos + 1;
    insert into menu_items (menu_id, dish_id, price, position) values (mid, did, dprice, pos)
      on conflict do nothing;
  end loop;
  if pos = 0 then raise exception 'Žádné jídlo neprošlo kontrolou'; end if;

  update menu_submissions set status = 'confirmed', menu_id = mid where id = p_id;
  return mid;
end $$;
revoke execute on function public.confirm_menu_submission(bigint, jsonb) from public, anon;
grant execute on function public.confirm_menu_submission(bigint, jsonb) to authenticated;

-- storage: OCR photos go to photos/<uid>/menu-*.webp under the existing own-folder policy
