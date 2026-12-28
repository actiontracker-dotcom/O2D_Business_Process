import { google } from 'googleapis';

export class GoogleSheetsError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'GoogleSheetsError';
    this.code = code || 'GOOGLE_SHEETS_ERROR';
  }
}

let cachedAuth = null;

// Global timeout and fail-fast retry config for Google API requests (prevents 10-min exponential backoff hangs on 429 quota limits)
google.options({
  timeout: 10000,
  retryConfig: {
    retry: 2,
    retryDelay: 1000,
    statusCodesToRetry: [[100, 199], [408, 408], [429, 429], [500, 599]],
  },
});

function normalizePrivateKey(value) {
  // The service-account private key is multiline. Depending on how the env var
  // was written it may contain literal newlines or escaped "\n" sequences.
  return String(value || '').replace(/\\n/g, '\n');
}

function assertConfigured() {
  const email = String(process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '').trim();
  const privateKey = String(process.env.GOOGLE_PRIVATE_KEY || '').trim();
  const sheetId = String(process.env.GOOGLE_SHEET_ID || '').trim();
  if (!email || !privateKey || !sheetId) {
    throw new GoogleSheetsError(
      'Google Sheets is not configured. Set GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY and GOOGLE_SHEET_ID in the environment.',
      'NOT_CONFIGURED'
    );
  }
  return { email, privateKey, sheetId };
}

/** Lazily builds (and reuses) the authenticated googleapis auth client. */
async function getGoogleAuth() {
  if (cachedAuth) return cachedAuth;

  const { email, privateKey } = assertConfigured();

  let auth;
  try {
    auth = new google.auth.GoogleAuth({
      credentials: {
        client_email: email,
        private_key: normalizePrivateKey(privateKey),
      },
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
  } catch {
    throw new GoogleSheetsError('Failed to construct the Google service-account credentials.', 'AUTH_FAILED');
  }

  // Prove the credentials actually work (and surface a clear error early)
  // rather than deferring the failure to the first data request.
  try {
    await auth.getClient();
  } catch {
    throw new GoogleSheetsError('Google service-account authentication failed. Check GOOGLE_SERVICE_ACCOUNT_EMAIL and GOOGLE_PRIVATE_KEY.', 'AUTH_FAILED');
  }

  cachedAuth = auth;
  return cachedAuth;
}

/** Returns a configured google.sheets({ version: 'v4' }) client. */
export async function getSheetsClient() {
  const auth = await getGoogleAuth();
  return google.sheets({ version: 'v4', auth });
}

/** Returns the configured spreadsheet ID. Throws a controlled error if missing. */
export function getConfiguredSheetId() {
  const { sheetId } = assertConfigured();
  return sheetId;
}