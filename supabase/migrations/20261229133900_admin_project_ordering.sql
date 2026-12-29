create or replace function public.admin_create_project(
  p_title text,
  p_category text,
  p_description text,
  p_image_path text default null,
  p_image_alt text default null,
  p_project_url text default null,
  p_role text default null,
  p_creator_name text default null,
  p_size text default null,
  p_display_order integer default null,
  p_published boolean default false
)
returns setof public.projects
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_count integer;
  v_position integer;
begin
  if auth.uid() is null
     or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise exception 'Administrator access required';
  end if;

  perform pg_advisory_xact_lock(739842147);

  with ranked as (
    select id, row_number() over (
      order by display_order asc nulls last, created_at asc, id asc
    ) as position
    from public.projects
  )
  update public.projects as project
  set display_order = ranked.position
  from ranked
  where project.id = ranked.id
    and project.display_order is distinct from ranked.position;

  select count(*) into v_count
  from public.projects;

  v_position := case
    when p_display_order is null then v_count + 1
    else least(greatest(p_display_order, 1), v_count + 1)
  end;

  update public.projects
  set display_order = display_order + 1
  where display_order >= v_position;

  insert into public.projects (
    title,
    category,
    description,
    image_path,
    image_alt,
    project_url,
    role,
    creator_name,
    size,
    display_order,
    published
  )
  values (
    p_title,
    p_category,
    p_description,
    p_image_path,
    p_image_alt,
    p_project_url,
    p_role,
    p_creator_name,
    p_size,
    v_position,
    p_published
  )
  returning id into v_id;

  return query
  select *
  from public.projects
  where id = v_id;
end;
$$;

create or replace function public.admin_update_project(
  p_id uuid,
  p_title text,
  p_category text,
  p_description text,
  p_image_path text default null,
  p_image_alt text default null,
  p_project_url text default null,
  p_role text default null,
  p_creator_name text default null,
  p_size text default null,
  p_display_order integer default null,
  p_published boolean default false
)
returns setof public.projects
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
  v_old_position integer;
  v_position integer;
begin
  if auth.uid() is null
     or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise exception 'Administrator access required';
  end if;

  perform pg_advisory_xact_lock(739842147);

  with ranked as (
    select id, row_number() over (
      order by display_order asc nulls last, created_at asc, id asc
    ) as position
    from public.projects
  )
  update public.projects as project
  set display_order = ranked.position
  from ranked
  where project.id = ranked.id
    and project.display_order is distinct from ranked.position;

  select count(*) into v_count
  from public.projects;

  select display_order into v_old_position
  from public.projects
  where id = p_id;

  if v_old_position is null then
    raise exception 'Project not found';
  end if;

  v_position := case
    when p_display_order is null then v_old_position
    else least(greatest(p_display_order, 1), v_count)
  end;

  if v_position > v_old_position then
    update public.projects
    set display_order = display_order - 1
    where display_order > v_old_position
      and display_order <= v_position;
  elsif v_position < v_old_position then
    update public.projects
    set display_order = display_order + 1
    where display_order >= v_position
      and display_order < v_old_position;
  end if;

  update public.projects
  set
    title = p_title,
    category = p_category,
    description = p_description,
    image_path = p_image_path,
    image_alt = p_image_alt,
    project_url = p_project_url,
    role = p_role,
    creator_name = p_creator_name,
    size = p_size,
    display_order = v_position,
    published = p_published,
    updated_at = now()
  where id = p_id;

  return query
  select *
  from public.projects
  where id = p_id;
end;
$$;

create or replace function public.admin_delete_project(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted_count integer;
begin
  if auth.uid() is null
     or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise exception 'Administrator access required';
  end if;

  perform pg_advisory_xact_lock(739842147);

  delete from public.projects
  where id = p_id;

  get diagnostics v_deleted_count = row_count;

  if v_deleted_count > 0 then
    with ranked as (
      select id, row_number() over (
        order by display_order asc nulls last, created_at asc, id asc
      ) as position
      from public.projects
    )
    update public.projects as project
    set display_order = ranked.position
    from ranked
    where project.id = ranked.id
      and project.display_order is distinct from ranked.position;
  end if;

  return v_deleted_count > 0;
end;
$$;

revoke all on function public.admin_create_project(
  text, text, text, text, text, text, text, text, text, integer, boolean
) from public;
revoke all on function public.admin_update_project(
  uuid, text, text, text, text, text, text, text, text, text, integer, boolean
) from public;
revoke all on function public.admin_delete_project(uuid) from public;

grant execute on function public.admin_create_project(
  text, text, text, text, text, text, text, text, text, integer, boolean
) to authenticated;
grant execute on function public.admin_update_project(
  uuid, text, text, text, text, text, text, text, text, text, integer, boolean
) to authenticated;
grant execute on function public.admin_delete_project(uuid) to authenticated;
