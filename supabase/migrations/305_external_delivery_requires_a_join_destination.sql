-- 305 — A MANUAL CLASS VIDEO LINK MUST BE A JOIN DESTINATION
--
-- 293/302 already keep provider URLs private and validate their HTTPS host.
-- A provider's home, create, or schedule page shares that trusted host but
-- is not a class destination. Refuse those pages before they can be saved,
-- for Part 1 and every continuation. This deliberately does not require a
-- Zoom pwd query: a passcode-free room and other valid provider join
-- mechanisms exist.

create or replace function public.external_delivery_host(
  p_provider text,
  p_join_url text
) returns text
language plpgsql immutable set search_path = public
as $$
declare
  v_url text := trim(coalesce(p_join_url, ''));
  v_authority text;
  v_host text;
  v_path text;
  v_path_lower text;
begin
  if length(v_url) > 2000 or v_url !~ '^https://[^/?#[:space:]]+' then
    raise exception 'VALIDATION_FAILED';
  end if;
  -- 302: no whitespace or control character anywhere in the link.
  if v_url ~ '[[:space:][:cntrl:]]' then
    raise exception 'VALIDATION_FAILED';
  end if;
  -- WHATWG URL parsers treat a backslash as a path separator for HTTPS URLs.
  -- A raw suffix check would otherwise mistake evil\\zoom.us for a Zoom
  -- authority while a browser redirects to evil.
  if strpos(v_url, E'\\') > 0 then
    raise exception 'VALIDATION_FAILED';
  end if;

  v_authority := lower(substring(v_url from '^https://([^/?#[:space:]]+)'));
  if v_authority is null or v_authority = '' or v_authority ~ '[@:]'
     or v_authority !~ '^[a-z0-9.-]+$'
     or v_authority like '.%' or v_authority like '%.' or v_authority like '%..%' then
    raise exception 'VALIDATION_FAILED';
  end if;
  v_host := v_authority;

  -- Strip the trusted authority, then query/fragment; only the destination
  -- path decides whether this is a meeting rather than a provider landing
  -- page. A trailing slash does not create a different destination.
  v_path := regexp_replace(v_url, '^https://[^/?#[:space:]]+', '');
  v_path := split_part(v_path, '?', 1);
  v_path := split_part(v_path, '#', 1);
  v_path := regexp_replace(v_path, '/+$', '');
  v_path_lower := lower(v_path);
  if v_path = '' then
    raise exception 'VALIDATION_FAILED';
  end if;

  if p_provider = 'google_meet' and v_host = 'meet.google.com' then
    if v_path_lower in ('/new', '/landing')
       or v_path_lower like '/new/%'
       or v_path_lower like '/landing/%' then
      raise exception 'VALIDATION_FAILED';
    end if;
    return v_host;
  end if;

  if p_provider = 'zoom' and (v_host = 'zoom.us' or right(v_host, length('.zoom.us')) = '.zoom.us') then
    if v_path_lower in ('/join', '/start', '/meeting', '/meeting/schedule')
       or v_path_lower like '/meeting/schedule/%' then
      raise exception 'VALIDATION_FAILED';
    end if;
    return v_host;
  end if;

  raise exception 'VALIDATION_FAILED';
end;
$$;

revoke all on function public.external_delivery_host(text, text) from public, anon, authenticated;

do $$
begin
  if public.external_delivery_host('google_meet', 'https://meet.google.com/abc-defg-hij') <> 'meet.google.com' then
    raise exception '305 proof: a direct Meet link was refused';
  end if;
  if public.external_delivery_host('google_meet', 'https://meet.google.com/lookup/class-room') <> 'meet.google.com' then
    raise exception '305 proof: a Meet lookup link was refused';
  end if;
  if public.external_delivery_host('zoom', 'https://us02web.zoom.us/j/123456789?pwd=token') <> 'us02web.zoom.us' then
    raise exception '305 proof: a regional Zoom join link was refused';
  end if;
  if public.external_delivery_host('zoom', 'https://zoom.us/w/123456789') <> 'zoom.us' then
    raise exception '305 proof: a Zoom webinar link was refused';
  end if;
  if public.external_delivery_host('zoom', 'https://zoom.us/my/mentorpool') <> 'zoom.us' then
    raise exception '305 proof: a Zoom personal-room link was refused';
  end if;

  begin
    perform public.external_delivery_host('google_meet', 'https://meet.google.com/new');
    raise exception '305 proof: Meet create page was accepted';
  exception when others then
    if sqlerrm <> 'VALIDATION_FAILED' then raise; end if;
  end;
  begin
    perform public.external_delivery_host('zoom', 'https://zoom.us/meeting/schedule');
    raise exception '305 proof: Zoom schedule page was accepted';
  exception when others then
    if sqlerrm <> 'VALIDATION_FAILED' then raise; end if;
  end;
  begin
    perform public.external_delivery_host('zoom', 'https://zoom.us');
    raise exception '305 proof: Zoom root was accepted';
  exception when others then
    if sqlerrm <> 'VALIDATION_FAILED' then raise; end if;
  end;
end $$;
