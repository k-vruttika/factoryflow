/**
 * Parse params, query and body with shared Zod schemas. Parsed values land on req.valid
 * (Express 5 makes req.query read-only). A ZodError becomes a 400 in the error handler.
 */
export function validate({ params, query, body } = {}) {
  return function validateMiddleware(req, _res, next) {
    req.valid = {
      params: params ? params.parse(req.params ?? {}) : req.params,
      query: query ? query.parse(req.query ?? {}) : req.query,
      body: body ? body.parse(req.body ?? {}) : req.body,
    };
    next();
  };
}
