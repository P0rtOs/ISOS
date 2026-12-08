import { api, dockerNode, eventually } from '../helpers.mjs';

export async function startSaga(userId, failureMode = 'none', extra = {}) {
  return (await api('POST', '/api/transactions/sagas', {
    userId, type: 'expense', amount: '850.00', currency: 'UAH', categoryId: 'food',
    date: '2026-10-27', failureMode, ...extra
  }, 202)).body;
}

export async function getSaga(sagaId) {
  return (await api('GET', `/api/transactions/sagas/${sagaId}`)).body;
}

export async function waitSaga(sagaId, status, timeout = 45000) {
  return eventually(() => getSaga(sagaId), row => row.status === status, timeout);
}

export function query(service, sql, params = []) {
  return dockerNode(service, `
import {readFileSync} from 'node:fs';import pg from 'pg';
const {sql,params}=JSON.parse(readFileSync(0,'utf8'));const pool=new pg.Pool();
try{const result=await pool.query(sql,params);console.log(JSON.stringify(result.rows));}finally{await pool.end();}
`, { sql, params });
}

export function publish(events) {
  return dockerNode('transaction-service', `
import {readFileSync} from 'node:fs';import amqp from 'amqplib';
const {events}=JSON.parse(readFileSync(0,'utf8'));
const c=await amqp.connect({hostname:process.env.RABBITMQ_HOST,username:process.env.RABBITMQ_USER,password:process.env.RABBITMQ_PASSWORD});
try{const ch=await c.createConfirmChannel();for(const {event,routing_key} of events)ch.publish('budgetflow.events',routing_key,Buffer.from(JSON.stringify(event)),{persistent:true,contentType:'application/json',messageId:event.eventId});
await ch.waitForConfirms();console.log(JSON.stringify({published:events.length}));}finally{await c.close();}
`, { events });
}

export function deadLettersFor(eventId) {
  return dockerNode('transaction-service', `
import {readFileSync} from 'node:fs';import amqp from 'amqplib';const {eventId}=JSON.parse(readFileSync(0,'utf8'));
const c=await amqp.connect({hostname:process.env.RABBITMQ_HOST,username:process.env.RABBITMQ_USER,password:process.env.RABBITMQ_PASSWORD});
try{const ch=await c.createChannel();const found=[];
for(let i=0;i<1000;i++){const msg=await ch.get('budgetflow.dead',{noAck:false});if(!msg)break;
let event;try{event=JSON.parse(msg.content.toString());}catch{continue;}
if(event?.eventId===eventId)found.push({event,death:msg.properties.headers['x-death']});}
console.log(JSON.stringify(found));}finally{await c.close();}
`, { eventId });
}
