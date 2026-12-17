import { createIdentity } from '../../tests/security/fixtures.mjs';
const identity = await createIdentity({ name: 'PowerShell demo user' });
process.stdout.write(JSON.stringify({ profile: identity.profile, accessToken: identity.tokens.access_token }));
