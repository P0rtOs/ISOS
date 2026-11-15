import os from 'node:os';

export const service = process.env.SERVICE_NAME || 'budgetflow';
export const instanceId = os.hostname();

export function log(message, fields = {}, level = 'info') {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, service, instanceId, message, ...fields }));
}
