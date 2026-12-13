/** Reproducible realm imports. Passwords and client secrets are supplied only by setup. */
export const readScopes = ['users:read', 'transactions:read', 'budgets:read', 'analytics:read', 'notifications:read'];
export const writeScopes = ['transactions:write', 'budgets:write', 'categories:write'];
export const browserScopes = ['openid', 'profile', 'email', ...readScopes, ...writeScopes].join(' ');

function scope(name, protocolMappers = []) {
  return { name, protocol: 'openid-connect', attributes: { 'include.in.token.scope': 'true', 'display.on.consent.screen': 'true' }, protocolMappers };
}
function mapper(name, protocolMapper, config) { return { name, protocol: 'openid-connect', protocolMapper, config }; }
const profile = scope('profile', [mapper('name', 'oidc-full-name-mapper', { 'claim.name': 'name', 'id.token.claim': 'true', 'access.token.claim': 'true', 'userinfo.token.claim': 'true' }),
  ...[['username', 'preferred_username'], ['firstName', 'given_name'], ['lastName', 'family_name']].map(([attribute, claim]) =>
    mapper(claim, 'oidc-usermodel-property-mapper', { 'user.attribute': attribute, 'claim.name': claim, 'jsonType.label': 'String',
      'id.token.claim': 'true', 'access.token.claim': 'true', 'userinfo.token.claim': 'true' }))]);
const email = scope('email', [mapper('email', 'oidc-usermodel-property-mapper', { 'user.attribute': 'email', 'claim.name': 'email', 'jsonType.label': 'String', 'id.token.claim': 'true', 'access.token.claim': 'true', 'userinfo.token.claim': 'true' })]);
const audience = scope('api-audience', [mapper('budgetflow-api', 'oidc-audience-mapper', { 'included.custom.audience': 'budgetflow-api', 'access.token.claim': 'true', 'id.token.claim': 'false' })]);
const basic = scope('basic', [mapper('sub', 'oidc-sub-mapper', { 'access.token.claim': 'true', 'introspection.token.claim': 'true' })]);
basic.attributes['include.in.token.scope'] = 'false';
const adminApi = scope('kc-admin-api', [mapper('admin-api-audience', 'oidc-admin-api-audience-mapper', { 'access.token.claim': 'true', 'introspection.token.claim': 'true' })]);

function user(username, password, realmRoles = []) {
  return { username, enabled: true, emailVerified: true, firstName: username, lastName: 'BudgetFlow', email: `${username}@example.local`,
    realmRoles, credentials: [{ type: 'password', value: password, temporary: false }] };
}
function webClient(clientId, redirectUris, webOrigins, extra = {}) {
  return { clientId, enabled: true, protocol: 'openid-connect', publicClient: true, standardFlowEnabled: true,
    implicitFlowEnabled: false, directAccessGrantsEnabled: false, serviceAccountsEnabled: false,
    fullScopeAllowed: false, redirectUris, webOrigins,
    attributes: { 'pkce.code.challenge.method': 'S256', 'post.logout.redirect.uris': 'http://localhost:8482/*' }, ...extra };
}

