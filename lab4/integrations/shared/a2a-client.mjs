import { ClientFactory, DefaultAgentCardResolver, JsonRpcTransportFactory } from '@a2a-js/sdk/client';
import { IntegrationError } from './errors.mjs';
import { createMessage } from './a2a-messages.mjs';

export function taskMessage(data) {
  return createMessage(data);
}

/** Pin every SDK fetch (including the advertised endpoint) to one operator-configured local agent. */
export async function connectAgent(baseUrl, accessToken, actorUserId) {
  const origin = new URL(baseUrl).origin;
  const allowedHosts = ['localhost', '127.0.0.1', 'a2a-producer', 'a2a-consumer'];
  if (!allowedHosts.includes(new URL(origin).hostname)) throw new IntegrationError('INVALID_AGENT_URL', 'Only a configured local agent is allowed');
  const fetchImpl = (input, init = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.origin !== origin) throw new IntegrationError('INVALID_AGENT_URL', 'Agent Card advertised an unexpected origin');
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${accessToken}`);
    headers.set('X-BudgetFlow-User', actorUserId);
    return fetch(input, { ...init, headers, redirect: 'error', signal: init.signal || AbortSignal.timeout(60000) });
  };
  const factory = new ClientFactory({ transports: [new JsonRpcTransportFactory({ fetchImpl })],
    cardResolver: new DefaultAgentCardResolver({ fetchImpl }) });
  return factory.createFromUrl(baseUrl);
}

export function artifactData(task) {
  return task.artifacts?.flatMap(artifact => artifact.parts).find(part => part.content?.$case === 'data')?.content.value;
}
