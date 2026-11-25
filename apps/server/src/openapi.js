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
  IMPORT_COLUMNS,
  PRODUCT_IMAGE_TYPES,
  createLineSchema,
  createMachineSchema,
  createProductSchema,
  importQuerySchema,
  importReportSchema,
  lineListQuerySchema,
  lineSchema,
  lineSummarySchema,
  machineListQuerySchema,
  machineSchema,
  productListQuerySchema,
  productSchema,
  saveLineSchema,
  updateMachineSchema,
  updateProductSchema,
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
    Line: schema(lineSchema),
    LineSummary: schema(lineSummarySchema),
    Machine: schema(machineSchema),
    Product: schema(productSchema),
    ImportReport: schema(importReportSchema),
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
const obj = (key, name) => ({ type: 'object', properties: { [key]: ref(name) } });
const lineVersion = {
  type: 'object',
  properties: { id: { type: 'string' }, version: { type: 'integer' } },
};
const binaryImage = Object.fromEntries(
  PRODUCT_IMAGE_TYPES.map((t) => [t, { schema: { type: 'string', format: 'binary' } }]),
);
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

  // ---- lines ----
  '/lines': {
    get: {
      tags: ['Lines'],
      summary: 'List lines with their machines in flow order and the last editor',
      description: 'Plant-scoped. q searches the name.',
      security: bearer,
      parameters: queryParams(lineListQuerySchema),
      responses: {
        200: ok('A page of lines', listOf('LineSummary')),
        400: err('Bad query'),
        ...common,
      },
    },
    post: {
      tags: ['Lines'],
      summary: 'Create an empty line (version 1)',
      description: `${perm('designLines')} Admins may pass plantId.`,
      security: bearer,
      requestBody: body(createLineSchema),
      responses: {
        201: ok('Created', obj('line', 'Line')),
        ...common,
        409: err('A line with this name exists in the plant'),
      },
    },
  },
  '/lines/{id}': {
    get: {
      tags: ['Lines'],
      summary: 'Get a line with layout, buffers and machines',
      security: bearer,
      parameters: [pathParam('id', 'Line id')],
      responses: {
        200: ok('Line', obj('line', 'Line')),
        ...common,
        404: err('Not found or not in your plant'),
      },
    },
    put: {
      tags: ['Lines'],
      summary: 'Save the whole design (Line Designer autosave)',
      description:
        `${perm('designLines')} Optimistic concurrency: send the \`version\` you loaded. ` +
        'On success the version is incremented. If the line changed since, nothing is saved ' +
        'and the 409 carries the current line in `error.details.current`. Machines are created, ' +
        'updated and deleted to match `machines` (node id = machine id). A node feeds at most ' +
        'one next step and connections may not loop.',
      security: bearer,
      parameters: [pathParam('id', 'Line id')],
      requestBody: body(saveLineSchema),
      responses: {
        200: ok('Saved', obj('line', 'Line')),
        400: err('Invalid design (details list each problem with its path)'),
        ...common,
        404: err('Not found'),
        409: err('Stale version (details.current is the current line) or duplicate name'),
      },
    },
    delete: {
      tags: ['Lines'],
      summary: 'Delete a line and its machines',
      description: perm('designLines'),
      security: bearer,
      parameters: [pathParam('id', 'Line id')],
      responses: { 204: ok('Deleted'), ...common, 404: err('Not found') },
    },
  },
  '/lines/{id}/import': {
    post: {
      tags: ['Lines'],
      summary: 'Import machines from CSV: validate, then commit',
      description:
        `${perm('designLines')} Body is the CSV as \`text/csv\`. Columns: ` +
        `${IMPORT_COLUMNS.map((c) => `\`${c}\``).join(', ')} (code and type required; empty ` +
        'cells use the type defaults; cycle_time is seconds, like `normal(2.5, 0.3)` or `1.2`). ' +
        '`mode=validate` (default) returns a per-row report and writes nothing. ' +
        '`mode=commit&version=N` saves only when every row is valid: existing codes are updated, ' +
        'new codes are added and chained after the end of the flow.',
      security: bearer,
      parameters: [pathParam('id', 'Line id'), ...queryParams(importQuerySchema)],
      requestBody: {
        required: true,
        content: {
          'text/csv': {
            schema: { type: 'string' },
            example: `${IMPORT_COLUMNS.join(',')}\nM01,Rinser,rinser,60,"normal(1, 0.1)",900,15,10,30,0.5`,
          },
        },
      },
      responses: {
        200: ok('Report (and on commit the saved line)', {
          type: 'object',
          properties: { report: ref('ImportReport'), line: ref('Line') },
        }),
        400: err('Bad header, empty file, or (commit) rows with errors: details is the report'),
        ...common,
        404: err('Line not found'),
        409: err('Stale version on commit'),
        415: err('Body is not text/csv'),
      },
    },
  },

  // ---- machines ----
  '/machines': {
    get: {
      tags: ['Machines'],
      summary: 'List machines',
      description: 'Plant-scoped. Filter by lineId and type; q searches code and name.',
      security: bearer,
      parameters: queryParams(machineListQuerySchema),
      responses: {
        200: ok('A page of machines', listOf('Machine')),
        400: err('Bad query'),
        ...common,
      },
    },
    post: {
      tags: ['Machines'],
      summary: 'Add a machine to a line',
      description:
        `${perm('designLines')} Placed at x/y, or right of everything; code defaults to the ` +
        'next free M-number. Increments the line version.',
      security: bearer,
      requestBody: body(createMachineSchema),
      responses: {
        201: ok('Created', {
          type: 'object',
          properties: { machine: ref('Machine'), line: lineVersion },
        }),
        400: err('Validation error, e.g. duplicate code'),
        ...common,
        404: err('Line not found'),
      },
    },
  },
  '/machines/{id}': {
    get: {
      tags: ['Machines'],
      summary: 'Get a machine',
      security: bearer,
      parameters: [pathParam('id', 'Machine id')],
      responses: {
        200: ok('Machine', obj('machine', 'Machine')),
        ...common,
        404: err('Not found'),
      },
    },
    patch: {
      tags: ['Machines'],
      summary: 'Edit machine parameters',
      description: `${perm('designLines')} Increments the line version.`,
      security: bearer,
      parameters: [pathParam('id', 'Machine id')],
      requestBody: body(updateMachineSchema),
      responses: {
        200: ok('Updated', {
          type: 'object',
          properties: { machine: ref('Machine'), line: lineVersion },
        }),
        400: err('Validation error'),
        ...common,
        404: err('Not found'),
      },
    },
    delete: {
      tags: ['Machines'],
      summary: 'Remove a machine from its line',
      description: `${perm('designLines')} Its neighbours are reconnected. Increments the line version.`,
      security: bearer,
      parameters: [pathParam('id', 'Machine id')],
      responses: {
        200: ok('Removed', { type: 'object', properties: { line: lineVersion } }),
        ...common,
        404: err('Not found'),
      },
    },
  },

  // ---- products ----
  '/products': {
    get: {
      tags: ['Products'],
      summary: 'List products',
      description: 'Plant-scoped. Filter by type and container; q searches name and SKU.',
      security: bearer,
      parameters: queryParams(productListQuerySchema),
      responses: {
        200: ok('A page of products', listOf('Product')),
        400: err('Bad query'),
        ...common,
      },
    },
    post: {
      tags: ['Products'],
      summary: 'Create a liquid, solid or powder product',
      description:
        `${perm('designLines')} The body is discriminated by \`type\`: each type has its own ` +
        'containers, fill fields and QC limits. Price is integer paise (₹1 = 100 paise).',
      security: bearer,
      requestBody: body(createProductSchema),
      responses: {
        201: ok('Created', obj('product', 'Product')),
        400: err('Validation error'),
        ...common,
        409: err('SKU taken in this plant'),
      },
    },
  },
  '/products/{id}': {
    get: {
      tags: ['Products'],
      summary: 'Get a product',
      security: bearer,
      parameters: [pathParam('id', 'Product id')],
      responses: {
        200: ok('Product', obj('product', 'Product')),
        ...common,
        404: err('Not found'),
      },
    },
    put: {
      tags: ['Products'],
      summary: 'Replace the fields of a product (the type cannot change)',
      description: perm('designLines'),
      security: bearer,
      parameters: [pathParam('id', 'Product id')],
      requestBody: body(updateProductSchema),
      responses: {
        200: ok('Updated', obj('product', 'Product')),
        400: err('Validation error or type change'),
        ...common,
        404: err('Not found'),
        409: err('SKU taken'),
      },
    },
    delete: {
      tags: ['Products'],
      summary: 'Delete a product and its image',
      description: perm('designLines'),
      security: bearer,
      parameters: [pathParam('id', 'Product id')],
      responses: { 204: ok('Deleted'), ...common, 404: err('Not found') },
    },
  },
  '/products/{id}/image': {
    get: {
      tags: ['Products'],
      summary: 'Download the product image (stored in GridFS)',
      description: 'Sends an ETag; a matching If-None-Match returns 304.',
      security: bearer,
      parameters: [pathParam('id', 'Product id')],
      responses: {
        200: { description: 'The image', content: binaryImage },
        304: ok('Not modified'),
        ...common,
        404: err('No such product, or it has no image'),
      },
    },
    put: {
      tags: ['Products'],
      summary: 'Upload or replace the product image',
      description:
        `${perm('designLines')} Raw request body: PNG, JPEG or WebP, at most 2 MB. ` +
        'The bytes must match the Content-Type.',
      security: bearer,
      parameters: [pathParam('id', 'Product id')],
      requestBody: { required: true, content: binaryImage },
      responses: {
        200: ok('Uploaded', obj('product', 'Product')),
        400: err('Bytes do not match the content type'),
        ...common,
        404: err('Not found'),
        413: err('Larger than 2 MB'),
        415: err('Not PNG, JPEG or WebP'),
      },
    },
    delete: {
      tags: ['Products'],
      summary: 'Remove the product image',
      description: perm('designLines'),
      security: bearer,
      parameters: [pathParam('id', 'Product id')],
      responses: {
        200: ok('Removed', obj('product', 'Product')),
        ...common,
        404: err('Not found'),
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
    tags: [
      { name: 'Auth' },
      { name: 'Users' },
      { name: 'Plants' },
      { name: 'Lines' },
      { name: 'Machines' },
      { name: 'Products' },
      { name: 'Platform' },
    ],
    paths,
    components,
  };
}
