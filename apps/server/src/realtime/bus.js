import { EventEmitter } from 'node:events';
import { roomOf } from '@factoryflow/shared';

/**
 * In-process event bus between the services (job runner, routes) and the Socket.IO layer.
 * Services publish without knowing whether sockets are attached (tests, API-only instances),
 * and tests can listen on the bus directly.
 *
 * A message is { rooms: string[], event, payload }. ALL_PLANTS is the room of cross-plant users
 * (admins), who get every plant's events.
 */
export const ALL_PLANTS = 'plants:all';

export const bus = new EventEmitter();
bus.setMaxListeners(50);

export function publish(rooms, event, payload) {
  bus.emit('message', { rooms, event, payload });
}

/** Rooms of everyone who can see a plant's data. */
export const plantRooms = (plantId) => [roomOf.plant(String(plantId)), ALL_PLANTS];

/** Publish to the plant of a document (a run, a shift). */
export const publishToPlant = (plantId, event, payload) =>
  publish(plantRooms(plantId), event, payload);

/** Publish to the watchers of a line. */
export const publishToLine = (lineId, event, payload) =>
  publish([roomOf.line(String(lineId))], event, payload);
