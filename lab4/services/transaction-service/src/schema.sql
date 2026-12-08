CREATE TABLE IF NOT EXISTS categories (
  id VARCHAR(40) PRIMARY KEY, name VARCHAR(100) NOT NULL
);
INSERT INTO categories(id,name) VALUES ('food','Food'),('transport','Transport'),('utilities','Utilities'),('other','Other') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY, user_id UUID NOT NULL, type TEXT NOT NULL CHECK(type IN ('income','expense')),
  amount NUMERIC(12,2) NOT NULL CHECK(amount>0), currency TEXT NOT NULL CHECK(currency='UAH'),
  category_id VARCHAR(40) NOT NULL REFERENCES categories(id), date DATE NOT NULL,
  description VARCHAR(500) NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS transactions_user_date ON transactions(user_id,date);

-- Additive migration: existing LR2 records and volumes are retained.
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS saga_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS transactions_saga ON transactions(saga_id) WHERE saga_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS transaction_sagas (
  id UUID PRIMARY KEY, transaction_id UUID NOT NULL UNIQUE, user_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','succeeded','compensating','compensated')),
  snapshot JSONB NOT NULL, failure_mode TEXT NOT NULL DEFAULT 'none' CHECK(failure_mode IN ('none','reject','timeout')),
  failure_reason TEXT, create_event_id UUID NOT NULL UNIQUE, compensation_event_id UUID UNIQUE,
  completed_steps TEXT[] NOT NULL DEFAULT '{}', compensated_steps TEXT[] NOT NULL DEFAULT '{}',
  deadline_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sagas_pending_deadline ON transaction_sagas(deadline_at) WHERE status='pending';
CREATE TABLE IF NOT EXISTS saga_processed_events (
  event_id UUID PRIMARY KEY, saga_id UUID NOT NULL REFERENCES transaction_sagas(id), processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
