import { oidcTransport } from './auth.mjs';
import { HttpError } from './validation.mjs';

let cached; let pending;
/** Client credentials is used only for Transaction -> User, never for browser login. */
export async function transactionServiceToken() {
  if (cached && cached.until > Date.now()) return cached.token;
  pending ??= (async () => {
    const issuer = process.env.OIDC_ISSUER;
    const response = await oidcTransport(issuer)(`${issuer}/protocol/openid-connect/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'budgetflow-transaction',
        client_secret: process.env.TRANSACTION_OIDC_SECRET, scope: 'internal:users:read' })
    });
    if (!response.ok) throw new HttpError(503, 'Service authentication unavailable');
    const body = await response.json();
    cached = { token: body.access_token, until: Date.now() + (body.expires_in - 5) * 1000 };
    return cached.token;
  })().finally(() => { pending = undefined; });
  return pending;
}
