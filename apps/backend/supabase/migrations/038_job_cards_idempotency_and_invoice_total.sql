-- 038: (1) வேலை அட்டை உருவாக்கத்தில் idempotency key, (2) invoice மொத்தம் > 0 சர்வர் சோதனை

-- (1) client_request_id: ஒரே "சேமி" அழுத்தத்தின் மறுமுயற்சி/offline replay இரட்டை அட்டை உருவாக்காது.
ALTER TABLE job_cards
  ADD COLUMN IF NOT EXISTS client_request_id UUID;

CREATE UNIQUE INDEX IF NOT EXISTS uq_job_cards_workshop_client_request
  ON job_cards (workshop_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

COMMENT ON COLUMN job_cards.client_request_id IS
  'Client-generated idempotency key; unique per workshop when present. Retries and offline replays return the original job card.';

-- (2) generate_invoice_from_job_card: 034-ன் அதே உடல் + ZERO_TOTAL சோதனை (NO_ITEMS-க்கு அடுத்து).
create or replace function public.generate_invoice_from_job_card(
  p_workshop_id uuid,
  p_job_card_id uuid
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text;
  v_prefix text;
  v_existing uuid;
  v_total numeric;
  v_number text;
  v_invoice_id uuid;
begin
  select status::text into v_status
    from job_cards
   where id = p_job_card_id and workshop_id = p_workshop_id
   for update;
  if not found then
    raise exception 'JOB_CARD_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_status <> 'in_progress' then
    raise exception 'JOB_CARD_BAD_STATUS' using errcode = 'P0001', detail = v_status;
  end if;

  select id into v_existing from invoices where job_card_id = p_job_card_id;
  if v_existing is not null then
    raise exception 'INVOICE_EXISTS' using errcode = 'P0001', detail = v_existing::text;
  end if;

  if not exists (select 1 from job_card_items where job_card_id = p_job_card_id) then
    raise exception 'NO_ITEMS' using errcode = 'P0001';
  end if;

  select coalesce(sum(quantity * rate), 0) into v_total
    from job_card_items
   where job_card_id = p_job_card_id;
  if v_total <= 0 then
    raise exception 'ZERO_TOTAL' using errcode = 'P0001';
  end if;

  select invoice_prefix into v_prefix from workshops where id = p_workshop_id;

  v_number := next_invoice_number(
    p_workshop_id := p_workshop_id,
    p_prefix := v_prefix,
    p_year := extract(year from (now() at time zone 'Asia/Kolkata'))::int
  );

  insert into invoices (workshop_id, job_card_id, invoice_number)
  values (p_workshop_id, p_job_card_id, v_number)
  returning id into v_invoice_id;

  insert into invoice_line_items (invoice_id, description, quantity, rate)
  select v_invoice_id, description, quantity, rate
    from job_card_items
   where job_card_id = p_job_card_id;

  update job_cards set status = 'invoiced'
   where id = p_job_card_id and workshop_id = p_workshop_id;

  return v_invoice_id;
end;
$$;

revoke all on function public.generate_invoice_from_job_card(uuid, uuid) from public, anon, authenticated;
grant execute on function public.generate_invoice_from_job_card(uuid, uuid) to service_role;
