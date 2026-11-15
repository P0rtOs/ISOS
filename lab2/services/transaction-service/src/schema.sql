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
