-- PROPOSED, NOT APPROVED. Corrections from the independent mentor testing. It only adds: no existing function changes what it takes or returns,
-- so the release before this one keeps working with it, and it doesn't need 20261224080000. Apply it before the new app.
begin;
set local lock_timeout = '5s';

-- 1. Dismissed suggestions ----------------------------------------------------------------------
-- "Not mine" belongs to one report and one item. A search gives candidates new ids, so the item is what is remembered. The item stays in
-- the inventory, other students still find it, and the same student finds it again from a new report. The student can undo it.
create table cf_recovery.dismissed_matches(
  report_id uuid not null,
  found_item_id uuid not null,
  institution_id uuid not null references public.institutions(id) on delete cascade,
  dismissed_at timestamptz not null default clock_timestamp(),
  primary key (report_id, found_item_id),
  foreign key (institution_id, report_id) references public.lost_reports(institution_id, id) on delete cascade,
  foreign key (institution_id, found_item_id) references public.found_items(institution_id, id) on delete cascade
);
create index dismissed_matches_item on cf_recovery.dismissed_matches(institution_id, found_item_id);
create index dismissed_matches_report on cf_recovery.dismissed_matches(institution_id, report_id);
alter table cf_recovery.dismissed_matches enable row level security;
revoke all on cf_recovery.dismissed_matches from public, anon, authenticated, service_role;

create function cf_recovery.dismissed(report uuid, item uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select from cf_recovery.dismissed_matches d where d.report_id = report and d.found_item_id = item)
$$;

-- The row lock keeps a dismissal and a search of the same report from passing each other.
create function cf_recovery.own_open_report(institution uuid, report uuid) returns void
language plpgsql set search_path = '' as $$
declare
  actor_id uuid := cf_recovery.actor(institution, array['student']::public.cf_role[]);
  state public.cf_report_status;
begin
  select l.status into state from public.lost_reports l
    where l.institution_id = institution and l.id = report and l.owner_id = actor_id for update;
  if not found then raise exception 'Report unavailable' using errcode = '42501'; end if;
  if state <> 'open' then raise exception 'Report is not open' using errcode = 'CF409'; end if;
end $$;

