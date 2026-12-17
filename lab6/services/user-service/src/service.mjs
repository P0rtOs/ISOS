import * as v from '../../../shared/validation.mjs';
import * as repository from './repository.mjs';

export async function create(pool, input, identity) {
  v.fields(input, ['name', 'email']);
  const name = v.text(input.name, 'name', 120);
  const email = v.text(input.email, 'email', 254).toLowerCase();
  v.requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'Invalid email');
  return repository.create(pool, name, email, identity);
}
export async function find(pool, id) {
  const user = await repository.find(pool, v.uuid(id));
  if (!user) throw new v.HttpError(404, 'User not found');
  return user;
}
