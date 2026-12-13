CREATE TABLE IF NOT EXISTS transaction_projection (
  id UUID PRIMARY KEY, user_id UUID NOT NULL, version INTEGER NOT NULL,
  type TEXT NOT NULL, amount NUMERIC(12,2) NOT NULL, date DATE NOT NULL, deleted BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS projection_user_date ON transaction_projection(user_id,date);
CREATE TABLE IF NOT EXISTS processed_events (event_id UUID PRIMARY KEY, processed_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS budgets (
  id UUID PRIMARY KEY, user_id UUID NOT NULL, month CHAR(7) NOT NULL,
  total_limit NUMERIC(12,2) NOT NULL CHECK(total_limit>0), currency TEXT NOT NULL CHECK(currency='UAH'),
  spent NUMERIC(24,2) NOT NULL DEFAULT 0,
  notified_80 BOOLEAN NOT NULL DEFAULT false, notified_100 BOOLEAN NOT NULL DEFAULT false,
  notified_exceeded BOOLEAN NOT NULL DEFAULT false, UNIQUE(user_id,month)
);
CREATE TABLE IF NOT EXISTS saga_failures (
  event_id UUID PRIMARY KEY, saga_id UUID NOT NULL, transaction_id UUID NOT NULL,
  reason TEXT NOT NULL, failure_mode TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