create function public.cf_dismiss_matches(p_institution_id uuid, p_report_id uuid, p_candidate_ids uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare known integer;
begin
  perform cf_recovery.own_open_report(p_institution_id, p_report_id);
  if p_candidate_ids is null or cardinality(p_candidate_ids) not between 1 and 3 or array_position(p_candidate_ids, null) is not null then
    raise exception 'Choose one to three suggestions' using errcode = '22023';
  end if;
  select count(*) into known from public.match_candidates m
    where m.institution_id = p_institution_id and m.report_id = p_report_id and m.id = any (p_candidate_ids);
  -- A newer search replaced what was on screen. Nothing is dismissed that the student isn't looking at.
  if known <> (select count(distinct c) from unnest(p_candidate_ids) c) then
    raise exception 'These suggestions were replaced' using errcode = 'CF409';
  end if;
  insert into cf_recovery.dismissed_matches(institution_id, report_id, found_item_id)
    select m.institution_id, m.report_id, m.found_item_id from public.match_candidates m
    where m.institution_id = p_institution_id and m.report_id = p_report_id and m.id = any (p_candidate_ids)
    on conflict do nothing;
  return (select count(*) from cf_recovery.dismissed_matches where report_id = p_report_id);
end $$;

-- Undoes every dismissal of a report. The next search looks at those items again.
create function public.cf_restore_matches(p_institution_id uuid, p_report_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare restored integer;
begin
  perform cf_recovery.own_open_report(p_institution_id, p_report_id);
  delete from cf_recovery.dismissed_matches where report_id = p_report_id;
  get diagnostics restored = row_count;
  return restored;
end $$;

-- Why a report shows fewer suggestions than were found, for its owner only. It names the student's own earlier claims and nothing else.
create function public.cf_match_notes(p_institution_id uuid, p_report_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor_id uuid := cf_recovery.actor(p_institution_id, array['student']::public.cf_role[]);
begin
  if not exists (select from public.lost_reports l where l.institution_id = p_institution_id and l.id = p_report_id and l.owner_id = actor_id) then
    raise exception 'Report unavailable' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'dismissed', (select count(*) from cf_recovery.dismissed_matches d join public.found_items f on f.id = d.found_item_id
      where d.report_id = p_report_id and f.status = 'available'),
    'claimed', (select coalesce(jsonb_agg(jsonb_build_object('reportId', x.report_id, 'status', x.status) order by x.created_at desc), '[]'::jsonb) from (
      select distinct on (c.found_item_id) c.report_id, c.status, c.created_at from public.match_candidates m
      join public.found_items f on f.id = m.found_item_id and f.status = 'available'
      join public.claims c on c.institution_id = p_institution_id and c.found_item_id = f.id and c.claimant_id = actor_id
      where m.institution_id = p_institution_id and m.report_id = p_report_id and not cf_recovery.dismissed(p_report_id, f.id)
        and not cf_recovery.may_claim_again(c)
      order by c.found_item_id, c.created_at desc) x));
end $$;

-- 2. Contradicting makers and colors --------------------------------------------------------------
-- The same lists as src/features/matching/attributes.ts, where the choices are explained. tests/attributes.test.ts compares the two.
create function cf_recovery.brands(p_text text, p_category public.cf_category) returns text[]
language sql immutable set search_path = '' as $$
  with said as (
    select ' ' || btrim(regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9]+', ' ', 'g')) || ' ' as everything
  ), makers as (
    select 'wear' as kind, unnest(string_to_array('nike,adidas,puma,reebok,under armour,new balance,asics,converse,vans,skechers,north face,patagonia,carhartt,lululemon,uniqlo,'
      || 'hollister,zara,levis,levi s=levis,tommy hilfiger,calvin klein,ralph lauren,lacoste,timberland,michael kors,kate spade,'
      || 'louis vuitton,gucci,prada,jansport,herschel,eastpak,osprey,samsonite,swissgear,dakine,fjallraven,kanken=fjallraven,ray ban,'
      || 'oakley', ',')) as entry
    union all
    select 'tech' as kind, unnest(string_to_array('apple,iphone=apple,ipad=apple,macbook=apple,airpods=apple,airpod=apple,samsung,galaxy buds=samsung,galaxy watch=samsung,sony,'
      || 'playstation=sony,bose,jbl,beats,sennheiser,skullcandy,logitech,dell,lenovo,thinkpad=lenovo,asus,acer,hp,microsoft,'
      || 'xbox=microsoft,nintendo,garmin,fitbit,casio,texas instruments,ti 30=texas instruments,ti 36=texas instruments,'
      || 'ti 83=texas instruments,ti 84=texas instruments,ti 89=texas instruments,canon,nikon,gopro', ',')) as entry
    union all
    select 'bottle' as kind, unnest(string_to_array('hydro flask,hydroflask=hydro flask,yeti,stanley,nalgene,camelbak,owala,contigo,klean kanteen', ',')) as entry
    union all
    select 'car' as kind, unnest(string_to_array('toyota,honda,hyundai,kia,nissan,chevrolet,chevy=chevrolet,subaru,mazda,volkswagen,vw=volkswagen,bmw,audi,mercedes,lexus,tesla', ',')) as entry
  ), names as (
    select kind, split_part(entry, '=', 1) as alias, split_part(entry, '=', case when entry like '%=%' then 2 else 1 end) as brand from makers
    where kind = any (case p_category when 'bags' then array['wear'] when 'clothing' then array['wear'] when 'wallets' then array['wear']
      when 'other' then array['wear'] when 'electronics' then array['tech'] when 'stationery' then array['tech']
      when 'bottles' then array['bottle','wear'] when 'keys' then array['car'] end)
  ), whole as (
    -- "In the Dell computer lab" and "near the Nike store" are places.
    select regexp_replace(everything, ' (?:in|at|to|on|into|inside|near|outside|behind|beside|under|opposite|by the) (?:the )?'
      || '(?:(?!(?:in|at|by|to|on|into|inside|near|from|outside|behind|beside|under|opposite|left|lost|found|with|has|had|and|the|a|an) )[a-z0-9]+ ){1,3}'
      || '(?:store|stores|shop|outlet|lab|labs|laboratory|building|center|centre|showroom|dealership|dealer|booth|stand|kiosk|counter|lounge|office|arena|stadium|section|aisle)(?= )', ' ', 'g') as said
    from said where everything !~ ' (?:maybe|possibly|perhaps|probably|might|unsure|not sure|i think|or) '
  ), item as materialized ( -- Once per description, not once per maker.
    select said, regexp_replace(said, ' (?:with|containing|inside|holding|has|had) .*$', ' ') as words,
      coalesce(substring(said from ' (?:with|containing|inside|holding|has|had) .*$'), '') as rest from whole
  ), lists as (
    select 'logo|logos|swoosh|stripe|stripes|branding|brand|emblem|symbol|lettering|print|text|label'::text as marks,
      'keychain|keychains|key chain|keyring|lanyard|airtag|sticker|stickers|decal|patch|patches|charm|pin|pins|badge|tag|case|cover|sleeve|strap|band|cable|charger'::text as extras,
      'shoe|shoes|sneakers|trainers|cleats|boots|sandals|slippers|jersey|uniform|tracksuit|trousers|coat|sweater|towel|ball|racket|umbrella|tablet|charger|hoodie|jacket|shirt|shirts|sweatshirt|pants|shorts|socks|hat|cap|gloves|clothes|keychain|keychains|key chain|keyring|lanyard|airtag|sticker|stickers|decal|patch|patches|charm|pin|pins|badge'::text as worn,
      'laptop|phone|bottle|wallet|pouch|bag|notebook|inside|containing|holding'::text as other
  ), patterns as materialized (
    select '(?<! (?:not|not a|not an|like|like a|like an|no|without|without a|without the|near|near the|at|at the|outside|outside the|'
        || 'behind|behind the|beside|beside the|opposite|opposite the|next to|next to the)) ' as its_own,
      ' (?!(?:(?:' || marks || ') )?(?:' || extras || ') )' as no_extra,
      -- "With a Nike logo" does name the item's maker. "With a hoodie with a Nike logo" names the hoodie's.
      '^ (?:with|has|had) (?:(?!(?:' || worn || '|' || other || ') )[a-z0-9]+ )*' as lead,
      '(?:[a-z0-9]+ )?(?:(?:' || marks || ')|on (?:it|the (?:front|back|side|pocket)))' as before_mark,
      '(?:' || marks || '|word|name) (?:(?:of|by|from|is|says|saying|reads|reading) )?' as after_mark,
      ' (?!(?:' || worn || '|' || extras || ') )' as not_worn
    from lists
  )
  select coalesce(array_agg(distinct brand order by brand), '{}') from item, names, patterns
  -- The plain search comes first because it is far cheaper than the patterns.
  where case when position(' ' || alias || ' ' in words) = 0 then false else words ~ (its_own || alias || no_extra) end
    or case when position(' ' || alias || ' ' in rest) = 0 then false
      else rest ~ (lead || '(?<! (?:no|not|not a|like|like a) )' || alias || ' ' || before_mark || not_worn) or rest ~ (lead || after_mark || alias || not_worn) end
$$;
-- Takes what the report says already read, so that a search reads it once. A report without a maker costs nothing here.
create function cf_recovery.brands_conflict(mine text[], b text, category public.cf_category) returns boolean
language sql immutable set search_path = '' as $$
  select case when mine = '{}' then false else (select y <> '{}' and not mine && y from (select cf_recovery.brands(b, category) as y) s) end
$$;

create function cf_recovery.color_words() returns table(word text, base text)
language sql immutable set search_path = '' as $$
  values
    ('black','black'),('white','white'),('cream','white'),('ivory','white'),('offwhite','white'),('gray','gray'),('grey','gray'),
    ('charcoal','gray'),('slate','gray'),('graphite','gray'),('silver','silver'),('stainless','silver'),('metallic','silver'),
    ('chrome','silver'),('blue','blue'),('navy','blue'),('cobalt','blue'),('teal','blue'),('cyan','blue'),('turquoise','blue'),
    ('sky','blue'),('red','red'),('crimson','red'),('maroon','red'),('burgundy','red'),('scarlet','red'),('pink','pink'),
    ('rose','pink'),('magenta','pink'),('purple','purple'),('violet','purple'),('lavender','purple'),('lilac','purple'),
    ('brown','brown'),('tan','brown'),('beige','brown'),('khaki','brown'),('camel','brown'),('bronze','brown'),('green','green'),
    ('olive','green'),('emerald','green'),('mint','green'),('sage','green'),('lime','green'),('yellow','yellow'),
    ('gold','yellow'),('mustard','yellow'),('orange','orange'),('amber','orange'),('peach','orange'),('coral','orange'),
    ('copper','orange')
$$;
create function cf_recovery.colors(p_text text) returns text[]
language sql immutable set search_path = '' as $$
  with said as (
    select w from regexp_split_to_table(lower(coalesce(p_text, '')), '[^a-z]+') w where w <> '' and w <> all (array[
      'and','with','the','a','in','on','dark','light','bright','pale','deep','hot','matte','matt','shiny','glossy','solid','mostly',
      'mainly','off','royal','color','colour','colored','coloured'])
  )
  -- One word that isn't a plain color, like "floral", and the field says nothing certain.
  select case when count(*) = 0 or bool_or(b.base is null) then '{}' else array_agg(distinct b.base order by b.base) end
  from said left join cf_recovery.color_words() b on b.word = said.w
$$;
create function cf_recovery.colors_apart(x text[], y text[]) returns boolean
language sql immutable set search_path = '' as $$
  select cardinality(x) > 0 and cardinality(y) > 0 and not exists (
    select from unnest(x) c, unnest(y) d where c = d or (c || '-' || d) = any (near) or (d || '-' || c) = any (near))
  from (select array[
      'black-gray','black-blue','black-brown','black-green','black-purple','gray-silver','gray-white','gray-blue','gray-green',
      'gray-brown','silver-white','silver-blue','white-yellow','white-brown','white-pink','brown-yellow','brown-orange','brown-red',
      'brown-green','yellow-orange','yellow-green','orange-red','orange-pink','red-pink','red-purple','pink-purple','purple-blue',
      'blue-green'] as near) s
$$;

-- Colors inside a description. "Red backpack with a white zipper" is a red item with a white part.
create function cf_recovery.phrases(p_text text) returns text
language sql immutable set search_path = '' as $$
  select ' ' || btrim(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p_text, '')), '[''’-]', ' ', 'g'), '[^a-z0-9 ]+', ' , ', 'g'), ' +', ' ', 'g'), ' ') || ' '
