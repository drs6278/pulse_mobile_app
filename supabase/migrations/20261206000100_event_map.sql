begin;

alter table public.events add column pulse_place jsonb;
alter table public.events add constraint pulse_place_valid check (
  pulse_place is null or (
    jsonb_typeof(pulse_place) = 'object' and (
      (pulse_place->>'kind' = 'online' and not (pulse_place ?| array['latitude','longitude','venueId'])
        and (not (pulse_place ? 'url') or coalesce(pulse_place->>'url' ~* '^https://[^[:space:]/?#]+', false)))
      or (pulse_place->>'kind' = 'physical' and not (pulse_place ? 'url')
        and jsonb_typeof(pulse_place->'latitude') = 'number' and jsonb_typeof(pulse_place->'longitude') = 'number'
        and (pulse_place->>'latitude')::numeric between -90 and 90
        and (pulse_place->>'longitude')::numeric between -180 and 180
        and (not (pulse_place ? 'venueId') or pulse_place->>'venueId' in
          ('junker','erie-hall','reed','lilley','kochel','burke','smith')))
    ) is true
  )
);
grant insert(pulse_place) on public.events to authenticated;

-- Keep the established authorization, lock order, revision and notification logic.
do $migration$
declare definition text;
begin
  definition := pg_get_functiondef('public.edit_pulse_event_before_visibility(text,integer,jsonb)'::regprocedure);
  if position('for field in select jsonb_object_keys(after_values)' in definition) = 0 then
    raise exception 'Unexpected event editor definition.';
  end if;
  definition := replace(definition, 'for field in select jsonb_object_keys(after_values)', $patch$
  before_values := before_values || jsonb_build_object('pulse_place', previous.pulse_place);
  after_values := after_values || jsonb_build_object('pulse_place', case
    when p_draft ? 'pulse_place' then nullif(p_draft->'pulse_place','null'::jsonb)
    when previous.location is distinct from btrim(p_draft->>'location') then null
    else previous.pulse_place end);
  for field in select jsonb_object_keys(after_values)$patch$);
  definition := replace(definition, 'pulse_revision=previous.pulse_revision+1', $patch$
    pulse_place=nullif(after_values->'pulse_place','null'::jsonb),
    pulse_revision=previous.pulse_revision+1$patch$);
  -- Keep exact coordinates and join links out of stored notification payloads.
  definition := replace(definition, 'if changes=''{}''::jsonb then return; end if;', $patch$
  if changes='{}'::jsonb then return; end if;
  if changes ? 'pulse_place' then
    changes := changes - 'pulse_place' || jsonb_build_object('location',jsonb_build_object(
      'before',previous.location,'after',btrim(p_draft->>'location')));
  end if;$patch$);
  execute definition;
end $migration$;

create function public.list_pulse_map_events(
  p_start timestamptz, p_end timestamptz, p_date_start date, p_date_end date, p_categories text[], p_title text
) returns table(
  id text, title text, event_date date, location text, category text,
  pulse_starts_at timestamptz, pulse_ends_at timestamptz, pulse_timezone text,
  pulse_all_day_start date, pulse_all_day_end date, pulse_place jsonb, map_sort timestamptz
)
language sql stable security invoker set search_path='' as $$
  select e.id::text,e.title::text,e.event_date,e.location::text,e.category::text,
    e.pulse_starts_at,e.pulse_ends_at,e.pulse_timezone,e.pulse_all_day_start,e.pulse_all_day_end,e.pulse_place,
    coalesce(bounds.starts, (e.event_date + time '23:59:59.999999') at time zone 'America/New_York')
  from public.events e
  cross join lateral (
    select case when e.pulse_all_day_start is not null and e.pulse_all_day_end is not null
        then e.pulse_all_day_start::timestamp at time zone coalesce(e.pulse_timezone,'UTC')
        else e.pulse_starts_at end as starts,
      case when e.pulse_all_day_start is not null and e.pulse_all_day_end is not null
        then e.pulse_all_day_end::timestamp at time zone coalesce(e.pulse_timezone,'UTC')
        else e.pulse_ends_at end as ends
  ) bounds
  where not e.pulse_cancelled and p_end > p_start
    and (coalesce(cardinality(p_categories),0)=0 or e.category = any(p_categories))
    and (coalesce(p_title,'') = '' or strpos(lower(e.title), lower(p_title)) > 0)
    and ((bounds.starts < p_end and bounds.ends > p_start and bounds.ends > bounds.starts)
      or (bounds.starts is null and bounds.ends is null and e.event_date >= p_date_start and e.event_date < p_date_end))
$$;
revoke all on function public.list_pulse_map_events(timestamptz,timestamptz,date,date,text[],text) from public,anon;
grant execute on function public.list_pulse_map_events(timestamptz,timestamptz,date,date,text[],text) to authenticated;
commit;
