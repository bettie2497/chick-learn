begin;

create schema chick_shape_shop;
revoke all on schema chick_shape_shop from public, anon, authenticated;

create table chick_shape_shop.products (
  id text primary key,
  ordinal bigint generated always as identity,
  name text not null check (char_length(name) between 1 and 64),
  price text not null check (price ~ '^(0|[1-9][0-9]*)$'),
  emoji text,
  png text,
  check ((emoji is null) <> (png is null))
);
create table chick_shape_shop.purchases (
  user_id uuid references auth.users(id) on delete cascade,
  shape_id text references chick_shape_shop.products(id),
  primary key (user_id, shape_id)
);
alter table chick_shape_shop.products enable row level security;
alter table chick_shape_shop.purchases enable row level security;
revoke all on all tables in schema chick_shape_shop from public, anon, authenticated;

insert into chick_shape_shop.products(id,name,price,emoji) values
  ('shop:cloud','云朵','15','☁️'), ('shop:red-apple','红苹果','15','🍎'),
  ('shop:green-apple','青苹果','15','🍏'), ('shop:coconut','椰子','15','🥥'),
  ('shop:peach','桃子','15','🍑'), ('shop:croissant','牛角包','15','🥐'),
  ('shop:pretzel','蝴蝶饼','15','🥨'), ('shop:bagel','贝果','15','🥯'),
  ('shop:cheese','奶酪','15','🧀'), ('shop:bread','面包','15','🍞'),
  ('shop:sushi','寿司','15','🍣'), ('shop:cupcake','纸杯蛋糕','15','🧁'),
  ('shop:lollipop','棒棒糖','15','🍭'), ('shop:doughnut','甜甜圈','15','🍩'),
  ('shop:cake','蛋糕','15','🍰');

create function chick_shape_shop.subtract_amount(a text,b text)
returns text language plpgsql immutable strict set search_path='' as $$
declare
  a_end integer := length(a);
  b_end integer := length(b);
  borrow integer := 0;
  chunk integer;
  result text := '';
begin
  if a_end < b_end or (a_end = b_end and a collate "C" < b collate "C") then
    return null;
  end if;
  while a_end > 0 loop
    chunk := substr(a,greatest(1,a_end-8),least(9,a_end))::integer - borrow;
    if b_end > 0 then
      chunk := chunk - substr(b,greatest(1,b_end-8),least(9,b_end))::integer;
    end if;
    borrow := case when chunk < 0 then 1 else 0 end;
    result := lpad((chunk + borrow*1000000000)::text,9,'0') || result;
    a_end := a_end-9;
    b_end := b_end-9;
  end loop;
  return coalesce(nullif(ltrim(result,'0'),''),'0');
end;
$$;

create function chick_shape_shop.catalog()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',product.id,'name',product.name,'price',product.price,'emoji',product.emoji,
    'owned', purchase.user_id is not null) order by product.ordinal),'[]'::jsonb)
  from chick_shape_shop.products product
  left join chick_shape_shop.purchases purchase
    on purchase.shape_id=product.id and purchase.user_id=(select auth.uid());
$$;

create function chick_shape_shop.art(p_id text)
returns text language sql stable security definer set search_path='' as $$
  select png from chick_shape_shop.products where id=p_id;
$$;