$$;
create function cf_recovery.hues(p_words text) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct b.base order by b.base), '{}') from regexp_split_to_table(p_words, ' ') w join cf_recovery.color_words() b on b.word = w
$$;
-- The patterns that find a part and its color, before it ("white zipper") and after it ("zipper is white").
create function cf_recovery.part_patterns(out run text, out before text, out after text)
language sql immutable set search_path = '' as $$
  select r, ' (' || r || ') (?:(?:leather|metal|plastic|rubber|nylon|fabric|canvas|mesh|front|side|shoulder|top|main|chest|screw|flip) )?(' || part || ')'
      || '(?= (?:,|and|with|is|are|was|on|in|at|that|which|has|had|but|also|inside|from|near|plus|missing|broken|torn|stuck|$|(?:dark|light|bright|' || h || ') ))',
    ' (' || part || ') (?:is|are) (' || r || ')(?= )'
  from (select h, '(?:(?:dark|light|bright|pale|deep|hot|neon|matte|matt|shiny|glossy|off|royal|and|' || h || ') )*(?:' || h || ')' as r,
      'zipper|zippers|zip|zips|strap|straps|handle|handles|lid|lids|lace|laces|shoelaces|lining|sole|soles|trim|stripe|stripes|logo|button|buttons' as part
    from (select string_agg(word, '|') as h from cf_recovery.color_words() offset 0) c offset 0) x
