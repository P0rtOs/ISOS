CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY, event_id UUID NOT NULL UNIQUE, event_type TEXT NOT NULL,
  user_id UUID NOT NULL, month CHAR(7) NOT NULL, threshold INTEGER NOT NULL,
  message TEXT NOT NULL, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id,month,event_type,threshold)
);
