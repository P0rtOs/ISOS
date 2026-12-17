#!/bin/sh
set -eu

create_database() {
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    --set=db_name="$1" --set=role_name="$2" --set=role_password="$3" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'role_name', :'role_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=:'role_name') \gexec
SELECT format('CREATE DATABASE %I OWNER %I', :'db_name', :'role_name')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname=:'db_name') \gexec
SELECT format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', :'db_name') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'db_name', :'role_name') \gexec
SQL
}

create_database users_db users_app "$USERS_DB_PASSWORD"
create_database transactions_db transactions_app "$TRANSACTIONS_DB_PASSWORD"
create_database budgets_db budgets_app "$BUDGETS_DB_PASSWORD"
create_database analytics_db analytics_app "$ANALYTICS_DB_PASSWORD"
create_database notifications_db notifications_app "$NOTIFICATIONS_DB_PASSWORD"
create_database keycloak_db keycloak_app "$KEYCLOAK_DB_PASSWORD"
create_database training_idp_db training_idp_app "$TRAINING_IDP_DB_PASSWORD"
create_database incidents_db incidents_app "$INCIDENTS_DB_PASSWORD"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres --set=monitor_password="$MONITOR_DB_PASSWORD" <<'SQL'
CREATE ROLE budgetflow_monitor LOGIN;
SELECT format('ALTER ROLE budgetflow_monitor PASSWORD %L', :'monitor_password') \gexec
ALTER ROLE budgetflow_monitor SET default_transaction_read_only = on;
ALTER ROLE budgetflow_monitor SET statement_timeout = '3s';
GRANT CONNECT ON DATABASE transactions_db, analytics_db TO budgetflow_monitor;
SQL
