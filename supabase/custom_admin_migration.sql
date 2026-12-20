create extension if not exists pgcrypto with schema extensions;

create table if not exists public.auction_admin_credentials (
  id integer primary key default 1 check (id = 1),
  admin_name text not null,
  secret_code text not null,
  password_hash text not null,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.auction_admin_sessions (
  token_hash text primary key,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.auction_admin_credentials enable row level security;
alter table public.auction_admin_sessions enable row level security;

revoke all on public.auction_admin_credentials from public, anon, authenticated;
revoke all on public.auction_admin_sessions from public, anon, authenticated;

insert into public.auction_admin_credentials
(id, admin_name, secret_code, password_hash)
values
(1, 'TPL_Auction', '8956', extensions.crypt('TPLAcution@784512', extensions.gen_salt('bf')))
on conflict (id) do nothing;

create or replace function public.is_valid_auction_admin(p_admin_token text)
returns boolean
language sql
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1
    from public.auction_admin_sessions
    where token_hash = encode(extensions.digest(coalesce(p_admin_token,''), 'sha256'), 'hex')
      and expires_at > now()
  );
$$;

revoke all on function public.is_valid_auction_admin(text) from public, anon, authenticated;

create or replace function public.admin_login(
  p_admin_name text,
  p_secret_code text,
  p_password text
)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  c public.auction_admin_credentials%rowtype;
  v_token text;
begin
  select * into c
  from public.auction_admin_credentials
  where id = 1
  for update;

  if c.locked_until is not null and c.locked_until > now() then
    return json_build_object('ok', false, 'message', 'Too many attempts. Try again after 15 seconds.');
  end if;

  if c.admin_name <> coalesce(p_admin_name,'')
     or c.secret_code <> coalesce(p_secret_code,'')
     or extensions.crypt(coalesce(p_password,''), c.password_hash) <> c.password_hash then

    update public.auction_admin_credentials
    set failed_attempts = case when failed_attempts >= 4 then 0 else failed_attempts + 1 end,
        locked_until = case when failed_attempts >= 4 then now() + interval '15 seconds' else null end,
        updated_at = now()
    where id = 1;

    return json_build_object('ok', false, 'message', 'Invalid admin credentials.');
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');

  insert into public.auction_admin_sessions(token_hash, expires_at)
  values (
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    now() + interval '12 hours'
  );

  update public.auction_admin_credentials
  set failed_attempts = 0, locked_until = null, updated_at = now()
  where id = 1;

  return json_build_object(
    'ok', true,
    'token', v_token,
    'expires_at', now() + interval '12 hours'
  );
end;
$$;

create or replace function public.admin_logout(p_admin_token text)
returns boolean
language sql
security definer
set search_path = public, extensions
as $$
  delete from public.auction_admin_sessions
  where token_hash = encode(extensions.digest(coalesce(p_admin_token,''), 'sha256'), 'hex');
  select true;
$$;

create or replace function public.admin_get_dashboard(p_admin_token text)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_valid_auction_admin(p_admin_token) then
    raise exception 'Admin session expired. Please login again.';
  end if;

  return json_build_object(
    'players', coalesce((select json_agg(p order by p.registration_no nulls last) from public.players p), '[]'::json),
    'teams', coalesce((select json_agg(t order by t.created_at) from public.teams t), '[]'::json),
    'settings', (select row_to_json(s) from public.auction_settings s where id=1),
    'state', (select row_to_json(a) from public.auction_state a where id=1)
  );
end;
$$;

create or replace function public.update_auction_settings(
  p_admin_token text,
  p_registration_open boolean,
  p_default_purse bigint
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_valid_auction_admin(p_admin_token) then raise exception 'Unauthorized'; end if;
  if p_default_purse < 1 then raise exception 'Purse must be greater than zero'; end if;

  update public.auction_settings
  set registration_open = p_registration_open,
      default_purse = p_default_purse
  where id = 1;

  return true;
end;
$$;

create or replace function public.create_auction_team(p_admin_token text, p_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_purse bigint;
begin
  if not public.is_valid_auction_admin(p_admin_token) then raise exception 'Unauthorized'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'Enter a valid team name'; end if;

  select default_purse into v_purse from public.auction_settings where id=1;
  insert into public.teams(name, initial_purse, remaining_purse)
  values(trim(p_name), v_purse, v_purse)
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.add_test_player(
  p_admin_token text,
  p_name text,
  p_role text,
  p_age integer
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := gen_random_uuid();
begin
  if not public.is_valid_auction_admin(p_admin_token) then raise exception 'Unauthorized'; end if;
  if p_role not in ('Batter','Bowler','All-rounder','Wicketkeeper') then raise exception 'Invalid role'; end if;
  if p_age < 10 or p_age > 100 then raise exception 'Invalid age'; end if;

  insert into public.players(
    id, registration_no, name, age, role, is_test, status, base_price
  )
  values(v_id, null, trim(p_name), p_age, p_role, true, 'registered', 300);

  return v_id;
end;
$$;

create or replace function public.auction_admin_action(
  p_admin_token text,
  p_action text,
  p_player_id uuid default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_valid_auction_admin(p_admin_token) then raise exception 'Unauthorized'; end if;

  if p_action = 'start' then
    update public.auction_state set status='live' where id=1;
  elsif p_action = 'pause' then
    update public.auction_state set status='paused' where id=1;
  elsif p_action = 'resume' then
    update public.auction_state set status='live' where id=1;
  elsif p_action = 'select_player' then
    if p_player_id is null then raise exception 'Select a player'; end if;
    if not exists(select 1 from public.players where id=p_player_id and status in ('registered','unsold')) then
      raise exception 'Player is not available';
    end if;
    update public.auction_state
    set current_player_id=p_player_id, current_bid=0, highest_bid_team_id=null, status='live'
    where id=1;
    update public.players set status='current' where id=p_player_id;
  elsif p_action = 'mark_unsold' then
    update public.players set status='unsold'
    where id=(select current_player_id from public.auction_state where id=1);
    update public.auction_state set current_player_id=null,current_bid=0,highest_bid_team_id=null where id=1;
  elsif p_action = 'next' then
    update public.auction_state set current_player_id=null,current_bid=0,highest_bid_team_id=null where id=1;
  else
    raise exception 'Unknown auction action';
  end if;

  insert into public.auction_events(action, player_id, details)
  values(p_action, p_player_id, 'Admin action');

  return true;
end;
$$;

create or replace function public.place_auction_bid(
  p_admin_token text,
  p_team_id uuid,
  p_amount bigint
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.auction_state%rowtype;
  p public.players%rowtype;
  t public.teams%rowtype;
  v_min bigint;
begin
  if not public.is_valid_auction_admin(p_admin_token) then raise exception 'Unauthorized'; end if;

  select * into a from public.auction_state where id=1 for update;
  if a.current_player_id is null then raise exception 'No current player'; end if;
  if a.status <> 'live' then raise exception 'Auction is not live'; end if;

  select * into p from public.players where id=a.current_player_id for update;
  select * into t from public.teams where id=p_team_id for update;
  if t.id is null then raise exception 'Invalid team'; end if;

  v_min := case when coalesce(a.current_bid,0)=0
    then coalesce(p.base_price,300) + (select bid_increment from public.auction_settings where id=1)
    else a.current_bid + (select bid_increment from public.auction_settings where id=1)
  end;

  if p_amount < v_min then raise exception 'Minimum next bid is %', v_min; end if;
  if p_amount > t.remaining_purse then raise exception 'Team does not have enough purse'; end if;

  insert into public.bids(player_id, team_id, amount)
  values(p.id, t.id, p_amount);

  update public.auction_state
  set current_bid=p_amount, highest_bid_team_id=t.id
  where id=1;

  insert into public.auction_events(action,player_id,team_id,amount,details)
  values('bid',p.id,t.id,p_amount,'Bid recorded');

  return true;
end;
$$;

create or replace function public.sell_current_player(p_admin_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.auction_state%rowtype;
  p public.players%rowtype;
  t public.teams%rowtype;
begin
  if not public.is_valid_auction_admin(p_admin_token) then raise exception 'Unauthorized'; end if;

  select * into a from public.auction_state where id=1 for update;
  if a.current_player_id is null or a.highest_bid_team_id is null then raise exception 'No valid bid to sell'; end if;

  select * into p from public.players where id=a.current_player_id for update;
  select * into t from public.teams where id=a.highest_bid_team_id for update;

  if a.current_bid > t.remaining_purse then raise exception 'Insufficient purse'; end if;

  update public.players
  set status='sold', sold_price=a.current_bid, sold_to_team_id=t.id
  where id=p.id;

  update public.teams
  set remaining_purse=remaining_purse-a.current_bid
  where id=t.id;

  insert into public.auction_events(action,player_id,team_id,amount,details)
  values('sold',p.id,t.id,a.current_bid,'Player sold');

  update public.auction_state
  set current_player_id=null,current_bid=0,highest_bid_team_id=null
  where id=1;

  return true;
end;
$$;

create or replace function public.restart_auction(p_admin_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_valid_auction_admin(p_admin_token) then raise exception 'Unauthorized'; end if;

  delete from public.bids;
  delete from public.auction_events;

  delete from storage.objects
  where bucket_id='player-photos'
    and name in (select photo_path from public.players where is_test=true and photo_path is not null);

  delete from public.players where is_test=true;

  update public.players
  set status='registered', sold_price=null, sold_to_team_id=null
  where coalesce(is_test,false)=false;

  update public.teams
  set remaining_purse=initial_purse;

  update public.auction_state
  set status='waiting', current_player_id=null, current_bid=0, highest_bid_team_id=null
  where id=1;

  return true;
end;
$$;

revoke all on function public.admin_login(text,text,text) from public;
revoke all on function public.admin_logout(text) from public;
revoke all on function public.admin_get_dashboard(text) from public;
revoke all on function public.update_auction_settings(text,boolean,bigint) from public;
revoke all on function public.create_auction_team(text,text) from public;
revoke all on function public.add_test_player(text,text,text,integer) from public;
revoke all on function public.auction_admin_action(text,text,uuid) from public;
revoke all on function public.place_auction_bid(text,uuid,bigint) from public;
revoke all on function public.sell_current_player(text) from public;
revoke all on function public.restart_auction(text) from public;

grant execute on function public.admin_login(text,text,text) to anon, authenticated;
grant execute on function public.admin_logout(text) to anon, authenticated;
grant execute on function public.admin_get_dashboard(text) to anon, authenticated;
grant execute on function public.update_auction_settings(text,boolean,bigint) to anon, authenticated;
grant execute on function public.create_auction_team(text,text) to anon, authenticated;
grant execute on function public.add_test_player(text,text,text,integer) to anon, authenticated;
grant execute on function public.auction_admin_action(text,text,uuid) to anon, authenticated;
grant execute on function public.place_auction_bid(text,uuid,bigint) to anon, authenticated;
grant execute on function public.sell_current_player(text) to anon, authenticated;
grant execute on function public.restart_auction(text) to anon, authenticated;

-- Remove old Auth-only RPC signatures so they cannot be called without the custom token.
revoke all on function public.create_auction_team(text) from public, anon, authenticated;
revoke all on function public.add_test_player(text,text,integer) from public, anon, authenticated;
revoke all on function public.auction_admin_action(text,uuid) from public, anon, authenticated;
revoke all on function public.place_auction_bid(uuid,bigint) from public, anon, authenticated;
revoke all on function public.sell_current_player() from public, anon, authenticated;
revoke all on function public.restart_auction() from public, anon, authenticated;