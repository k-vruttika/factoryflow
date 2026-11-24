import { z } from 'zod';
import {
  acceptInviteSchema,
  authResponseSchema,
  createPlantSchema,
  errorResponseSchema,
  forgotPasswordSchema,
  healthResponseSchema,
  inviteInfoSchema,
  inviteSchema,
  loginSchema,
  plantListQuerySchema,
  plantSchema,
  resetPasswordSchema,
  sessionSchema,
  updateMeSchema,
  updatePlantSchema,
  updateUserSchema,
  userListQuerySchema,
  userSchema,
} from '@factoryflow/shared';
import { REFRESH_COOKIE } from './services/sessions.js';

/** OpenAPI 3.1 uses JSON Schema 2020-12, which is what Zod emits. */
function schema(zodSchema, io = 'output') {
  const json = z.toJSONSchema(zodSchema, { io, unrepresentable: 'any' });
  delete json.$schema;
  return json;
}

const components = {
  schemas: {
    Error: schema(errorResponseSchema),
    User: schema(userSchema),
    Plant: schema(plantSchema),
    Session: schema(sessionSchema),
    AuthResponse: schema(authResponseSchema),
    InviteInfo: schema(inviteInfoSchema),
    Health: schema(healthResponseSchema),
  },
  securitySchemes: {
    bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    refreshCookie: { type: 'apiKey', in: 'cookie', name: REFRESH_COOKIE },
  },
};

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (s) => ({ content: { 'application/json': { schema: s } } });
const ok = (description, s) => (s ? { description, ...json(s) } : { description });
const err = (description) => ({ description, ...json(ref('Error')) });

/** The list envelope from listResponseSchema, with the item as a component $ref. */
const listOf = (name) => ({
  type: 'object',
  properties: {
    data: { type: 'array', items: ref(name) },
    nextCursor: { type: ['string', 'null'] },
  },
  required: ['data', 'nextCursor'],
});

/** Query parameters from a Zod object schema. */
function queryParams(zodObject) {
  const json = schema(zodObject, 'input');
  const required = new Set(json.required ?? []);
  return Object.entries(json.properties).map(([name, s]) => ({
    name,
    in: 'query',
    required: required.has(name),
    schema: s,
  }));
}
const pathParam = (name, description) => ({
  name,
  in: 'path',
  required: true,
  description,
  schema: { type: 'string' },
});
const body = (zodSchema) => ({ required: true, ...json(schema(zodSchema, 'input')) });

const bearer = [{ bearer: [] }];
const common = {
  401: err('Not signed in, or the session ended'),
  403: err('Role lacks the permission'),
  429: err('Rate limited'),
};
const perm = (p) => `Requires permission \`${p}\` (SYNOPSIS 6.1).`;

