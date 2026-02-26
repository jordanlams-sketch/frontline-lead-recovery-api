/**
 * Auditable, structured logs for AI-only operation.
 * All state transitions and important actions are logged here.
 */
const LOG_LEVEL = process.env.LOG_LEVEL || 'info';
const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };

function levelNum(name) {
  return LEVELS[name] ?? 1;
}

function log(level, message, data = {}) {
  if (levelNum(level) < levelNum(LOG_LEVEL)) return;
  const entry = {
    ts: new Date().toISOString(),
    level,
    message,
    ...data,
  };
  console.log(JSON.stringify(entry));
}

module.exports = {
  debug: (msg, data) => log('debug', msg, data),
  info: (msg, data) => log('info', msg, data),
  warn: (msg, data) => log('warn', msg, data),
  error: (msg, data) => log('error', msg, data),
};
