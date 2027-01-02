-- 039_payments.sql
-- Payments ledger (one row per receipt), customer advance/credit, receipt numbers and record_payment().
--
-- Model:
--  * payments: cash actually received. amount = applied_amount (to the invoice) + advance_amount (extra, kept as
--    the customer's advance). A reversal is a NEGATIVE row pointing at the payment it corrects (rows are never deleted).
--  * credit_applications: an advance later used against a bill (no cash moves, so it is not revenue).
--  * Invoice paid so far = SUM(payments.applied_amount) + SUM(credit_applications.amount).
--  * Writes happen only through record_payment() (service role); clients can only read their own rows.

CREATE TABLE payments (
  id                   UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id          UUID          NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  customer_id          UUID          NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  invoice_id           UUID          REFERENCES invoices(id) ON DELETE RESTRICT,
  kind                 TEXT          NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment', 'reversal')),
  amount               NUMERIC(10,2) NOT NULL,
  applied_amount       NUMERIC(10,2) NOT NULL DEFAULT 0,
  advance_amount       NUMERIC(10,2) NOT NULL DEFAULT 0,
  method               TEXT          NOT NULL CHECK (method IN ('cash', 'upi')),
  paid_on              DATE          NOT NULL,
  receipt_number       TEXT,
  reverses_payment_id  UUID          REFERENCES payments(id) ON DELETE RESTRICT,
  note                 TEXT,
  client_request_id    UUID,
  created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  CONSTRAINT payments_split_ck CHECK (amount = applied_amount + advance_amount),
  CONSTRAINT payments_sign_ck CHECK (
    (kind = 'payment'  AND amount > 0 AND applied_amount >= 0 AND advance_amount >= 0)
    OR
    (kind = 'reversal' AND amount < 0 AND applied_amount <= 0 AND advance_amount <= 0 AND reverses_payment_id IS NOT NULL)
  ),
  CONSTRAINT payments_invoice_ck CHECK (applied_amount = 0 OR invoice_id IS NOT NULL)
);
CREATE UNIQUE INDEX uq_payments_workshop_client_request ON payments (workshop_id, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE UNIQUE INDEX uq_payments_workshop_receipt ON payments (workshop_id, receipt_number) WHERE receipt_number IS NOT NULL;
CREATE INDEX idx_payments_invoice ON payments (invoice_id);
CREATE INDEX idx_payments_workshop_paid_on ON payments (workshop_id, paid_on);
CREATE INDEX idx_payments_customer ON payments (workshop_id, customer_id);

CREATE TABLE credit_applications (
  id           UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  workshop_id  UUID          NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  customer_id  UUID          NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  invoice_id   UUID          NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  amount       NUMERIC(10,2) NOT NULL CHECK (amount > 0),
  applied_on   DATE          NOT NULL,
  created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_credit_applications_invoice ON credit_applications (invoice_id);

-- Receipt numbers: same per-workshop, per-year, race-free counter as invoice numbers (028).
CREATE TABLE workshop_receipt_counters (
  workshop_id  UUID    NOT NULL REFERENCES workshops(id) ON DELETE CASCADE,
  year         INTEGER NOT NULL,
  last_number  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workshop_id, year)
);

CREATE OR REPLACE FUNCTION next_receipt_number(p_workshop_id UUID, p_prefix TEXT, p_year INTEGER)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_next INTEGER;
BEGIN
  INSERT INTO workshop_receipt_counters (workshop_id, year, last_number)
  VALUES (p_workshop_id, p_year, 1)
  ON CONFLICT (workshop_id, year)
  DO UPDATE SET last_number = workshop_receipt_counters.last_number + 1
  RETURNING last_number INTO v_next;

  RETURN p_prefix || '-R-' || p_year || '-' || LPAD(v_next::TEXT, 3, '0');
END;
$$;

-- A partly paid invoice must be as immutable as a paid one, otherwise its total (and the balance) could change.
CREATE OR REPLACE FUNCTION prevent_paid_invoice_line_item_mutation()
RETURNS TRIGGER AS $$
DECLARE
  v_status payment_status;
BEGIN
  SELECT payment_status INTO v_status FROM invoices WHERE id = COALESCE(NEW.invoice_id, OLD.invoice_id);
  IF v_status IN ('PAID', 'PARTIALLY_PAID') THEN
    RAISE EXCEPTION 'Cannot modify line items of a % invoice (invoice_id=%)', v_status, COALESCE(NEW.invoice_id, OLD.invoice_id);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

-- Read models (RLS of the caller applies): what is still owed per invoice, and each customer's advance.
CREATE OR REPLACE VIEW invoice_balances WITH (security_invoker = true) AS
SELECT i.id AS invoice_id,
       i.workshop_id,
       t.total,
       COALESCE(p.paid, 0) + COALESCE(c.credit, 0) AS paid,
       t.total - (COALESCE(p.paid, 0) + COALESCE(c.credit, 0)) AS balance
  FROM invoices i
  LEFT JOIN LATERAL (SELECT COALESCE(SUM(quantity * rate), 0) AS total FROM invoice_line_items WHERE invoice_id = i.id) t ON TRUE
  LEFT JOIN LATERAL (SELECT SUM(applied_amount) AS paid FROM payments WHERE invoice_id = i.id) p ON TRUE
  LEFT JOIN LATERAL (SELECT SUM(amount) AS credit FROM credit_applications WHERE invoice_id = i.id) c ON TRUE;

CREATE OR REPLACE VIEW customer_advance_balances WITH (security_invoker = true) AS
SELECT p.workshop_id,
       p.customer_id,
       COALESCE(SUM(p.advance_amount), 0)
       - COALESCE((SELECT SUM(c.amount) FROM credit_applications c WHERE c.workshop_id = p.workshop_id AND c.customer_id = p.customer_id), 0) AS balance
  FROM payments p
 GROUP BY p.workshop_id, p.customer_id;

REVOKE ALL ON invoice_balances, customer_advance_balances FROM anon;

-- Record money received against an invoice, atomically: the receipt row, the invoice status, and the job card.
-- Anything above the balance is kept as the customer's advance. A retry with the same client_request_id
-- returns the original row. Errors: BAD_AMOUNT, BAD_METHOD, BAD_DATE, INVOICE_NOT_FOUND, ALREADY_PAID.
CREATE OR REPLACE FUNCTION public.record_payment(
  p_workshop_id        UUID,
  p_invoice_id         UUID,
  p_amount             NUMERIC,
  p_method             TEXT,
  p_paid_on            DATE,
  p_client_request_id  UUID DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_today     DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_job_card  UUID;
  v_customer  UUID;
  v_prefix    TEXT;
  v_total     NUMERIC;
  v_paid      NUMERIC;
  v_applied   NUMERIC;
  v_advance   NUMERIC;
  v_id        UUID;
BEGIN
  IF p_client_request_id IS NOT NULL THEN
    SELECT id INTO v_id FROM payments WHERE workshop_id = p_workshop_id AND client_request_id = p_client_request_id;
    IF FOUND THEN RETURN v_id; END IF;
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) OR p_amount > 9999999.99 THEN
    RAISE EXCEPTION 'BAD_AMOUNT' USING ERRCODE = 'P0001';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('cash', 'upi') THEN
    RAISE EXCEPTION 'BAD_METHOD' USING ERRCODE = 'P0001';
  END IF;
  IF p_paid_on IS NULL OR p_paid_on > v_today OR p_paid_on < v_today - 365 THEN
    RAISE EXCEPTION 'BAD_DATE' USING ERRCODE = 'P0001';
  END IF;

  SELECT job_card_id INTO v_job_card FROM invoices WHERE id = p_invoice_id AND workshop_id = p_workshop_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVOICE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT customer_id INTO v_customer FROM job_cards WHERE id = v_job_card AND workshop_id = p_workshop_id;
  SELECT COALESCE(SUM(quantity * rate), 0) INTO v_total FROM invoice_line_items WHERE invoice_id = p_invoice_id;
  SELECT COALESCE((SELECT SUM(applied_amount) FROM payments WHERE invoice_id = p_invoice_id), 0)
       + COALESCE((SELECT SUM(amount) FROM credit_applications WHERE invoice_id = p_invoice_id), 0)
    INTO v_paid;

  IF v_paid >= v_total THEN
    RAISE EXCEPTION 'ALREADY_PAID' USING ERRCODE = 'P0001';
  END IF;

  v_applied := LEAST(p_amount, v_total - v_paid);
  v_advance := p_amount - v_applied;
  SELECT invoice_prefix INTO v_prefix FROM workshops WHERE id = p_workshop_id;

  INSERT INTO payments (workshop_id, customer_id, invoice_id, kind, amount, applied_amount, advance_amount,
                        method, paid_on, receipt_number, client_request_id)
  VALUES (p_workshop_id, v_customer, p_invoice_id, 'payment', p_amount, v_applied, v_advance,
          p_method, p_paid_on, next_receipt_number(p_workshop_id, v_prefix, extract(year FROM v_today)::int), p_client_request_id)
  RETURNING id INTO v_id;

  v_paid := v_paid + v_applied;
  UPDATE invoices
     SET payment_status = (CASE WHEN v_paid >= v_total THEN 'PAID' ELSE 'PARTIALLY_PAID' END)::payment_status,
         paid_at = CASE WHEN v_paid >= v_total THEN COALESCE(paid_at, now()) ELSE paid_at END
   WHERE id = p_invoice_id;

  IF v_paid >= v_total THEN
    UPDATE job_cards SET status = 'paid' WHERE id = v_job_card AND workshop_id = p_workshop_id;
  END IF;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_payment(UUID, UUID, NUMERIC, TEXT, DATE, UUID) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_payment(UUID, UUID, NUMERIC, TEXT, DATE, UUID) TO service_role;

-- Existing fully paid invoices get one payment row each so revenue can be computed from payments.
-- The payment method of old records is unknown; 'cash' is assumed. Production has no such rows yet.
INSERT INTO payments (workshop_id, customer_id, invoice_id, kind, amount, applied_amount, advance_amount, method, paid_on)
SELECT i.workshop_id, j.customer_id, i.id, 'payment', t.total, t.total, 0, 'cash',
       (COALESCE(i.paid_at, i.created_at) AT TIME ZONE 'Asia/Kolkata')::date
  FROM invoices i
  JOIN job_cards j ON j.id = i.job_card_id
  JOIN LATERAL (SELECT COALESCE(SUM(quantity * rate), 0) AS total FROM invoice_line_items WHERE invoice_id = i.id) t ON TRUE
 WHERE i.payment_status = 'PAID' AND t.total > 0
   AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.invoice_id = i.id);

-- RLS: a workshop reads its own rows. No client write policy and no client write privilege:
-- all writes go through record_payment() with the service role.
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE workshop_receipt_counters ENABLE ROW LEVEL SECURITY; -- deny-all, like workshop_invoice_counters

CREATE POLICY payments_select_own ON payments FOR SELECT USING (workshop_id = auth_workshop_id());
CREATE POLICY credit_applications_select_own ON credit_applications FOR SELECT USING (workshop_id = auth_workshop_id());

REVOKE INSERT, UPDATE, DELETE ON payments, credit_applications, workshop_receipt_counters FROM anon, authenticated;
