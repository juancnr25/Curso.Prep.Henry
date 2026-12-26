-- Sincronización del Lector de libros (tablas propias; no toca nada de Cuadernillo ni de David)
-- Cada "espacio" es la huella de la clave de JC. Los datos llegan ya cifrados desde el equipo.
create table public.lector_spaces (
  space text primary key,
  ver bigint not null default 0,
  bytes bigint not null default 0,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create table public.lector_sync (
  space text not null references public.lector_spaces(space) on delete cascade,
  id text not null,
  ver bigint not null,
  data bytea,
  deleted boolean not null default false,
  device text,
  updated_at timestamptz not null default now(),
  primary key (space, id)
);
create index lector_sync_ver on public.lector_sync (space, ver);
alter table public.lector_sync alter column data set storage external;
alter table public.lector_spaces enable row level security;
alter table public.lector_sync enable row level security;
revoke all on public.lector_spaces, public.lector_sync from public, anon, authenticated;

create function public.lector_open(p_space text, p_create boolean default false) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare s public.lector_spaces;
begin
  if p_space is null or p_space !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok', false, 'err', 'clave'); end if;
  update public.lector_spaces set last_seen = now() where space = p_space returning * into s;
  if not found then
    if not p_create then return jsonb_build_object('ok', false, 'err', 'no-existe'); end if;
    perform pg_advisory_xact_lock(727001);
    if (select count(*) from public.lector_spaces) >= 3 then return jsonb_build_object('ok', false, 'err', 'cupo'); end if;
    insert into public.lector_spaces(space) values (p_space) on conflict do nothing;
    return jsonb_build_object('ok', true, 'created', true, 'ver', 0, 'bytes', 0);
  end if;
  return jsonb_build_object('ok', true, 'created', false, 'ver', s.ver, 'bytes', s.bytes);
end $$;

-- Cambios posteriores a p_since. El contenido de los libros (c:…) se pide aparte.
create function public.lector_pull(p_space text, p_since bigint default 0) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare top bigint; r jsonb; hasta bigint; n int; total int;
begin
  select ver into top from public.lector_spaces where space = p_space;
  if not found then return jsonb_build_object('ok', false, 'err', 'no-existe'); end if;
  with c as (
    select id, ver, deleted, device, data,
           sum(coalesce(length(data), 0)) over (order by ver) acc, row_number() over (order by ver) rn
    from public.lector_sync where space = p_space and ver > p_since and left(id, 2) <> 'c:' and ver <= top)
  select count(*) filter (where rn = 1 or (acc <= 2500000 and rn <= 200)), count(*),
         max(ver) filter (where rn = 1 or (acc <= 2500000 and rn <= 200)),
         jsonb_agg(jsonb_build_object('id', id, 'ver', ver, 'del', deleted, 'dev', device,
           'data', translate(encode(data, 'base64'), E'\n', '')) order by ver) filter (where rn = 1 or (acc <= 2500000 and rn <= 200))
    into n, total, hasta, r from c;
  return jsonb_build_object('ok', true, 'rows', coalesce(r, '[]'::jsonb), 'more', total > n,
                            'upto', case when total > n then hasta else top end);
end $$;

create function public.lector_get(p_space text, p_id text) returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce((select jsonb_build_object('ok', true, 'id', id, 'ver', ver, 'del', deleted, 'dev', device,
    'data', translate(encode(data, 'base64'), E'\n', '')) from public.lector_sync where space = p_space and id = p_id),
    jsonb_build_object('ok', false, 'err', 'no-hay'));
$$;

-- Guarda un registro solo si nadie lo cambió desde p_base (null = sin comprobar, para contenido de libros).
create function public.lector_put(p_space text, p_id text, p_base bigint, p_data text, p_del boolean default false, p_dev text default null) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare s public.lector_spaces; o public.lector_sync; d bytea; dif bigint; v bigint; b text;
begin
  select * into s from public.lector_spaces where space = p_space for update;
  if not found then return jsonb_build_object('ok', false, 'err', 'no-existe'); end if;
  if p_id is null or p_id !~ '^[bcpns]:' or length(p_id) > 200 then return jsonb_build_object('ok', false, 'err', 'id'); end if;
  if length(coalesce(p_data, '')) > 9000000 then return jsonb_build_object('ok', false, 'err', 'grande'); end if;
  d := case when p_del then null else decode(p_data, 'base64') end;
  if not p_del and (d is null or length(d) < 28) then return jsonb_build_object('ok', false, 'err', 'vacio'); end if;
  select * into o from public.lector_sync where space = p_space and id = p_id;
  if p_base is not null and coalesce(o.ver, 0) <> p_base then
    return jsonb_build_object('ok', false, 'err', 'conflicto', 'row', public.lector_get(p_space, p_id));
  end if;
  dif := coalesce(length(d), 0) - coalesce(length(o.data), 0);
  if dif > 0 and (s.bytes + dif > 150000000 or (select sum(bytes) from public.lector_spaces) + dif > 250000000) then
    return jsonb_build_object('ok', false, 'err', 'lleno');
  end if;
  v := s.ver + 1;
  insert into public.lector_sync(space, id, ver, data, deleted, device, updated_at)
  values (p_space, p_id, v, d, p_del, left(p_dev, 40), now())
  on conflict (space, id) do update set ver = v, data = d, deleted = p_del, device = excluded.device, updated_at = now();
  -- Quitar un libro borra también su contenido, su avance y sus notas
  if p_del and left(p_id, 2) = 'b:' then
    b := substr(p_id, 3);
    with q as (delete from public.lector_sync where space = p_space
      and (id in ('p:' || b, 'n:' || b) or left(id, length(b) + 3) = 'c:' || b || ':') returning length(data) l)
    select dif - coalesce(sum(l), 0) into dif from q;
  end if;
  update public.lector_spaces set ver = v, bytes = bytes + dif, last_seen = now() where space = p_space;
  return jsonb_build_object('ok', true, 'ver', v);
end $$;

revoke all on function public.lector_open(text, boolean), public.lector_pull(text, bigint), public.lector_get(text, text), public.lector_put(text, text, bigint, text, boolean, text) from public;
grant execute on function public.lector_open(text, boolean), public.lector_pull(text, bigint), public.lector_get(text, text), public.lector_put(text, text, bigint, text, boolean, text) to anon, authenticated;
