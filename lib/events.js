const { getDb } = require('../db');
const logger = require('./logger');

/**
 * Log every state transition and key action to the events table.
 * payload_json is a stringified object for full auditability.
 */
function logEvent(leadId, type, payload = {}) {
  const db = getDb();
  const payloadJson = JSON.stringify(payload);
  db.prepare(
    'INSERT INTO events (lead_id, type, payload_json) VALUES (?, ?, ?)'
  ).run(leadId, type, payloadJson);
  logger.info('event', { lead_id: leadId, type, payload });
}

module.exports = { logEvent };
