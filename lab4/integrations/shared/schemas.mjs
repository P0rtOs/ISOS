import { z } from 'zod';

export const userIdSchema = z.string().uuid();
export const monthSchema = z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/);
export const dateSchema = z.string().regex(/^(?!0000)\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, 'Invalid calendar date');
export const moneySchema = z.string().regex(/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/).refine(value => toMinor(value) > 0n, 'Amount must be positive');

/** Exact decimal helper; financial values are never converted through Number. */
export function toMinor(value) {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

export const financialSchema = z.object({
  userId: userIdSchema,
  type: z.enum(['expense', 'income']),
  amount: moneySchema,
  currency: z.literal('UAH'),
  categoryId: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  date: dateSchema,
  description: z.string().max(500)
}).strict();

export const toolSchemas = {
  get_user: z.object({ userId: userIdSchema }).strict(),
  list_transactions: z.object({ userId: userIdSchema, month: monthSchema }).strict(),
  create_transaction: financialSchema.extend({ approvalId: z.string().uuid() }).strict(),
  get_budget: z.object({ userId: userIdSchema, month: monthSchema }).strict(),
  get_analytics: z.object({ userId: userIdSchema, month: monthSchema }).strict(),
  get_notifications: z.object({ userId: userIdSchema, month: monthSchema }).strict()
};

export const approvalSchema = z.object({ transaction: financialSchema }).strict();
export const chatSchema = z.object({
  message: z.string().min(1).max(6000),
  approvalId: z.string().uuid().optional()
}).strict();
