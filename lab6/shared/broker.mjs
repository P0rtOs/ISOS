import amqp from 'amqplib';
import { setTimeout as delay } from 'node:timers/promises';
import { log } from './log.mjs';
import { withEventContext } from './trace.mjs';

export const exchange = 'budgetflow.events';
export const bindings = [
  ['budget.transactions', ['transaction.*']],
  ['analytics.transactions', ['transaction.*']],
  ['notifications.budget', ['budget.threshold.reached', 'budget.limit.exceeded']],
  ['transactions.saga-results', ['saga.step.succeeded', 'saga.step.failed', 'saga.compensation.applied']]
];
export const deadLetter = Symbol('deadLetter');

export class Broker {
  ready = false;
  stopped = false;
  constructor(queue, handler) { this.queue = queue; this.handler = handler; }

  start() { this.loop = this.connectLoop(); }

  async connectLoop() {
    while (!this.stopped) {
      let connection;
      try {
        connection = await amqp.connect({ hostname: process.env.RABBITMQ_HOST || 'rabbitmq',
          port: Number(process.env.RABBITMQ_PORT || 5672), username: process.env.RABBITMQ_USER,
          password: process.env.RABBITMQ_PASSWORD, heartbeat: 10 }, { timeout: 3000 });
        this.connection = connection;
        connection.on('error', error => log('RabbitMQ connection error', { error: error.message }, 'warn'));
        const closed = new Promise(resolve => connection.once('close', resolve));
        const channel = await connection.createConfirmChannel();
        this.channel = channel;
        channel.on('error', error => log('RabbitMQ channel error', { error: error.message }, 'warn'));
        channel.once('close', () => { this.ready = false; connection.close().catch(() => {}); });
        await channel.assertExchange(exchange, 'topic', { durable: true });
        await channel.assertExchange(`${exchange}.dead`, 'fanout', { durable: true });
        await channel.assertQueue('budgetflow.dead', { durable: true });
        await channel.bindQueue('budgetflow.dead', `${exchange}.dead`, '');
        for (const [queue, keys] of bindings) {
          await channel.assertQueue(queue, { durable: true, deadLetterExchange: `${exchange}.dead` });
          for (const key of keys) await channel.bindQueue(queue, exchange, key);
        }
        if (this.queue) {
          await channel.prefetch(1);
          await channel.consume(this.queue, message => {
            if (!message) { connection.close().catch(() => {}); return; }
            void this.consume(channel, message);
          }, { noAck: false });
        }
        this.ready = true;
        log('RabbitMQ connected', { queue: this.queue || null });
        if (this.stopped) await connection.close();
        await closed;
      } catch (error) {
        log('RabbitMQ reconnect scheduled', { error: error.message }, 'warn');
        if (connection) await connection.close().catch(() => {});
      } finally { this.ready = false; }
      if (!this.stopped) await delay(2000);
    }
  }

  async consume(channel, message) {
    let event;
    try {
      event = JSON.parse(message.content.toString());
      if (event === null || typeof event !== 'object' || Array.isArray(event)) throw new SyntaxError('Event envelope must be a JSON object');
      const outcome = await withEventContext(event, async () => {
        log('Event received', { eventType: event.eventType, eventId: event.eventId, transactionId: event.data?.transactionId, queue: this.queue });
        const result = await this.handler(event);
        log('Event processed', { eventType: event.eventType, eventId: event.eventId, transactionId: event.data?.transactionId, queue: this.queue });
        return result;
      });
      if (outcome === deadLetter) {
        channel.nack(message, false, false);
        log('Consumer failure moved to dead letter queue', { eventId: event.eventId, eventType: event.eventType, queue: this.queue });
      } else channel.ack(message);
    } catch (error) {
      const invalid = error instanceof SyntaxError || error.status === 400;
      log(invalid ? 'Invalid event moved to dead letter queue' : 'Event processing failed; will retry',
        { eventId: event?.eventId, error: error.message }, 'error');
      if (!invalid) await delay(1000);
      try { channel.nack(message, false, !invalid); } catch {  }
    }
  }

  async publish(key, event) {
    if (!this.ready) throw new Error('RabbitMQ is not ready');
    const channel = this.channel;
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Publisher confirm timeout'));
        this.connection?.close().catch(() => {});
      }, 5000);
      try {
        channel.publish(exchange, key, Buffer.from(JSON.stringify(event)), {
          persistent: true, contentType: 'application/json', messageId: event.eventId, type: event.eventType,
          headers: event.diagnostics?.traceparent ? { traceparent: event.diagnostics.traceparent } : {}
        }, error => { clearTimeout(timeout); error ? reject(error) : resolve(); });
      } catch (error) { clearTimeout(timeout); reject(error); }
    });
  }

  async stop() {
    this.stopped = true;
    if (this.connection) await this.connection.close().catch(() => {});
    await this.loop;
  }
}
