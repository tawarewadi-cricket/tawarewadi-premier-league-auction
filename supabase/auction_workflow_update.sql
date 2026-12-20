
-- TPL Auction workflow update
-- Safe additive migration. Does not delete genuine registrations or photos.

-- 1. Common purse configuration
create or replace function public.set_common_team_purse(
  p_admin_token text,
  p_amount bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_count integer;
begin
  if not public.is_valid_auction_admin(p_admin_token) then
    raise exception 'Unauthorized';
  end if;

  if p_amount is null or p_amount < 1000 then
    raise exception 'Common purse must be at least 1000 points';
  end if;

  select status into v_status
  from public.auction_state
  where id = 1
  for update;

  if v_status <> 'waiting' then
    raise exception 'Common purse can only be changed before auction starts';
  end if;

  select count(*) into v_count from public.teams;

  if v_count = 0 then
    raise exception 'Register all teams before setting the common purse';
  end if;

  update public.auction_settings
  set default_purse = p_amount,
      purse_locked = true,
      updated_at = now()
  where id = 1;

  update public.teams
  set initial_purse = p_amount,
      remaining_purse = p_amount;

  return jsonb_build_object(
    'success', true,
    'team_count', v_count,
    'common_purse', p_amount
  );
end;
$$;


-- 2. Team creation: all teams receive the configured common purse.
create or replace function public.create_auction_team(
  p_admin_token text,
  p_name text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_purse bigint;
  v_status text;
begin
  if not public.is_valid_auction_admin(p_admin_token) then
    raise exception 'Unauthorized';
  end if;

  if length(trim(coalesce(p_name, ''))) < 2 then
    raise exception 'Enter a valid team name';
  end if;

  select status into v_status
  from public.auction_state
  where id = 1
  for update;

  if v_status <> 'waiting' then
    raise exception 'Teams cannot be added after auction starts';
  end if;

  select default_purse into v_purse
  from public.auction_settings
  where id = 1;

  insert into public.teams(name, initial_purse, remaining_purse)
  values(trim(p_name), v_purse, v_purse)
  returning id into v_id;

  return v_id;
end;
$$;


-- 3. One-click team bidding: every click increases bid by 200.
-- First bid = base price 300 + increment 200 = 500.
create or replace function public.auction_team_bid(
  p_admin_token text,
  p_team_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_state public.auction_state%rowtype;
  v_player public.players%rowtype;
  v_team public.teams%rowtype;
  v_increment bigint;
  v_amount bigint;
begin
  if not public.is_valid_auction_admin(p_admin_token) then
    raise exception 'Unauthorized';
  end if;

  select * into v_state
  from public.auction_state
  where id = 1
  for update;

  if v_state.status <> 'live' then
    raise exception 'Auction must be live to place bids';
  end if;

  if v_state.current_player_id is null then
    raise exception 'No current player';
  end if;

  select * into v_player
  from public.players
  where id = v_state.current_player_id
  for update;

  if not found or v_player.status <> 'current' then
    raise exception 'Selected player is unavailable';
  end if;

  select * into v_team
  from public.teams
  where id = p_team_id
  for update;

  if not found then
    raise exception 'Team not found';
  end if;

  select bid_increment into v_increment
  from public.auction_settings
  where id = 1;

  v_amount := case
    when coalesce(v_state.current_bid, 0) = 0
      then v_player.base_price + v_increment
    else v_state.current_bid + v_increment
  end;

  if v_amount > v_team.remaining_purse then
    raise exception 'Team does not have enough remaining purse';
  end if;

  insert into public.bids(player_id, team_id, amount)
  values(v_player.id, v_team.id, v_amount);

  update public.auction_state
  set current_bid = v_amount,
      highest_bid_team_id = v_team.id,
      updated_at = now()
  where id = 1;

  insert into public.auction_events(
    action, player_id, team_id, amount, details
  )
  values(
    'BID', v_player.id, v_team.id, v_amount,
    jsonb_build_object('source', 'team_button')
  );

  return jsonb_build_object(
    'success', true,
    'amount', v_amount,
    'team_id', v_team.id
  );
end;
$$;


-- 4. Safer auction start and player selection.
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
declare
  v_state public.auction_state%rowtype;
  v_count integer;
  v_purse bigint;
  v_player public.players%rowtype;
begin
  if not public.is_valid_auction_admin(p_admin_token) then
    raise exception 'Unauthorized';
  end if;

  select * into v_state
  from public.auction_state
  where id = 1
  for update;

  if p_action = 'start' then

    select count(*) into v_count from public.teams;

    select default_purse into v_purse
    from public.auction_settings
    where id = 1;

    if v_count = 0 then
      raise exception 'Register teams before starting auction';
    end if;

    if v_purse < 1000 then
      raise exception 'Set common purse of at least 1000 points before starting';
    end if;

    if not exists (
      select 1 from public.auction_settings
      where id = 1 and purse_locked = true
    ) then
      raise exception 'Set and save common team purse before starting';
    end if;

    if exists (
      select 1 from public.teams
      where initial_purse <> v_purse
         or remaining_purse <> initial_purse
    ) then
      raise exception 'Team purses are inconsistent. Set common purse again';
    end if;

    update public.auction_state
    set status = 'live', updated_at = now()
    where id = 1;

  elsif p_action = 'pause' then

    if v_state.status <> 'live' then
      raise exception 'Auction is not live';
    end if;

    update public.auction_state
    set status = 'paused', updated_at = now()
    where id = 1;

  elsif p_action = 'resume' then

    if v_state.status <> 'paused' then
      raise exception 'Auction is not paused';
    end if;

    update public.auction_state
    set status = 'live', updated_at = now()
    where id = 1;

  elsif p_action = 'select_player' then

    if v_state.status not in ('live', 'paused') then
      raise exception 'Start auction before selecting a player';
    end if;

    if p_player_id is null then
      raise exception 'Select a player';
    end if;

    if v_state.current_player_id is not null then
      select count(*) into v_count
      from public.bids
      where player_id = v_state.current_player_id;

      if v_count > 0 then
        raise exception 'Sell or mark current player unsold before moving on';
      end if;

      update public.players
      set status = 'registered'
      where id = v_state.current_player_id
        and status = 'current';
    end if;

    select * into v_player
    from public.players
    where id = p_player_id
    for update;

    if not found or v_player.status not in ('registered', 'unsold') then
      raise exception 'Player is not available';
    end if;

    update public.players
    set status = 'current',
        sold_price = null,
        sold_to_team_id = null
    where id = p_player_id;

    update public.auction_state
    set current_player_id = p_player_id,
        current_bid = 0,
        highest_bid_team_id = null,
        updated_at = now()
    where id = 1;

  elsif p_action = 'mark_unsold' then

    if v_state.current_player_id is null then
      raise exception 'No current player';
    end if;

    select count(*) into v_count
    from public.bids
    where player_id = v_state.current_player_id;

    if v_count > 0 then
      raise exception 'Player has bids and cannot be marked unsold';
    end if;

    update public.players
    set status = 'unsold',
        sold_price = null,
        sold_to_team_id = null
    where id = v_state.current_player_id;

    insert into public.auction_events(action, player_id)
    values('UNSOLD', v_state.current_player_id);

    update public.auction_state
    set current_player_id = null,
        current_bid = 0,
        highest_bid_team_id = null,
        updated_at = now()
    where id = 1;

  elsif p_action = 'next' then

    if v_state.current_player_id is not null then
      select count(*) into v_count
      from public.bids
      where player_id = v_state.current_player_id;

      if v_count > 0 then
        raise exception 'Sell or mark current player unsold first';
      end if;

      update public.players
      set status = 'registered'
      where id = v_state.current_player_id
        and status = 'current';
    end if;

    update public.auction_state
    set current_player_id = null,
        current_bid = 0,
        highest_bid_team_id = null,
        updated_at = now()
    where id = 1;

  else
    raise exception 'Unknown auction action';
  end if;

  insert into public.auction_events(action, player_id)
  values(upper(p_action), p_player_id);

  return true;
end;
$$;


-- 5. Keep restart safe: genuine registrations and photos remain untouched.
-- Restore all team purses to the configured common starting purse.
create or replace function public.restart_auction(p_admin_token text)
returns boolean
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  v_purse bigint;
begin
  if not public.is_valid_auction_admin(p_admin_token) then
    raise exception 'Unauthorized';
  end if;

  perform 1
  from public.auction_state
  where id = 1
  for update;

  delete from storage.objects so
  using public.players p
  where p.is_test = true
    and p.photo_path is not null
    and so.bucket_id = 'player-photos'
    and so.name = p.photo_path;

  delete from public.players where is_test = true;

  delete from public.bids;
  delete from public.auction_events;

  update public.players
  set status = 'registered',
      sold_price = null,
      sold_to_team_id = null
  where is_test = false;

  select default_purse into v_purse
  from public.auction_settings
  where id = 1;

  update public.teams
  set initial_purse = v_purse,
      remaining_purse = v_purse;

  update public.auction_state
  set status = 'waiting',
      current_player_id = null,
      current_bid = 0,
      highest_bid_team_id = null,
      updated_at = now()
  where id = 1;

  return true;
end;
$$;


-- 6. Permissions
revoke all on function public.set_common_team_purse(text,bigint) from public;
revoke all on function public.auction_team_bid(text,uuid) from public;

revoke all on function public.create_auction_team(text,text) from public;
revoke all on function public.auction_admin_action(text,text,uuid) from public;
revoke all on function public.restart_auction(text) from public;

grant execute on function public.set_common_team_purse(text,bigint) to anon, authenticated;
grant execute on function public.auction_team_bid(text,uuid) to anon, authenticated;

grant execute on function public.create_auction_team(text,text) to anon, authenticated;
grant execute on function public.auction_admin_action(text,text,uuid) to anon, authenticated;
grant execute on function public.restart_auction(text) to anon, authenticated;

-- Verification only. No data is modified by these SELECT statements.
select
  (select count(*) from public.teams) as teams,
  (select count(*) from public.players where is_test = false) as genuine_players,
  (select default_purse from public.auction_settings where id = 1) as configured_common_purse,
  (select status from public.auction_state where id = 1) as auction_status;
