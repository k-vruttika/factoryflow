import mongoose from 'mongoose';
import {
  ALERT_RULES,
  NOTIFICATION_TTL_DAYS,
  SOCKET_EVENTS,
  USER_STATUSES,
  roomOf,
} from '@factoryflow/shared';
import { Notification, User, toNotificationDto } from '../models/index.js';
import { publish } from '../realtime/bus.js';

/**
 * Real-time alerts and notifications (module 17). The rules in ALERT_RULES say who hears about
 * an event (roles in its plant, or the assignee), how urgent it is, and whether it is emailed.
 * Each recipient gets one stored notification, a live `notification:new` in their user room,
 * and for critical rules an email.
 *
 * The mailer and APP_URL are set once at start-up (configureNotifier); until then (tests that
 * do not care, scripts) notifications are stored and published but not emailed.
 */
let mailer = null;
let appUrl = '';
let log = null;

export function configureNotifier({ mailer: m, config, logger }) {
  mailer = m;
  appUrl = config?.APP_URL ?? '';
  log = logger ?? null;
}

const DAY = 86_400_000;

/** Unread notifications of a user by severity (aggregation), plus the total. */
export async function unreadCounts(userId) {
  const rows = await Notification.aggregate([
    { $match: { userId: new mongoose.Types.ObjectId(String(userId)), read: false } },
    { $group: { _id: '$severity', n: { $sum: 1 } } },
  ]);
  const bySeverity = Object.fromEntries(rows.map((r) => [r._id, r.n]));
  return {
    total: rows.reduce((a, r) => a + r.n, 0),
    info: bySeverity.info ?? 0,
    warning: bySeverity.warning ?? 0,
    critical: bySeverity.critical ?? 0,
  };
}

/**
 * Raise an alert. `event`: { type, plantId, title, body?, link?, assigneeId?, dedupeKey? }.
 * `dedupeKey` (per user) stops a repeat of the same alert, e.g. one low-stock alert per item
 * per day. Returns the notifications created.
 */
export async function notify(event) {
  const rule = ALERT_RULES[event.type];
  if (!rule) throw new Error(`No alert rule for ${event.type}`);
  const filter = { status: USER_STATUSES.ACTIVE };
  let users;
  if (rule.assignee) {
    if (!event.assigneeId) return [];
    users = await User.find({ ...filter, _id: event.assigneeId }, { name: 1, email: 1 }).lean();
  } else {
    users = await User.find(
      { ...filter, role: { $in: rule.roles }, plantId: event.plantId },
      { name: 1, email: 1 },
    ).lean();
  }
  if (users.length === 0) return [];

  const now = Date.now();
  const created = [];
  for (const u of users) {
    try {
      const n = await Notification.create({
        userId: u._id,
        plantId: event.plantId ?? null,
        type: event.type,
        severity: rule.severity,
        title: event.title,
        body: event.body ?? '',
        link: event.link ?? null,
        dedupeKey: event.dedupeKey ?? null,
        expireAt: new Date(now + NOTIFICATION_TTL_DAYS * DAY),
      });
      created.push({ n, user: u });
    } catch (err) {
      if (err?.code !== 11000) throw err; // a duplicate alert for this user: skip it
    }
  }

  for (const { n, user } of created) {
    publish([roomOf.user(String(user._id))], SOCKET_EVENTS.NOTIFICATION_NEW, {
      notification: toNotificationDto(n),
      unread: await unreadCounts(user._id),
    });
    if (rule.email && mailer && user.email) {
      try {
        await mailer.sendAlert({
          to: user.email,
          name: user.name,
          title: event.title,
          body: event.body ?? '',
          link: event.link ? `${appUrl}${event.link}` : null,
        });
        await Notification.updateOne({ _id: n._id }, { $set: { emailed: true } });
      } catch (err) {
        log?.warn({ err, notification: String(n._id) }, 'Could not email an alert');
      }
    }
  }
  return created.map((c) => c.n);
}

const pending = new Set();

/** Fire and forget: alerts must never break the action that raised them. */
export function notifySoon(event) {
  const p = notify(event)
    .catch((err) => log?.warn({ err, type: event.type }, 'Notification failed'))
    .finally(() => pending.delete(p));
  pending.add(p);
}

/** Wait for the notifications still being written (the seed, before it disconnects). */
export async function settleNotifications() {
  while (pending.size) await Promise.all([...pending]);
}
