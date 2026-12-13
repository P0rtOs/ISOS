import { createIdentity } from '../../tests/security/fixtures.mjs';

// common.ps1 captures this private JSON pipe in memory because it contains an access token.
const identity = await createIdentity({ name: 'PowerShell demo user' });
process.stdout.write(JSON.stringify({ profile: identity.profile, accessToken: identity.tokens.access_token }));
