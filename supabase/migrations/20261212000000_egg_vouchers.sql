begin;

create schema chick_eggs;
revoke all on schema chick_eggs from public, anon, authenticated;

-- Amounts travel as decimal strings so the balance never uses a floating-point number
-- or an application-defined maximum denomination.
create table chick_eggs.wallets (
  user_id uuid primary key,
  balance text not null check (balance ~ '^(0|[1-9][0-9]*)$')
);

create table chick_eggs.batches (
  id uuid primary key,
  issued_by uuid not null,
  quantity bigint not null check (quantity > 0),
  amount text not null check (amount ~ '^[1-9][0-9]*$'),
  issued_at timestamptz not null default clock_timestamp()
);

create index egg_batches_issuer_time
  on chick_eggs.batches (issued_by, issued_at desc);

create table chick_eggs.vouchers (
  code text primary key check (code ~ '^EGG[0-9A-F]{20}$'),
  batch_id uuid not null references chick_eggs.batches(id),
  ordinal bigint not null,
  redeemed_by uuid,
  redeemed_at timestamptz,
  unique (batch_id, ordinal),
  check ((redeemed_by is null) = (redeemed_at is null))
);

alter table chick_eggs.wallets enable row level security;
alter table chick_eggs.batches enable row level security;
alter table chick_eggs.vouchers enable row level security;
revoke all on all tables in schema chick_eggs from public, anon, authenticated;

create function chick_eggs.is_owner()
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
    from auth.identities as identity
    where identity.user_id = auth.uid()
      and identity.provider = 'github'
      and identity.provider_id = '365954364'
  );
$$;

create function chick_eggs.add_amounts(a text, b text)
returns text
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  a_end integer := length(a);
  b_end integer := length(b);
  carry integer := 0;
  chunk integer;
  result text := '';
begin
  -- Nine decimal places per chunk keep each sum within a PostgreSQL integer.
  while a_end > 0 or b_end > 0 or carry > 0 loop
    chunk := carry;
    if a_end > 0 then
      chunk := chunk + substr(a, greatest(1, a_end - 8), least(9, a_end))::integer;
      a_end := a_end - 9;
    end if;
    if b_end > 0 then
      chunk := chunk + substr(b, greatest(1, b_end - 8), least(9, b_end))::integer;
      b_end := b_end - 9;
    end if;
    carry := chunk / 1000000000;
    result := lpad((chunk % 1000000000)::text, 9, '0') || result;
  end loop;
  return coalesce(nullif(ltrim(result, '0'), ''), '0');
end;
$$;

create function public.chick_egg_wallet()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  is_owner boolean := chick_eggs.is_owner();
  latest jsonb := null;
  eggs text;
begin
  if caller is null then
    raise exception 'Sign in before using the egg wallet' using errcode = '42501';
  end if;
  select balance into eggs from chick_eggs.wallets where user_id = caller;
  if is_owner then
    select jsonb_build_object('id', id, 'quantity', quantity::text, 'amount', amount)
      into latest
      from chick_eggs.batches
      where issued_by = caller
      order by issued_at desc, id desc
      limit 1;
  end if;
  return jsonb_build_object('balance', coalesce(eggs, '0'), 'can_issue', is_owner, 'batch', latest);
end;
$$;

create function public.chick_egg_issue(p_request uuid, p_quantity bigint, p_amount text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  amount text := ltrim(p_amount, '0');
  batch chick_eggs.batches%rowtype;
begin
  if not chick_eggs.is_owner() then
    raise exception 'Only the island owner can issue vouchers' using errcode = '42501';
  end if;
  if p_request is null or p_quantity is null or p_quantity < 1
     or amount is null or amount !~ '^[1-9][0-9]*$' then
    raise exception 'Enter a positive integer for both quantity and amount' using errcode = '22023';
  end if;

  -- The client reuses p_request after a timeout, so a retry cannot issue extra vouchers.
  insert into chick_eggs.batches (id, issued_by, quantity, amount)
    values (p_request, caller, p_quantity, amount)
    on conflict (id) do nothing
    returning * into batch;

  if found then
    insert into chick_eggs.vouchers (code, batch_id, ordinal)
      select 'EGG' || upper(left(replace(gen_random_uuid()::text, '-', ''), 20)), batch.id, ordinal
      from generate_series(1::bigint, batch.quantity) as series(ordinal);
  else
    select * into batch from chick_eggs.batches where id = p_request and issued_by = caller;
    if not found or batch.quantity <> p_quantity or batch.amount <> amount then
      raise exception 'Issue request ID does not match the original batch' using errcode = '22023';
    end if;
  end if;

  return jsonb_build_object('id', batch.id, 'quantity', batch.quantity::text, 'amount', batch.amount);
end;
$$;

create function public.chick_egg_batch_page(p_batch uuid, p_offset bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  page jsonb;
begin
  if not chick_eggs.is_owner() or not exists (
    select 1 from chick_eggs.batches where id = p_batch and issued_by = caller
  ) then
    raise exception 'Only the island owner can view voucher codes' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'Invalid voucher offset' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'used', redeemed_at is not null) order by ordinal), '[]'::jsonb)
    into page
    from (
      select code, ordinal, redeemed_at
      from chick_eggs.vouchers
      where batch_id = p_batch and ordinal > p_offset
      order by ordinal
      limit 5
    ) as codes;
  return page;
end;
$$;

create function public.chick_egg_redeem(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  voucher_key text := regexp_replace(upper(coalesce(p_code, '')), '[[:space:]-]', '', 'g');
  claimed_batch uuid;
  voucher_amount text;
  new_balance text;
begin
  if caller is null then
    raise exception 'Sign in before redeeming a voucher' using errcode = '42501';
  end if;
  if voucher_key !~ '^EGG[0-9A-F]{20}$' then
    return jsonb_build_object('status', 'invalid');
  end if;

  -- The row lock and WHERE condition allow exactly one transaction to claim the code.
  update chick_eggs.vouchers
    set redeemed_by = caller, redeemed_at = clock_timestamp()
    where code = voucher_key and redeemed_at is null
    returning batch_id into claimed_batch;

  if not found then
    if exists (select 1 from chick_eggs.vouchers where code = voucher_key) then
      select balance into new_balance from chick_eggs.wallets where user_id = caller;
      return jsonb_build_object('status', 'used', 'balance', coalesce(new_balance, '0'));
    end if;
    return jsonb_build_object('status', 'invalid');
  end if;

  select amount into strict voucher_amount from chick_eggs.batches where id = claimed_batch;
  insert into chick_eggs.wallets as wallet (user_id, balance) values (caller, voucher_amount)
    on conflict (user_id) do update
    set balance = chick_eggs.add_amounts(wallet.balance, excluded.balance)
    returning balance into new_balance;
  return jsonb_build_object('status', 'ok', 'amount', voucher_amount, 'balance', new_balance);
end;
$$;

revoke execute on all functions in schema chick_eggs from public, anon, authenticated;
revoke execute on function public.chick_egg_wallet() from public, anon, authenticated;
revoke execute on function public.chick_egg_issue(uuid, bigint, text) from public, anon, authenticated;
revoke execute on function public.chick_egg_batch_page(uuid, bigint) from public, anon, authenticated;
revoke execute on function public.chick_egg_redeem(text) from public, anon, authenticated;
grant execute on function public.chick_egg_wallet() to authenticated;
grant execute on function public.chick_egg_issue(uuid, bigint, text) to authenticated;
grant execute on function public.chick_egg_batch_page(uuid, bigint) to authenticated;
grant execute on function public.chick_egg_redeem(text) to authenticated;

commit;
