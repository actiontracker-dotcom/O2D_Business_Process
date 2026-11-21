/**
 * Email System Configuration Module (SMTP-Only)
 * Manages environment variables, SMTP credentials, and test mode settings.
 */

export function getMailConfig() {
  const isDev = process.env.NODE_ENV === 'development';

  // Enabled flag: defaults to true unless explicitly set to false or 0
  const rawEnabled = process.env.EMAIL_ENABLED;
  const enabled = rawEnabled !== undefined
    ? (rawEnabled === 'true' || rawEnabled === '1')
    : true;

  // Test mode flag: allows redirecting recipients during local dev testing
  const rawTestMode = process.env.EMAIL_TEST_MODE;
  const testMode = isDev
    ? (rawTestMode !== undefined ? (rawTestMode === 'true' || rawTestMode === '1') : true)
    : false; // Never allow test mode in production

  return {
    isDev,
    enabled,
    testMode,
    provider: 'smtp',
    from: process.env.EMAIL_FROM || 'actiontracker@deepsikha.in',
    testRecipient: process.env.EMAIL_TEST_RECIPIENT || 'test-dev@yourcompany.com',
    appUrl: process.env.APP_URL || 'https://o2-d-business-process.vercel.app',

    // Pure SMTP Configuration
    smtp: {
      host: process.env.SMTP_HOST || '',
      port: Number.parseInt(process.env.SMTP_PORT || '587', 10),
      user: process.env.SMTP_USER || process.env.EMAIL_FROM || 'actiontracker@deepsikha.in',
      pass: process.env.SMTP_PASS || '',
      secure: (process.env.SMTP_SECURE === 'true' || process.env.SMTP_PORT === '465'),
    },
  };
}

export function validateEmailConfig() {
  const config = getMailConfig();
  if (!config.enabled) {
    return { valid: false, reason: 'Email system is disabled via EMAIL_ENABLED=false' };
  }

  const hasSmtp = Boolean(config.smtp.host);

  if (!hasSmtp) {
    return {
      valid: false,
      reason: 'No SMTP provider configured. Set SMTP_HOST in environment variables.',
      isMock: true,
    };
  }

  return { valid: true, config };
}