export function buildRealms(env) {
  const main = {
    realm: 'budgetflow-lab5', enabled: true, sslRequired: 'none', registrationAllowed: false,
    accessTokenLifespan: 300, ssoSessionIdleTimeout: 1800, revokeRefreshToken: true,
    // Permission roles stay non-composite: expanding editor -> viewer would let
    // viewer intersect the write scope's expanded role set in Keycloak.
    roles: { realm: [{ name: 'viewer' }, { name: 'editor' },
      { name: 'catalog-admin' }, { name: 'internal-users-reader' },
      { name: 'default-roles-budgetflow-lab5', composite: true, composites: { realm: ['viewer'] } }] },
    defaultRoles: ['viewer'],
    clientScopes: [basic, profile, email, audience, adminApi, ...[...readScopes, ...writeScopes, 'internal:users:read'].map(name => scope(name))],
    scopeMappings: [
      ...readScopes.map(clientScope => ({ clientScope, roles: ['viewer', 'editor'] })),
      ...['transactions:write', 'budgets:write'].map(clientScope => ({ clientScope, roles: ['editor'] })),
      { clientScope: 'categories:write', roles: ['catalog-admin'] },
      { clientScope: 'internal:users:read', roles: ['internal-users-reader'] }
    ],
    clients: [
      webClient('budgetflow-web', ['http://localhost:8482/auth/callback'], ['http://localhost:8482'], {
        defaultClientScopes: ['basic', 'profile', 'email', 'api-audience', ...readScopes], optionalClientScopes: writeScopes
      }),
      { clientId: 'budgetflow-transaction', enabled: true, protocol: 'openid-connect', publicClient: false,
        standardFlowEnabled: false, implicitFlowEnabled: false, directAccessGrantsEnabled: false, serviceAccountsEnabled: true,
        fullScopeAllowed: false, secret: env.TRANSACTION_OIDC_SECRET,
        defaultClientScopes: ['basic', 'api-audience', 'internal:users:read'], optionalClientScopes: [] },
      { clientId: 'budgetflow-test-admin', enabled: true, protocol: 'openid-connect', publicClient: false,
        standardFlowEnabled: false, implicitFlowEnabled: false, directAccessGrantsEnabled: false, serviceAccountsEnabled: true,
        fullScopeAllowed: true, secret: env.TEST_ADMIN_OIDC_SECRET, defaultClientScopes: ['basic', 'kc-admin-api'], optionalClientScopes: [],
        protocolMappers: [mapper('admin-roles', 'oidc-usermodel-client-role-mapper', {
          'usermodel.clientRoleMapping.clientId': 'realm-management', 'claim.name': 'resource_access.realm-management.roles',
          'jsonType.label': 'String', multivalued: 'true', 'access.token.claim': 'true'
        })] }
    ],
    users: [user('viewer', env.VIEWER_PASSWORD, ['viewer']), user('editor', env.EDITOR_PASSWORD, ['editor']),
      { username: 'service-account-budgetflow-transaction', enabled: true, serviceAccountClientId: 'budgetflow-transaction', realmRoles: ['internal-users-reader'] },
      { username: 'service-account-budgetflow-test-admin', enabled: true, serviceAccountClientId: 'budgetflow-test-admin',
        clientRoles: { 'realm-management': ['manage-users', 'view-users', 'view-realm', 'manage-clients', 'view-clients', 'manage-realm'] } }
    ],
    identityProviders: [{ alias: 'local-oidc', displayName: 'Local training IdP', providerId: 'oidc', enabled: true,
      trustEmail: true, storeToken: false, firstBrokerLoginFlowAlias: 'first broker login',
      config: { clientId: 'budgetflow-broker', clientSecret: env.BROKER_OIDC_SECRET, clientAuthMethod: 'client_secret_post',
        authorizationUrl: 'http://localhost:8485/realms/training-idp/protocol/openid-connect/auth',
        tokenUrl: 'http://training-idp:8080/realms/training-idp/protocol/openid-connect/token',
        userInfoUrl: 'http://training-idp:8080/realms/training-idp/protocol/openid-connect/userinfo',
        jwksUrl: 'http://training-idp:8080/realms/training-idp/protocol/openid-connect/certs',
        issuer: 'http://localhost:8485/realms/training-idp', defaultScope: 'openid profile email',
        validateSignature: 'true', useJwksUrl: 'true', pkceEnabled: 'true', pkceMethod: 'S256', backchannelSupported: 'true' }
    }]
  };
  if (env.GITHUB_IDP_CLIENT_ID && env.GITHUB_IDP_CLIENT_SECRET) main.identityProviders.push({
    alias: 'github', providerId: 'github', enabled: true, trustEmail: false, storeToken: false,
    config: { clientId: env.GITHUB_IDP_CLIENT_ID, clientSecret: env.GITHUB_IDP_CLIENT_SECRET, defaultScope: 'read:user user:email' }
  });
  const training = { realm: 'training-idp', enabled: true, sslRequired: 'none', registrationAllowed: false,
    clientScopes: [basic, profile, email], users: [user('student', env.IDP_PASSWORD)],
    clients: [webClient('budgetflow-broker', ['http://localhost:8481/realms/budgetflow-lab5/broker/local-oidc/endpoint'], [], {
      publicClient: false, secret: env.BROKER_OIDC_SECRET, fullScopeAllowed: true, defaultClientScopes: ['basic', 'profile', 'email'], optionalClientScopes: []
    })] };
  return { main, training };
}
