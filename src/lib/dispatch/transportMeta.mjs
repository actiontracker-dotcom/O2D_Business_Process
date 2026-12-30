/**
 * Helpers for storing & reading 3 transport details inside the existing
 * Dispatch sheet `Transporter` column as a JSON string:
 *   { "name": "V-Trans", "payBy": "Customer", "amount": 500 }
 *
 * Fully backward-compatible with legacy plain-text transporter values.
 */

export const TRANSPORT_PAY_BY_OPTIONS = ['Customer', 'Deepsikha', 'Other'];

export function parseTransporter(raw) {
  if (raw && typeof raw === 'object') {
    const name = String(raw.name ?? raw.transporter ?? '').trim();
    const payBy = String(raw.payBy ?? raw.transportPayBy ?? '').trim();
    const amountRaw = raw.amount ?? raw.transportAmount;
    const hasAmount = amountRaw !== '' && amountRaw !== null && amountRaw !== undefined;
    const parsedNum = hasAmount ? Number(amountRaw) : null;
    const amount = parsedNum !== null && Number.isFinite(parsedNum) ? parsedNum : null;
    return { name, payBy, amount };
  }

  const str = String(raw ?? '').trim();
  if (!str) return { name: '', payBy: '', amount: null };

  if (str.startsWith('{') && str.endsWith('}')) {
    try {
      const parsed = JSON.parse(str);
      if (parsed && typeof parsed === 'object') {
        return parseTransporter(parsed);
      }
    } catch {
      // Fall back to treating value as plain text
    }
  }

  return { name: str, payBy: '', amount: null };
}

export function serializeTransporter({ name = '', payBy = '', amount = null } = {}) {
  const cleanName = String(name ?? '').trim();
  const cleanPayBy = String(payBy ?? '').trim();
  const hasAmount = amount !== '' && amount !== null && amount !== undefined;
  const parsedNum = hasAmount ? Number(amount) : null;
  const cleanAmount = parsedNum !== null && Number.isFinite(parsedNum) ? parsedNum : null;

  if (!cleanName && !cleanPayBy && cleanAmount === null) return '';

  return JSON.stringify({
    name: cleanName,
    payBy: cleanPayBy,
    amount: cleanAmount,
  });
}

export function formatTransporterName(raw) {
  return parseTransporter(raw).name;
}
