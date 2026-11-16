/**
 * Email System Configuration Module
 * Manages environment variables, provider credentials, and test mode settings.
 */

export function getMailConfig() {
  const isDev = process.env.NODE_ENV === 'development';

  // Enabled flag: defaults to true if provider keys are set or in dev test mode
  const rawEnabled = process.env.EMAIL_ENABLED;
  const enabled = rawEnabled !== undefined
    ? (rawEnabled === 'true' || rawEnabled === '1')
    : true;

  // Test mode flag: defaults to true in development, forced to FALSE in production
  const rawTestMode = process.env.EMAIL_TEST_MODE;
  const testMode = isDev
    ? (rawTestMode !== undefined ? (rawTestMode === 'true' || rawTestMode === '1') : true)
    : false; // Never allow test mode in production

  return {
    isDev,
    enabled,
    testMode,
    provider: (process.env.EMAIL_PROVIDER || 'auto').toLowerCase(),
    from: process.env.EMAIL_FROM || 'notifications@o2d.yourcompany.com',
    testRecipient: process.env.EMAIL_TEST_RECIPIENT || 'test-dev@yourcompany.com',
    appUrl: process.env.APP_URL || 'http://localhost:3000',

    // Provider Credentials
    resendApiKey: process.env.RESEND_API_KEY || '',
    sendgridApiKey: process.env.SENDGRID_API_KEY || '',
    smtp: {
      host: process.env.SMTP_HOST || '',
      port: Number.parseInt(process.env.SMTP_PORT || '587', 10),
      user: process.env.SMTP_USER || '',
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

  const hasResend = Boolean(config.resendApiKey);
  const hasSendgrid = Boolean(config.sendgridApiKey);
  const hasSmtp = Boolean(config.smtp.host);

  if (!hasResend && !hasSendgrid && !hasSmtp) {
    return {
      valid: false,
      reason: 'No email provider configured. Set RESEND_API_KEY, SENDGRID_API_KEY, or SMTP_HOST in environment.',
      isMock: true,
    };
  }

  return { valid: true, config };
}