$$;
create function cf_recovery.color_doubt(p_said text) returns boolean
language sql immutable set search_path = '' as $$
  select p_said ~ ' (?:maybe|possibly|perhaps|probably|might|unsure|not|no|without|like|think|or) '
$$;
create function cf_recovery.main_colors(p_color text, p_text text, p_category public.cf_category) returns text[]
language sql immutable set search_path = '' as $$
  select case when btrim(coalesce(p_color, '')) <> '' then cf_recovery.colors(p_color)
    when p_category = 'keys' then '{}' else (
      with t as materialized (select cf_recovery.phrases(p_text) as said), p as materialized (select * from cf_recovery.part_patterns()), s as materialized (
        select said, regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(said,
          ' (?:red (?:sox|bull|wings|cross)|white sox|black diamond|blue jays|green bay)(?= )', '', 'g'), p.before, '', 'g'), p.after, '', 'g'),
          ' ' || p.run || ' (?:[a-z0-9]+ )?(?:keychain|keychains|key chain|keyring|lanyard|airtag|sticker|stickers|decal|patch|patches|charm|pin|pins|badge|tag'
            || '|case|cover|sleeve|strap|band|cable|charger)(?= )', '', 'g'),
          ' (?:with|containing|inside|holding|has|had|in|on) .*$', ' ') as words from t, p)
      select case when cf_recovery.color_doubt(said) then '{}'
        when words ~ ' (?:rose|sky|mint|sage|camel|slate|chrome|copper|amber|coral|lime|peach|lavender|mustard|cream|stainless|metallic) ' then '{}'
        else cf_recovery.hues(words) end from s) end
