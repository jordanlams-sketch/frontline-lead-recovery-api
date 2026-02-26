const config = require('../config/scoring');

/**
 * Deterministic scoring: same inputs always yield same score and decision.
 * No randomness, no external calls. Safe for AI-only operation.
 */
function computeScore(lead) {
  const { weights, maxScore, preferredDomains } = config;
  let score = 0;

  const company = String(lead.company || '').trim();
  const niche = String(lead.niche || '').trim();
  const email = String(lead.email || '').trim().toLowerCase();
  const name = String(lead.name || '').trim();

  if (company.length >= 2) score += weights.hasCompany;
  if (niche.length >= 2) score += weights.hasNiche;

  const domain = email.includes('@') ? email.split('@')[1] : '';
  if (domain && preferredDomains.includes(domain)) {
    score += weights.emailDomainScore;
  } else if (domain && domain.includes('.')) {
    score += Math.min(weights.emailDomainScore, 15);
  }

  const nameLen = name.length;
  if (nameLen >= 2 && nameLen <= 80) {
    score += weights.nameLengthScore;
  } else if (nameLen > 0) {
    score += Math.min(weights.nameLengthScore, 10);
  }

  return Math.min(maxScore, Math.max(0, Math.round(score)));
}

function getDecision(score) {
  const { thresholds } = config;
  if (score >= thresholds.approved) return 'approved';
  if (score >= thresholds.requires_review) return 'requires_review';
  return 'blocked';
}

module.exports = { computeScore, getDecision };