const paths = {
  '/health': {
    get: {
      tags: ['Platform'],
      summary: 'API and database health',
      security: [],
      responses: { 200: ok('Healthy', ref('Health')), 503: ok('Degraded', ref('Health')) },
    },
  },

  // ---- auth ----
  '/auth/login': {
    post: {
      tags: ['Auth'],
      summary: 'Sign in with email and password',
      description: `Sets the rotating refresh token in the httpOnly \`${REFRESH_COOKIE}\` cookie.`,
      security: [],
      requestBody: body(loginSchema),
      responses: {
        200: ok('Signed in', ref('AuthResponse')),
        400: err('Validation error'),
        401: err('INVALID_CREDENTIALS'),
        403: err('Account deactivated'),
        429: common[429],
      },
    },
  },
  '/auth/refresh': {
    post: {
      tags: ['Auth'],
      summary: 'Rotate the refresh token and get a new access token',
      description:
        'Each refresh token works once. Presenting a rotated token again is treated as theft: ' +
        'the whole session (token family) is revoked and TOKEN_REUSED is returned.',
      security: [{ refreshCookie: [] }],
      responses: {
        200: ok('New access token; cookie rotated', ref('AuthResponse')),
        401: err('No, expired or reused refresh token (TOKEN_REUSED)'),
        429: common[429],
      },
    },
  },
  '/auth/logout': {
    post: {
      tags: ['Auth'],
      summary: 'End the current session',
      security: [{ refreshCookie: [] }],
      responses: { 204: ok('Signed out; cookie cleared') },
    },
  },
  '/auth/me': {
    get: {
      tags: ['Auth'],
      summary: 'The signed-in user',
      security: bearer,
      responses: {
        200: ok('Current user', { type: 'object', properties: { user: ref('User') } }),
        401: common[401],
      },
    },
    patch: {
      tags: ['Auth'],
      summary: 'Update your own name or theme preference',
      security: bearer,
      requestBody: body(updateMeSchema),
      responses: {
        200: ok('Updated', { type: 'object', properties: { user: ref('User') } }),
        400: err('Validation error'),
        401: common[401],
      },
    },
  },
  '/auth/sessions': {
    get: {
      tags: ['Auth'],
      summary: 'Your active sessions',
      security: bearer,
      responses: {
        200: ok('Sessions, most recently used first', {
          type: 'object',
          properties: { data: { type: 'array', items: ref('Session') } },
        }),
        401: common[401],
      },
    },
    delete: {
      tags: ['Auth'],
      summary: 'Sign out every other session',
      security: bearer,
      responses: { 204: ok('Other sessions revoked'), 401: common[401] },
    },
  },
  '/auth/sessions/{id}': {
    delete: {
      tags: ['Auth'],
      summary: 'Remote logout: revoke one of your sessions',
      security: bearer,
      parameters: [pathParam('id', 'Session id (refresh-token family)')],
      responses: { 204: ok('Revoked'), 401: common[401], 404: err('Not one of your sessions') },
    },
  },
  '/auth/invite': {
    post: {
      tags: ['Auth'],
      summary: 'Invite a user by email',
      description: `${perm('manageUsers')} Re-inviting a pending user replaces the old link.`,
      security: bearer,
      requestBody: body(inviteSchema),
      responses: {
        201: ok('Invited', {
          type: 'object',
          properties: {
            user: ref('User'),
            emailSent: { type: 'boolean' },
            expiresAt: { type: 'string', format: 'date-time' },
          },
        }),
        ...common,
        404: err('Plant not found'),
        409: err('A user with this email already exists'),
      },
    },
  },
  '/auth/invites/{token}': {
    get: {
      tags: ['Auth'],
      summary: 'Look up an invite link before accepting it',
      security: [],
      parameters: [pathParam('token', 'Token from the invite link')],
      responses: {
        200: ok('Invite details', ref('InviteInfo')),
        400: err('INVALID_TOKEN'),
        429: common[429],
      },
    },
  },
  '/auth/accept-invite': {
    post: {
      tags: ['Auth'],
      summary: 'Accept an invite, set a password and sign in',
      security: [],
      requestBody: body(acceptInviteSchema),
      responses: {
        201: ok('Account active and signed in', ref('AuthResponse')),
        400: err('Validation error or INVALID_TOKEN'),
        429: common[429],
      },
    },
  },
  '/auth/forgot-password': {
    post: {
      tags: ['Auth'],
      summary: 'Email a password reset link',
      description: 'Always 202, so the response does not reveal whether the email exists.',
      security: [],
      requestBody: body(forgotPasswordSchema),
      responses: { 202: ok('Accepted'), 400: err('Validation error'), 429: common[429] },
    },
  },
  '/auth/reset-password': {
    post: {
      tags: ['Auth'],
      summary: 'Set a new password with a reset token',
      description: 'The token works once. Every session of the user is signed out.',
      security: [],
      requestBody: body(resetPasswordSchema),
      responses: {
        204: ok('Password changed'),
        400: err('Validation error or INVALID_TOKEN'),
        429: common[429],
      },
    },
  },

  // ---- users ----
  '/users': {
    get: {
      tags: ['Users'],
      summary: 'List users',
      description: `${perm('manageUsers')} Cursor pagination; q searches name and email.`,
      security: bearer,
      parameters: queryParams(userListQuerySchema),
      responses: { 200: ok('A page of users', listOf('User')), 400: err('Bad query'), ...common },
    },
  },
  '/users/{id}': {
    get: {
      tags: ['Users'],
      summary: 'Get a user',
      description: perm('manageUsers'),
      security: bearer,
      parameters: [pathParam('id', 'User id')],
      responses: {
        200: ok('User', { type: 'object', properties: { user: ref('User') } }),
        ...common,
        404: err('Not found'),
      },
    },
    patch: {
      tags: ['Users'],
      summary: 'Change name, role, plant or status',
      description: `${perm('manageUsers')} Writes an audit entry. Deactivating revokes all sessions.`,
      security: bearer,
      parameters: [pathParam('id', 'User id')],
      requestBody: body(updateUserSchema),
      responses: {
        200: ok('Updated', { type: 'object', properties: { user: ref('User') } }),
        ...common,
        404: err('Not found'),
        409: err('Cannot change your own role/status, or reactivate a pending invite'),
      },
    },
    delete: {
      tags: ['Users'],
      summary: 'Deactivate a user (soft delete)',
      description: perm('manageUsers'),
      security: bearer,
      parameters: [pathParam('id', 'User id')],
      responses: {
        200: ok('Deactivated', { type: 'object', properties: { user: ref('User') } }),
        ...common,
        404: err('Not found'),
        409: err('Cannot deactivate yourself'),
      },
    },
  },

  // ---- plants ----
  '/plants': {
    get: {
      tags: ['Plants'],
      summary: 'List plants',
      description: 'Admins see all plants; everyone else sees only their own.',
      security: bearer,
      parameters: queryParams(plantListQuerySchema),
      responses: { 200: ok('A page of plants', listOf('Plant')), ...common },
    },
    post: {
      tags: ['Plants'],
      summary: 'Create a plant',
      description: perm('manageUsers'),
      security: bearer,
      requestBody: body(createPlantSchema),
      responses: {
        201: ok('Created', { type: 'object', properties: { plant: ref('Plant') } }),
        ...common,
        409: err('Name or code taken'),
      },
    },
  },
  '/plants/{id}': {
    get: {
      tags: ['Plants'],
      summary: 'Get a plant',
      description: 'Another plant than your own returns 404.',
      security: bearer,
      parameters: [pathParam('id', 'Plant id')],
      responses: {
        200: ok('Plant', { type: 'object', properties: { plant: ref('Plant') } }),
        ...common,
        404: err('Not found or not in your plant'),
      },
    },
    patch: {
      tags: ['Plants'],
      summary: 'Update a plant',
      description: perm('manageUsers'),
      security: bearer,
      parameters: [pathParam('id', 'Plant id')],
      requestBody: body(updatePlantSchema),
      responses: {
        200: ok('Updated', { type: 'object', properties: { plant: ref('Plant') } }),
        ...common,
        404: err('Not found'),
        409: err('Name or code taken'),
      },
    },
    delete: {
      tags: ['Plants'],
      summary: 'Delete a plant with no users',
      description: perm('manageUsers'),
      security: bearer,
      parameters: [pathParam('id', 'Plant id')],
      responses: {
        204: ok('Deleted'),
        ...common,
        404: err('Not found'),
        409: err('Plant still has users'),
      },
    },
  },

  // ---- docs ----
  '/openapi.json': {
    get: {
      tags: ['Platform'],
      summary: 'This OpenAPI document',
      security: [],
      responses: { 200: ok('OpenAPI 3.1 JSON') },
    },
  },
};

export function buildOpenApiSpec({ version }) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'FactoryFlow API',
      version,
      description:
        'Errors always use `{ error: { code, message, details } }`. ' +
        'Lists use cursor pagination: pass `nextCursor` back as `?cursor=`.',
    },
    servers: [{ url: '/api/v1' }],
    security: bearer,
    tags: [{ name: 'Auth' }, { name: 'Users' }, { name: 'Plants' }, { name: 'Platform' }],
    paths,
    components,
  };
}