$$;
create function cf_recovery.part_colors(p_text text) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(part, colors), '{}') from (
    select case when name like 'zip%' then 'zipper' when name like '%laces' then 'lace' else regexp_replace(name, 's$', '') end as part,
      cf_recovery.hues(string_agg(shades, ' ')) as colors
    from (select cf_recovery.phrases(p_text) as said) t, cf_recovery.part_patterns() p,
      lateral (select m[1], m[2] from regexp_matches(said, p.before, 'g') m union all select m[2], m[1] from regexp_matches(said, p.after, 'g') m) f(shades, name)
    where not cf_recovery.color_doubt(said) group by 1) s
$$;
-- How many times an item contradicts the report: once for the item as a whole, and once for each part both sides name. What the report says comes already read.
create function cf_recovery.color_contradictions(mine text[], my_parts jsonb, b_color text, b_text text, category public.cf_category) returns integer
language sql immutable set search_path = '' as $$
  select case when mine = '{}' then 0 else cf_recovery.colors_apart(mine, cf_recovery.main_colors(b_color, b_text, category))::integer end
    + case when my_parts = '{}' then 0 else (select count(*)::integer from jsonb_each(my_parts) a join jsonb_each(cf_recovery.part_colors(b_text)) b using (key)
      where cf_recovery.colors_apart(array(select jsonb_array_elements_text(a.value)), array(select jsonb_array_elements_text(b.value)))) end
$$;

