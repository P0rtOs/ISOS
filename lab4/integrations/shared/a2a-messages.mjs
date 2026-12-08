import { randomUUID } from 'node:crypto';
import { Role } from '@a2a-js/sdk';

/** Internal SDK shape; the official transport performs JSON wire serialization. */
export function dataPart(data) {
  return { content: { $case: 'data', value: data }, mediaType: 'application/json', filename: '', metadata: {} };
}

export function createMessage(data, role = Role.ROLE_USER, taskId = '', contextId = '') {
  return { messageId: randomUUID(), role, taskId, contextId, parts: [dataPart(data)], metadata: {}, extensions: [], referenceTaskIds: [] };
}
