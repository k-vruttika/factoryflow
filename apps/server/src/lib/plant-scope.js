import { ERROR_CODES, isCrossPlant } from '@factoryflow/shared';
import { AppError } from '../errors.js';

/**
 * The plant scope of a signed-in user. Every query on plant-owned data goes through it
 * (via Model.scoped(scope) from the plantScoped plugin), so a user from plant A can never
 * read or write plant B. Admins are cross-plant and may narrow to one plant explicitly.
 */
export function createPlantScope(user) {
  const all = isCrossPlant(user.role);
  const own = String(user.plantId);
  return Object.freeze({
    all,
    plantId: own,
    /** True when this scope may see documents of `plantId`. */
    canAccess: (plantId) => all || String(plantId) === own,
    /**
     * The Mongo clause that limits a query to the scope. `requested` is an optional plant the
     * caller asked for (?plantId=); asking for another plant outside your scope is a 403.
     */
    clause(field = 'plantId', requested) {
      if (requested && !all && String(requested) !== own) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN, 'You can only access your own plant');
      }
      if (requested) return { [field]: String(requested) };
      return all ? {} : { [field]: own };
    },
    /** The plantId a new document gets: your own plant, or (admins only) the one asked for. */
    assign(requested) {
      if (!requested) return own;
      if (!all && String(requested) !== own) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN, 'You can only access your own plant');
      }
      return String(requested);
    },
  });
}

const merge = (scopeClause, filter = {}) =>
  Object.keys(scopeClause).length === 0 ? filter : { $and: [scopeClause, filter] };

/**
 * Mongoose plugin. Adds Model.scoped(scope, { plantId }) returning query methods that always
 * carry the plant clause. `field` is the path holding the plant id (`_id` for plants itself).
 */
export function plantScoped(schema, { field = 'plantId' } = {}) {
  schema.statics.scoped = function scoped(scope, { plantId } = {}) {
    if (!scope?.clause) throw new Error('scoped() needs a plant scope (req.plantScope)');
    const clause = scope.clause(field, plantId);
    const model = this;
    const where = (filter) => merge(clause, filter);
    return {
      filter: where,
      find: (filter, projection, options) => model.find(where(filter), projection, options),
      findOne: (filter, projection, options) => model.findOne(where(filter), projection, options),
      findById: (id, projection, options) => model.findOne(where({ _id: id }), projection, options),
      countDocuments: (filter) => model.countDocuments(where(filter)),
      distinct: (field, filter) => model.distinct(field, where(filter)),
      exists: (filter) => model.exists(where(filter)),
      findOneAndUpdate: (filter, update, options) =>
        model.findOneAndUpdate(where(filter), update, options),
      updateMany: (filter, update, options) => model.updateMany(where(filter), update, options),
      deleteOne: (filter, options) => model.deleteOne(where(filter), options),
    };
  };
}