-- 3. The three matching functions, as before except for what 1 and 2 leave out ----------------------
create or replace function public.cf_run_rules_match(p_institution_id uuid, p_report_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := cf_recovery.actor(p_institution_id, array['student']::public.cf_role[]);
  report public.lost_reports%rowtype;
  words text[];
  makers text[];
  main text[];
  parts jsonb;
  stored integer;
begin
  select * into report from public.lost_reports
    where id = p_report_id and institution_id = p_institution_id and owner_id = actor_id for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if report.status <> 'open' then raise exception 'report not open' using errcode = '22023'; end if;
  -- Candidates already referenced by a claim are evidence; never silently replace them.
  if exists (select from public.claims c where c.report_id = p_report_id) then
    raise exception 'claim exists' using errcode = '23505';
  end if;
  delete from public.match_candidates where report_id = p_report_id;
  words := cf_recovery.specific_tokens(report.description);
  makers := cf_recovery.brands(report.description, report.category);
  main := cf_recovery.main_colors(report.color, report.description, report.category);
  parts := cf_recovery.part_colors(report.description);

  with signals as materialized (
    select f.id as item_id, f.description as says, f.color as shade,
      (select count(*) from unnest(words) w where w = any (cf_recovery.specific_tokens(f.description))) as shared,
      coalesce(lower(btrim(report.color)) = lower(btrim(f.color)), false) as color_match,
      coalesce(report.location_id = f.location_id, false) as location_match,
      greatest(0, 1 - abs(extract(epoch from (f.occurred_at - report.occurred_at))) / (14 * 86400.0)) as time_score
    from public.found_items f
    where f.institution_id = p_institution_id and f.status = 'available' and f.category = report.category
      and f.occurred_at between report.occurred_at - interval '1 day' and report.occurred_at + interval '60 days'
      and not cf_recovery.dismissed(p_report_id, f.id)
  ), scored as (
    select *, round(least(1, 0.30 + 0.30 * overlap + case when color_match then 0.15 else 0 end
      + case when location_match then 0.10 else 0 end + 0.15 * time_score), 4) as score
    from (select *, shared::numeric / nullif(cardinality(words), 0) as overlap from signals) s
    -- Two specific words in common, or one backed by the right color or place.
    where (shared >= 2 or (shared = 1 and (color_match or location_match))) and overlap >= 0.2
  ), named as materialized (
    -- "Materialized": one step for all items at a time. PostgreSQL remembers only 32 patterns, and mixing the steps makes it prepare them again for every item.
    select * from scored where score >= 0.45
  ), made as materialized (
    select * from named where not cf_recovery.brands_conflict(makers, says, report.category)
  ), checked as materialized (
    select *, cf_recovery.color_contradictions(main, parts, shade, says, report.category) as other_colors from made
  ), top as (
    -- Two makers named outright are two items, and so are two contradictions in color. Most of the report's words must match to outweigh one.
    select *, row_number() over (order by other_colors, score desc, item_id) as position from checked
    where other_colors = 0 or (other_colors = 1 and overlap >= 0.5)
  )
  insert into public.match_candidates(institution_id, report_id, found_item_id, rank, score, method, version, reasons)
  select p_institution_id, p_report_id, item_id, position, score, 'rules_only', 'rules-v2',
    to_jsonb(array_remove(array[
      'Same category',
      case when overlap >= 0.5 then 'Description closely matches' else 'Description partially matches' end,
      case when color_match then 'Same color' end,
      case when location_match then 'Found at the reported location' end,
      case when time_score >= 0.7 then 'Found within a few days of the loss' end], null))
  from top where position <= 3;
  get diagnostics stored = row_count;
  return stored;
end $$;

create or replace function public.cf_ai_match_context(p_institution_id uuid, p_report_id uuid, p_student_id uuid,
  p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  report public.lost_reports%rowtype := cf_recovery.matchable_report(p_institution_id, p_report_id, p_student_id);
  words text[] := cf_recovery.specific_tokens(report.description);
begin
  if p_limit is null or p_limit not between 1 and 192 then
    raise exception 'Invalid limit' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'report', jsonb_build_object('category', report.category, 'description', report.description,
      'color', report.color, 'location_id', report.location_id, 'occurred_at', report.occurred_at),
    -- A vague report never reaches a provider: similarity to "wallet" is not a description.
    'items', case when cardinality(words) < 2 then '[]'::jsonb else
      (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select f.id, f.category, f.description, f.color, f.location_id, f.occurred_at, f.status
        from public.found_items f
        where f.institution_id = p_institution_id and f.status = 'available' and f.category = report.category
          and f.occurred_at between report.occurred_at - interval '1 day' and report.occurred_at + interval '60 days'
          and not cf_recovery.dismissed(p_report_id, f.id)
        order by (select count(*) from unnest(words) w where w = any (cf_recovery.specific_tokens(f.description))) desc,
          abs(extract(epoch from (f.occurred_at - report.occurred_at))), f.id limit p_limit) x) end);
end $$;

create or replace function public.cf_report_candidates(p_institution_id uuid, p_report_id uuid)
returns table(id uuid, rank smallint, score numeric, description text, category public.cf_category,
  color text, location_label text, reasons jsonb, method text, version text)
