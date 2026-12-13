begin;

create table chick_eggs.kitty_purchases (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table chick_eggs.kitty_purchases enable row level security;
revoke all on table chick_eggs.kitty_purchases from public, anon, authenticated;

create function chick_eggs.kitty(p_buy boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  eggs text;
  owned boolean;
  ones integer;
  prefix text;
  significant_prefix text;
begin
  if caller is null then
    raise exception 'Sign in before using the shape shop' using errcode = '42501';
  end if;

  if p_buy is not true then
    select coalesce((select balance from chick_eggs.wallets where user_id = caller), '0'),
           exists(select 1 from chick_eggs.kitty_purchases where user_id = caller)
      into eggs, owned;
    return jsonb_build_object('status', 'ok', 'owned', owned, 'balance', eggs);
  end if;

  -- Redemption uses the same wallet row. Taking its lock first also makes retries idempotent.
  select balance into eggs from chick_eggs.wallets where user_id = caller for update;
  if exists(select 1 from chick_eggs.kitty_purchases where user_id = caller) then
    return jsonb_build_object('status', 'ok', 'owned', true, 'balance', coalesce(eggs, '0'));
  end if;
  if eggs is null or eggs in ('0', '1', '2', '3', '4') then
    return jsonb_build_object('status', 'insufficient', 'owned', false, 'balance', coalesce(eggs, '0'));
  end if;

  -- Subtract five in decimal text to retain the wallet's exact precision for every balance.
  ones := right(eggs, 1)::integer;
  prefix := left(eggs, -1);
  if ones >= 5 then
    eggs := prefix || (ones - 5)::text;
  else
    significant_prefix := rtrim(prefix, '0');
    eggs := left(significant_prefix, -1) || (right(significant_prefix, 1)::integer - 1)::text
      || repeat('9', length(prefix) - length(significant_prefix)) || (ones + 5)::text;
  end if;
  eggs := coalesce(nullif(ltrim(eggs, '0'), ''), '0');

  insert into chick_eggs.kitty_purchases(user_id) values (caller);
  update chick_eggs.wallets set balance = eggs where user_id = caller;
  return jsonb_build_object('status', 'ok', 'owned', true, 'balance', eggs);
end;
$$;

create function public.chick_egg_kitty(p_buy boolean default false)
returns jsonb
language sql
security invoker
set search_path = ''
as $$ select chick_eggs.kitty(p_buy) $$;

revoke all on function chick_eggs.kitty(boolean) from public, anon, authenticated;
revoke all on function public.chick_egg_kitty(boolean) from public, anon, authenticated;
grant usage on schema chick_eggs to authenticated;
grant execute on function chick_eggs.kitty(boolean) to authenticated;
grant execute on function public.chick_egg_kitty(boolean) to authenticated;

commit;
