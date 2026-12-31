create table public.project_gallery_images (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  image_path text not null,
  image_alt text,
  display_order integer not null default 0
    constraint project_gallery_images_display_order_nonnegative
    check (display_order >= 0),
  created_at timestamp with time zone not null default now(),
  constraint project_gallery_images_project_order_key
    unique (project_id, display_order)
    deferrable initially immediate
);

alter table public.project_gallery_images enable row level security;

revoke all privileges on table public.project_gallery_images
  from public, anon, authenticated;

grant select on table public.project_gallery_images to anon, authenticated;
grant insert, update, delete on table public.project_gallery_images
  to authenticated;

create policy "Public can view gallery images for published projects"
  on public.project_gallery_images
  for select
  to anon, authenticated
  using (
    exists (
      select 1
      from public.projects as project
      where project.id = project_gallery_images.project_id
        and project.published is true
    )
  );

create policy "Admins can view all project gallery images"
  on public.project_gallery_images
  for select
  to authenticated
  using (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  );

create policy "Admins can insert project gallery images"
  on public.project_gallery_images
  for insert
  to authenticated
  with check (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  );

create policy "Admins can update project gallery images"
  on public.project_gallery_images
  for update
  to authenticated
  using (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  )
  with check (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  );

create policy "Admins can delete project gallery images"
  on public.project_gallery_images
  for delete
  to authenticated
  using (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  );
