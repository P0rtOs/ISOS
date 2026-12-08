import { randomUUID } from 'node:crypto';
import { A2A_PROTOCOL_VERSION, AGENT_CARD_PATH, TaskState, Role } from '@a2a-js/sdk';
import { AgentEvent, DefaultRequestHandler, InMemoryTaskStore } from '@a2a-js/sdk/server';
import { agentCardHandler, jsonRpcHandler } from '@a2a-js/sdk/server/express';
import { createIntegrationApp, registerApprovalRoute, finishIntegrationApp, listen } from './http.mjs';
import { errorResult, IntegrationError } from './errors.mjs';
import { integrationLog } from './log.mjs';
import { createMessage, dataPart } from './a2a-messages.mjs';

/** Standard A2A task lifecycle shared by the two small agent executors. */
function createExecutor(executeSkill) {
  return {
    async cancelTask() { throw new IntegrationError('CANCELLATION_UNSUPPORTED', 'This bounded demo does not advertise cancellation'); },
    async execute(context, bus) {
      const { taskId, contextId, userMessage } = context;
      bus.publish(AgentEvent.task(context.task || {
        id: taskId, contextId, status: { state: TaskState.TASK_STATE_SUBMITTED, timestamp: new Date().toISOString() },
        artifacts: [], history: [userMessage], metadata: {}
      }));
      bus.publish(AgentEvent.statusUpdate({ taskId, contextId, status: { state: TaskState.TASK_STATE_WORKING, timestamp: new Date().toISOString() }, metadata: {} }));
      try {
        if (userMessage.parts.length !== 1 || userMessage.parts[0].content?.$case !== 'data') {
          throw new IntegrationError('INVALID_TASK', 'Exactly one structured A2A data part is required');
        }
        const data = userMessage.parts[0].content.value;
        const result = await executeSkill(data, { actorUserId: context.context.user?.userName, requestId: taskId });
        bus.publish(AgentEvent.artifactUpdate({ taskId, contextId, append: false, lastChunk: true,
          artifact: { artifactId: randomUUID(), name: 'BudgetFlow result', description: 'Observed REST and A2A results',
            parts: [dataPart(result)], extensions: [], metadata: {} } }));
        bus.publish(AgentEvent.statusUpdate({ taskId, contextId, status: { state: TaskState.TASK_STATE_COMPLETED, timestamp: new Date().toISOString() }, metadata: {} }));
        integrationLog('A2A task completed', { taskId });
      } catch (error) {
        const safe = errorResult(error);
        bus.publish(AgentEvent.statusUpdate({ taskId, contextId,
          status: { state: TaskState.TASK_STATE_FAILED, timestamp: new Date().toISOString(),
            message: createMessage({ error: safe }, Role.ROLE_AGENT, taskId, contextId) }, metadata: {} }));
        integrationLog('A2A task failed', { taskId, code: safe.code });
      }
    }
  };
}

/** A2A server over the official SDK JSON-RPC transport, protected by local bearer auth. */
export function startAgent({ role, skills, executeSkill, approvals, config, port }) {
  const internalOrigin = process.env.AGENT_URL || `http://localhost:${port}`;
  const card = {
    name: `BudgetFlow ${role}`, description: `Local ${role} agent with bounded, validated BudgetFlow skills`,
    version: '1.0.0', supportedInterfaces: [{ url: `${internalOrigin}/a2a`, protocolBinding: 'JSONRPC', protocolVersion: A2A_PROTOCOL_VERSION, tenant: '' }],
    capabilities: { streaming: false, pushNotifications: false, extensions: [], extendedAgentCard: false },
    defaultInputModes: ['application/json'], defaultOutputModes: ['application/json'], skills,
    securitySchemes: { bearerAuth: { scheme: { $case: 'httpAuthSecurityScheme', value: { scheme: 'bearer', bearerFormat: 'Local demo token' } } } },
    securityRequirements: [{ schemes: { bearerAuth: { list: [] } } }], signatures: []
  };
  const handler = new DefaultRequestHandler(card, new InMemoryTaskStore(), createExecutor(executeSkill));
  const app = createIntegrationApp(config);
  if (approvals) registerApprovalRoute(app, approvals);
  app.use(`/${AGENT_CARD_PATH}`, (req, res, next) => {
    // Docker peers and host clients use different origins for the same local agent.
    // Host validation has already restricted this value before the SDK advertises it.
    const localCard = { ...card, supportedInterfaces: card.supportedInterfaces.map(item => ({ ...item, url: `http://${req.headers.host}/a2a` })) };
    return agentCardHandler({ agentCardProvider: async () => localCard })(req, res, next);
  });
  app.use('/a2a', jsonRpcHandler({ requestHandler: handler,
    userBuilder: async req => ({ isAuthenticated: true, userName: req.actorUserId }) }));
  finishIntegrationApp(app);
  return listen(app, port);
}

export function skill(id, description) {
  return { id, name: id.replaceAll('_', ' '), description, tags: ['budgetflow'], examples: [],
    inputModes: ['application/json'], outputModes: ['application/json'], securityRequirements: [] };
}
