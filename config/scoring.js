/**
 * Deterministic scoring configuration.
 * Same inputs always produce the same score and decision.
 * Safe for AI-only operation: thresholds drive status (blocked, requires_review, approved).
 */
module.exports = {
  // Score range 0–100
  maxScore: 100,

  // Weights per field (normalized; sum does not need to equal 1)
  weights: {
    hasCompany: 25,
    hasNiche: 30,
    emailDomainScore: 25,  // applied when domain looks business-like
    nameLengthScore: 20,   // applied for reasonable name length
  },

  // Email domains that add points (deterministic allowlist)
  preferredDomains: [
    'gmail.com', 'outlook.com', 'yahoo.com', 'company.com',
    'icloud.com', 'protonmail.com', 'mail.com',
  ],

  // Decision thresholds (inclusive)
  thresholds: {
    approved: 75,           // score >= 75 -> approved
    requires_review: 50,    // score >= 50 -> requires_review
    // score < 50 -> blocked
  },
};
