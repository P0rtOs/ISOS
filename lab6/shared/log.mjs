import os from 'node:os';
import { traceStorage } from './trace.mjs';

export const service = process.env.SERVICE_NAME || 'budgetflow';
export const instanceId = os.hostname();

export function log(message, fields = {}, level = 'info') {
  const context = traceStorage.getStore();
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, service, instanceId, message, ...fields,
    ...(context ? { traceId: context.traceId, spanId: context.spanId, parentSpanId: context.parentSpanId, requestId: context.requestId } : {}) }));
}
