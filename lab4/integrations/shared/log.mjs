/** stderr is mandatory: stdout remains a clean MCP stdio protocol stream. */
export function integrationLog(message, fields = {}) {
  console.error(JSON.stringify({ timestamp: new Date().toISOString(), service: process.env.SERVICE_NAME || 'lab4', message, ...fields }));
}
