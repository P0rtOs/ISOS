import { Registry, Gauge } from 'prom-client';

export function createProjectionMetrics() {
  const registry = new Registry();
  const lag = new Gauge({ name: 'budgetflow_analytics_projection_lag_seconds', help: 'Age in seconds of oldest unapplied transaction event', registers: [registry] });
  const success = new Gauge({ name: 'budgetflow_projection_lag_collection_success', help: 'One if both read-only database queries succeeded', registers: [registry] });
  const unknown = () => { lag.remove(); success.set(0); };
  unknown();
  return { registry, known: value => { lag.set(value); success.set(1); }, unknown };
}
