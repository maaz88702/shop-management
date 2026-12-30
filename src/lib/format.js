import { CURRENCIES } from './constants.js';

const SYMBOLS = new Map(CURRENCIES.map((currency) => [currency.code, currency.symbol]));

export function formatPriceParts(price, currency) {
  const numeric = Number(price);
  const safePrice = Number.isFinite(numeric) ? Math.max(0, numeric) : 0;
  const code = typeof currency === 'string' && currency.trim() ? currency.trim().toUpperCase() : 'PKR';
  const symbol = SYMBOLS.get(code) || code;
  const amount = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: Number.isInteger(safePrice) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safePrice);

  return { symbol, amount, code };
}

export function formatPrice(price, currency) {
  const { symbol, amount } = formatPriceParts(price, currency);
  return `${symbol} ${amount}`;
}

export function formatPercent(value, digits = 1) {
  const numeric = Number(value);
  const safe = Number.isFinite(numeric) ? Math.max(0, Math.min(1, numeric)) : 0;
  return `${(safe * 100).toFixed(digits)}%`;
}

export function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function fileNameFromPath(filePath) {
  const parts = String(filePath || '').split(/[\\/]/);
  return parts[parts.length - 1] || 'backup.json';
}

export function getErrorMessage(error, fallback = 'Something went wrong. Please try again.') {
  const message = typeof error?.message === 'string' ? error.message.trim() : '';
  if (!message) {
    return fallback;
  }
  return message.length > 320 ? fallback : message;
}