language plpgsql stable security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  is_staff boolean := public.cf_has_role(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
begin
  if actor_id is null or not (is_staff
    or (public.cf_has_role(p_institution_id, array['student']::public.cf_role[]) and exists (
      select from public.lost_reports l
      where l.id = p_report_id and l.institution_id = p_institution_id and l.owner_id = actor_id))
  ) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
    select m.id, m.rank, m.score, f.description, f.category, f.color, loc.name, m.reasons, m.method, m.version
    from public.match_candidates m
    join public.found_items f on f.id = m.found_item_id and f.institution_id = m.institution_id
    left join public.campus_locations loc on loc.id = f.location_id and loc.institution_id = f.institution_id
    where m.report_id = p_report_id and m.institution_id = p_institution_id
      and (is_staff or (f.status = 'available' and not cf_recovery.dismissed(p_report_id, f.id) and not exists (
        select from public.claims c where c.institution_id = p_institution_id and c.found_item_id = f.id
          and c.claimant_id = actor_id and not cf_recovery.may_claim_again(c))))
    order by m.rank;
end $$;

-- 4. Safety tips, shown once -----------------------------------------------------------------------
-- That a student has closed the tips, so that no other device or browser shows them again. Only that: not when, where or how often.
create table cf_recovery.tips_seen(
  institution_id uuid not null references public.institutions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (institution_id, user_id)
);
create index tips_seen_user on cf_recovery.tips_seen(user_id);
alter table cf_recovery.tips_seen enable row level security;
revoke all on cf_recovery.tips_seen from public, anon, authenticated, service_role;

create function public.cf_tips_seen(p_institution_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare actor_id uuid := cf_recovery.actor(p_institution_id, array['student']::public.cf_role[]);
begin
  return exists (select from cf_recovery.tips_seen t where t.institution_id = p_institution_id and t.user_id = actor_id);
end $$;
create function public.cf_mark_tips_seen(p_institution_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare actor_id uuid := cf_recovery.actor(p_institution_id, array['student']::public.cf_role[]);
begin
  insert into cf_recovery.tips_seen(institution_id, user_id) values (p_institution_id, actor_id) on conflict do nothing;
  return true;
end $$;

-- 5. Claim history for staff ----------------------------------------------------------------------
create index cf_claims_latest on public.claims(institution_id, updated_at desc, id desc);

-- The number on a student's tag. The app computes the same one in tagNumber().
create function cf_recovery.tag(report uuid) returns text
language sql immutable set search_path = '' as $$
  select lpad(((('x' || right(replace(report::text, '-', ''), 6))::bit(24)::integer) % 1000)::text, 3, '0')
$$;

-- The last change first. It never returns private proof or the hidden detail, and it changes nothing.
create function public.cf_claim_history(p_institution_id uuid, p_statuses public.cf_claim_status[] default null, p_search text default null,
  p_before_at timestamptz default null, p_before_id uuid default null, p_limit integer default 25)
returns table(id uuid, report_id uuid, tag text, status public.cf_claim_status, risk public.cf_recovery_risk, submitted_at timestamptz,
  updated_at timestamptz, reason text, item_id uuid, item_description text, item_category public.cf_category, item_reference text,
  item_status public.cf_inventory_status)
language plpgsql stable security definer set search_path = '' as $$
declare needle text := lower(btrim(coalesce(p_search, '')));
begin
  perform cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
  if p_limit is null or p_limit not between 1 and 51 or length(needle) > 100 or (p_before_at is null) <> (p_before_id is null) then
    raise exception 'Invalid history request' using errcode = '22023';
  end if;
  return query
    select c.id, c.report_id, cf_recovery.tag(c.report_id), c.status, c.risk, c.created_at, c.updated_at,
      case when c.status = 'rejected' then (select v.reason_code from public.verification_events v
        where v.institution_id = c.institution_id and v.claim_id = c.id order by v.created_at desc, v.id desc limit 1) end,
      f.id, f.description, f.category, f.reference, f.status
    from public.claims c join public.found_items f on (f.institution_id, f.id) = (c.institution_id, c.found_item_id)
    where c.institution_id = p_institution_id
      and (p_statuses is null or c.status = any (p_statuses))
      and (p_before_at is null or (c.updated_at, c.id) < (p_before_at, p_before_id))
      and (needle = '' or cf_recovery.tag(c.report_id) = ltrim(needle, '#') or position(needle in lower(f.reference)) > 0
        or position(needle in lower(f.description)) > 0)
    order by c.updated_at desc, c.id desc limit p_limit;
end $$;

-- Everything recorded about one claim, with who did it. The first of two checks was always stored, but only as a verification event, so the
-- history on screen left it out. This reads what is there and writes nothing.
create function public.cf_claim_timeline(p_institution_id uuid, p_claim_id uuid)
returns table(at timestamptz, kind text, by_student boolean, by_you boolean, actor_email text, reason text, stage integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  viewer uuid := cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
  claim public.claims%rowtype;
begin
  select * into claim from public.claims c where c.institution_id = p_institution_id and c.id = p_claim_id;
  if not found then raise exception 'Claim unavailable' using errcode = '42501'; end if;
  return query
    with checks as (
      select v.id, v.created_at, v.actor_id from public.verification_events v
      where v.institution_id = p_institution_id and v.claim_id = p_claim_id and v.reason_code like 'checks\_verified:%'
    ), entries as (
      select e.id, e.created_at, e.event_kind as kind, e.actor_id, 2 as step from public.case_events e
      where e.institution_id = p_institution_id
        and (e.entity_kind, e.entity_id) in (('claim', p_claim_id), ('item', claim.found_item_id), ('report', claim.report_id))
      union all select k.id, k.created_at, 'checks_verified', k.actor_id, 1 from checks k
    )
    select e.created_at, e.kind, e.actor_id = claim.claimant_id, e.actor_id = viewer,
      case when e.actor_id <> claim.claimant_id then u.email::text end,
      case when e.kind = 'claim_rejected' then (select v.reason_code from public.verification_events v
        where v.institution_id = p_institution_id and v.claim_id = p_claim_id and v.actor_id = e.actor_id and v.created_at <= e.created_at
          and v.reason_code in ('evidence_mismatch','insufficient_evidence','invalid_claim','item_reserved_elsewhere')
        order by v.created_at desc, v.id desc limit 1) end,
      -- How many checks by different people this one completes, counted from the last time the claim entered the queue.
      case when e.kind in ('checks_verified', 'claim_approved') then 1 + (select count(distinct k.actor_id)::integer from checks k
        where k.actor_id <> e.actor_id and k.created_at < e.created_at and k.created_at > (select max(s.created_at) from public.case_events s
          where s.institution_id = p_institution_id and s.entity_kind = 'claim' and s.entity_id = p_claim_id
            and s.event_kind in ('claim_submitted', 'claim_reopened') and s.created_at < e.created_at)) end
    from entries e left join auth.users u on u.id = e.actor_id
    order by e.created_at, e.step, e.id;
end $$;

-- 6. Numbers for a period ---------------------------------------------------------------------------
-- Logged counts when the desk received an item, returned counts when it was handed over, whenever it had been logged. Both ends are exact
-- moments, start included and end not: the app sends the start of a day in the desk's own time zone. No start means since the beginning.
create function public.cf_recovery_period(p_institution_id uuid, p_from timestamptz default null, p_to timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  since timestamptz := coalesce(p_from, '-infinity');
  until timestamptz := coalesce(p_to, 'infinity');
begin
  perform cf_recovery.actor(p_institution_id, array['staff','institution_admin']::public.cf_role[]);
  if since >= until then raise exception 'Invalid period' using errcode = '22023'; end if;
  return (
    with logged as (
      select f.location_id from public.found_items f
      where f.institution_id = p_institution_id and f.received_at >= since and f.received_at < until
    ), returned as (
      select extract(epoch from (e.created_at - f.received_at)) as seconds from public.case_events e
      join public.claims c on (c.institution_id, c.id) = (e.institution_id, e.entity_id)
      join public.found_items f on (f.institution_id, f.id) = (c.institution_id, c.found_item_id)
      where e.institution_id = p_institution_id and e.entity_kind = 'claim' and e.event_kind = 'returned'
        and e.created_at >= since and e.created_at < until
    )
    select jsonb_build_object(
      'logged', (select count(*) from logged),
      'returned', (select count(*) from returned),
      'medianReturnSeconds', (select percentile_cont(0.5) within group (order by greatest(seconds, 0)) from returned),
      'placeUnknown', (select count(*) from logged where location_id is null),
      'places', (select coalesce(jsonb_agg(jsonb_build_object('name', p.name, 'count', p.n) order by p.n desc, p.name), '[]'::jsonb) from (
        select l.name, count(*) as n from logged g join public.campus_locations l on l.institution_id = p_institution_id and l.id = g.location_id
        group by l.id, l.name) p)));
end $$;

-- 7. Grants -------------------------------------------------------------------------------------------
revoke execute on all functions in schema cf_recovery from public, anon, authenticated;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
    'cf_dismiss_matches', 'cf_restore_matches', 'cf_match_notes', 'cf_claim_history', 'cf_claim_timeline', 'cf_recovery_period',
    'cf_tips_seen', 'cf_mark_tips_seen')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
