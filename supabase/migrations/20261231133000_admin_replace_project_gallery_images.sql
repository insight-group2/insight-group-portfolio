create or replace function public.admin_replace_project_gallery_images(
  p_project_id uuid,
  p_images jsonb
)
returns integer
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_image_count integer;
begin
  if auth.uid() is null
     or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise exception 'Administrator access required';
  end if;

  if p_project_id is null then
    raise exception 'Project ID is required';
  end if;

  if p_images is null or jsonb_typeof(p_images) <> 'array' then
    raise exception 'Project gallery images must be a JSON array';
  end if;

  if jsonb_array_length(p_images) > 20 then
    raise exception 'A project gallery cannot contain more than 20 images';
  end if;

  perform pg_advisory_xact_lock(739842147);

  perform 1
  from public.projects
  where id = p_project_id
  for update;

  if not found then
    raise exception 'Project not found';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_images) as image(value)
    where jsonb_typeof(value) <> 'object'
       or jsonb_typeof(value -> 'image_path') is distinct from 'string'
       or nullif(btrim(value ->> 'image_path'), '') is null
       or (
         value ? 'image_alt'
         and value -> 'image_alt' <> 'null'::jsonb
         and jsonb_typeof(value -> 'image_alt') is distinct from 'string'
       )
  ) then
    raise exception 'Each gallery image must have a non-empty image_path and optional text image_alt';
  end if;

  delete from public.project_gallery_images
  where project_id = p_project_id;

  insert into public.project_gallery_images (
    project_id,
    image_path,
    image_alt,
    display_order
  )
  select
    p_project_id,
    btrim(image.value ->> 'image_path'),
    nullif(image.value ->> 'image_alt', ''),
    (image.ordinality - 1)::integer
  from jsonb_array_elements(p_images) with ordinality as image(value, ordinality)
  order by image.ordinality;

  get diagnostics v_image_count = row_count;
  return v_image_count;
end;
$$;

revoke all on function public.admin_replace_project_gallery_images(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.admin_replace_project_gallery_images(uuid, jsonb)
  to authenticated;