create function chick_shape_shop.publish(p_id text,p_name text,p_price text,p_emoji text,p_png text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  clean_name text := btrim(coalesce(p_name,''));
  png_bytes bytea;
begin
  if auth.uid() is null or not chick_eggs.is_owner() then
    raise exception 'Only the island owner can publish shapes' using errcode='42501';
  end if;
  if coalesce(p_id,'') !~ '^shop:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or char_length(clean_name) not between 1 and 64
    or coalesce(p_price,'') !~ '^(0|[1-9][0-9]*)$'
    or (p_emoji is null) = (p_png is null) then
    raise exception 'Invalid shape';
  end if;
  if p_png is not null then
    if length(p_png) > 370000 or p_png !~ '^[A-Za-z0-9+/]+={0,2}$' then
      raise exception 'Invalid image';
    end if;
    png_bytes := decode(p_png,'base64');
    if length(png_bytes) < 45 or substring(png_bytes from 1 for 8) <> decode('89504e470d0a1a0a','hex')
      or substring(png_bytes from 13 for 12) <> decode('494844520000010000000100','hex')
      or substring(png_bytes from length(png_bytes)-7) <> decode('49454e44ae426082','hex') then
      raise exception 'Expected a 256 by 256 PNG';
    end if;
  elsif char_length(p_emoji) not between 1 and 32 or btrim(p_emoji) <> p_emoji then
    raise exception 'Invalid emoji';
  end if;
  insert into chick_shape_shop.products(id,name,price,emoji,png)
    values(p_id,clean_name,p_price,p_emoji,p_png) on conflict(id) do nothing;
  return exists(select 1 from chick_shape_shop.products where id=p_id and name=clean_name and price=p_price
    and emoji is not distinct from p_emoji and png is not distinct from p_png);
end;
$$;

create function chick_shape_shop.buy(p_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  caller uuid := auth.uid();
  item_price text;
  current_balance text;
  remaining text;
begin
  if caller is null then
    raise exception 'Sign in before buying shapes' using errcode='42501';
  end if;
  select price into item_price from chick_shape_shop.products where id=p_id;
  if not found then return jsonb_build_object('status','unavailable','owned',false); end if;
  if item_price='0' then
    insert into chick_eggs.wallets(user_id,balance) values(caller,'0') on conflict(user_id) do nothing;
  end if;
  -- Lock the same row used by voucher redemption and Kitty purchases.
  select balance into current_balance from chick_eggs.wallets where user_id=caller for update;
  current_balance := coalesce(current_balance,'0');
  if exists(select 1 from chick_shape_shop.purchases where user_id=caller and shape_id=p_id) then
    return jsonb_build_object('status','ok','owned',true,'balance',current_balance);
  end if;
  remaining := chick_shape_shop.subtract_amount(current_balance,item_price);
  if remaining is null then return jsonb_build_object('status','insufficient','owned',false,'balance',current_balance); end if;
  insert into chick_shape_shop.purchases(user_id,shape_id) values(caller,p_id);
  update chick_eggs.wallets set balance=remaining where user_id=caller;
  return jsonb_build_object('status','ok','owned',true,'balance',remaining);
end;
$$;

create function public.chick_shape_catalog()
returns jsonb language sql stable security invoker set search_path='' as $$ select chick_shape_shop.catalog() $$;
create function public.chick_shape_art(p_id text)
returns text language sql stable security invoker set search_path='' as $$ select chick_shape_shop.art(p_id) $$;
create function public.chick_shape_publish(p_id text,p_name text,p_price text,p_emoji text,p_png text)
returns boolean language sql security invoker set search_path='' as $$ select chick_shape_shop.publish(p_id,p_name,p_price,p_emoji,p_png) $$;
create function public.chick_shape_buy(p_id text)
returns jsonb language sql security invoker set search_path='' as $$ select chick_shape_shop.buy(p_id) $$;

revoke all on all functions in schema chick_shape_shop from public, anon, authenticated;
revoke all on function public.chick_shape_catalog(),public.chick_shape_art(text),
  public.chick_shape_publish(text,text,text,text,text),public.chick_shape_buy(text) from public, anon, authenticated;
grant usage on schema chick_shape_shop to anon, authenticated;
grant execute on function chick_shape_shop.catalog(),chick_shape_shop.art(text),
  public.chick_shape_catalog(),public.chick_shape_art(text) to anon, authenticated;
grant execute on function chick_shape_shop.publish(text,text,text,text,text),chick_shape_shop.buy(text),
  public.chick_shape_publish(text,text,text,text,text),public.chick_shape_buy(text) to authenticated;

commit;
