require('dotenv').config();
const http = require('http');
const crypto = require('crypto');
const { getDb, init } = require('./db');
const { computeScore, getDecision } = require('./lib/scoring');
const { logEvent } = require('./lib/events');
const logger = require('./lib/logger');

const PORT = Number(process.env.PORT) || 3000;

// Ensure DB exists
init();

function parseJson(body) {
  try {
    return body ? JSON.parse(body) : {};
  } catch {
    return null;
  }
}

function send(res, statusCode, data) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function getRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// POST /intake — store lead + score fit
function handleIntake(req, res, body) {
  const data = parseJson(body);
  if (!data || typeof data.email !== 'string' || typeof data.name !== 'string') {
    send(res, 400, { error: 'Missing required fields: name, email' });
    return;
  }
  const name = String(data.name).trim();
  const company = String(data.company ?? '').trim();
  const email = String(data.email).trim().toLowerCase();
  const niche = String(data.niche ?? '').trim();

  const score = computeScore({ name, company, email, niche });
  const status = getDecision(score);

  const db = getDb();
  const run = db.prepare(
    `INSERT INTO leads (name, company, email, niche, score, status) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(name, company, email, niche, score, status);
  const leadId = run.lastInsertRowid;
  const row = db.prepare('SELECT created_at FROM leads WHERE id = ?').get(leadId);

  logEvent(leadId, 'lead_created', { name, company, email, niche, score, status });

  send(res, 201, {
    id: leadId,
    name,
    company,
    email,
    niche,
    score,
    status,
    created_at: row.created_at,
  });
}

// POST /score — returns fit score + decision only
function handleScore(req, res, body) {
  const data = parseJson(body);
  const name = String(data?.name ?? '').trim();
  const company = String(data?.company ?? '').trim();
  const email = String(data?.email ?? '').trim().toLowerCase();
  const niche = String(data?.niche ?? '').trim();

  const score = computeScore({ name, company, email, niche });
  const decision = getDecision(score);

  send(res, 200, { score, decision });
}

// Stripe webhook signature verification (HMAC SHA256)
function verifyStripeSignature(payload, signature, secret) {
  if (!secret || !signature) return false;
  const parts = signature.split(',').reduce((acc, part) => {
    const [k, v] = part.split('=');
    if (k && v) acc[k] = v;
    return acc;
  }, {});
  const t = parts.t;
  const v1 = parts.v1;
  if (!t || !v1) return false;
  const signed = `${t}.${payload.toString('utf8')}`;
  const expected = crypto.createHmac('sha256', secret).update(signed).digest('hex');
  const a = Buffer.from(v1, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// POST /webhook/stripe — payment success -> mark paid + trigger kickoff
function handleStripeWebhook(req, res, rawBody) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const sig = req.headers['stripe-signature'];
  if (!secret) {
    logger.warn('webhook', { error: 'STRIPE_WEBHOOK_SECRET not set' });
    send(res, 500, { error: 'Webhook not configured' });
    return;
  }
  if (!verifyStripeSignature(rawBody, sig, secret)) {
    logger.warn('webhook', { error: 'Invalid Stripe signature' });
    send(res, 400, { error: 'Invalid signature' });
    return;
  }

  const data = parseJson(rawBody.toString('utf8'));
  const type = data?.type;
  if (type === 'checkout.session.completed') {
    const session = data?.data?.object ?? {};
    const amount = session.amount_total ?? 0;
    const leadId = session.client_reference_id ?? session.metadata?.lead_id;
    const paymentId = session.payment_intent || session.id;

    if (!leadId) {
      logger.warn('webhook', { error: 'No lead_id in session', session_id: session.id });
      send(res, 200, { received: true });
      return;
    }

    const db = getDb();
    const lead = db.prepare('SELECT id FROM leads WHERE id = ?').get(Number(leadId));
    if (!lead) {
      logger.warn('webhook', { error: 'Lead not found', lead_id: leadId });
      send(res, 200, { received: true });
      return;
    }

    db.prepare(
      'INSERT INTO payments (lead_id, amount, status) VALUES (?, ?, ?)'
    ).run(leadId, amount, 'paid');
    logEvent(Number(leadId), 'payment_received', { amount, payment_id: paymentId });
    logEvent(Number(leadId), 'kickoff_triggered', { reason: 'payment_success', amount });

    logger.info('webhook', { event: 'payment_success', lead_id: leadId, amount });
  }

  send(res, 200, { received: true });
}

// POST /leads/:id/proposal-sent — log proposal sent (for dashboard metric)
function handleProposalSent(req, res, body, leadId) {
  const db = getDb();
  const lead = db.prepare('SELECT id FROM leads WHERE id = ?').get(leadId);
  if (!lead) {
    send(res, 404, { error: 'Lead not found' });
    return;
  }
  logEvent(leadId, 'proposal_sent', {});
  send(res, 200, { ok: true });
}

// GET /dashboard — JSON metrics
function handleDashboard(req, res) {
  const db = getDb();
  const leadsTotal = db.prepare('SELECT COUNT(*) AS n FROM leads').get().n;
  const qualified = db.prepare(
    "SELECT COUNT(*) AS n FROM leads WHERE status = 'approved'"
  ).get().n;
  const proposalsSent = db.prepare(
    "SELECT COUNT(*) AS n FROM events WHERE type = 'proposal_sent'"
  ).get().n;
  const paidRow = db.prepare(
    "SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total FROM payments WHERE status = 'paid'"
  ).get();

  send(res, 200, {
    leads: leadsTotal,
    qualified,
    proposals_sent: proposalsSent,
    paid_count: paidRow.count,
    cash_collected: paidRow.total,
  });
}

const routes = [
  { method: 'POST', path: '/intake', handler: handleIntake, needBody: true },
  { method: 'POST', path: '/score', handler: handleScore, needBody: true },
  { method: 'POST', path: '/webhook/stripe', handler: handleStripeWebhook, rawBody: true },
  { method: 'GET', path: '/dashboard', handler: handleDashboard },
];

const proposalSentRe = /^\/leads\/(\d+)\/proposal-sent$/;

function route(req, res, body, rawBody) {
  const url = req.url?.split('?')[0] || '';
  const proposalMatch = req.method === 'POST' && url.match(proposalSentRe);
  if (proposalMatch) {
    handleProposalSent(req, res, body, Number(proposalMatch[1]));
    return;
  }
  const r = routes.find(
    (x) => x.method === req.method && (x.path === url || url.endsWith(x.path))
  );
  if (!r) {
    send(res, 404, { error: 'Not found' });
    return;
  }
  if (r.rawBody) {
    r.handler(req, res, rawBody);
  } else {
    r.handler(req, res, body);
  }
}

const server = http.createServer(async (req, res) => {
  let body = '';
  let rawBody = null;
  if (req.method === 'POST' && req.url?.startsWith('/webhook/stripe')) {
    rawBody = await getRawBody(req);
    body = rawBody.toString('utf8');
  } else if (req.method === 'POST') {
    body = (await getRawBody(req)).toString('utf8');
  }
  route(req, res, body, rawBody);
});

server.listen(PORT, () => {
  logger.info('server_started', { port: PORT });
});
