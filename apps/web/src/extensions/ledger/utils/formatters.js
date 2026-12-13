/**
 * Formatting utilities for ledger / multi-currency system
 */

/**
 * Format minor-unit integer amount according to currency precision
 * e.g. formatCurrencyAmount(1050, 2) => '10.50'; formatCurrencyAmount(1000, 0) => '1,000'
 * @param {number} amount - Raw integer amount in minor units
 * @param {number} [precision=0] - Decimal precision
 * @returns {string}
 */
export function formatCurrencyAmount(amount, precision = 0) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return precision > 0 ? (0).toFixed(precision) : '0';
  const p = Number.isInteger(precision) && precision > 0 ? precision : 0;
  if (p === 0) {
    return num.toLocaleString();
  }
  const major = num / 10 ** p;
  return major.toLocaleString(undefined, {
    minimumFractionDigits: p,
    maximumFractionDigits: p,
  });
}

/**
 * Convert user-entered major-unit display string/number to minor-unit integer
 * e.g. parseCurrencyInput('10.5', 2) => 1050; parseCurrencyInput('100', 0) => 100
 * @param {string|number} value
 * @param {number} [precision=0]
 * @returns {number}
 */
export function parseCurrencyInput(value, precision = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const p = Number.isInteger(precision) && precision > 0 ? precision : 0;
  return Math.round(num * 10 ** p);
}

/**
 * Convert minor-unit integer to plain editable string (no thousands separators)
 * @param {number} amount
 * @param {number} [precision=0]
 * @returns {string}
 */
export function toEditableCurrencyValue(amount, precision = 0) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '0';
  const p = Number.isInteger(precision) && precision > 0 ? precision : 0;
  if (p === 0) return String(num);
  return (num / 10 ** p).toFixed(p);
}

/**
 * Format credits amount with thousands separator (precision-aware)
 * @param {number} amount - Amount in minor units
 * @param {number} [precision=0] - Decimal precision
 * @returns {string} Formatted string
 */
export function formatCredits(amount, precision = 0) {
  if (typeof amount !== 'number') return '0';
  return formatCurrencyAmount(amount, precision);
}

/**
 * Format credits amount with sign (+ or -)
 * @param {number} amount - Amount in minor units
 * @param {number} [precision=0] - Decimal precision
 * @returns {string} Formatted string with sign
 */
export function formatCreditsWithSign(amount, precision = 0) {
  if (typeof amount !== 'number') return '0';
  const sign = amount > 0 ? '+' : '';
  return `${sign}${formatCurrencyAmount(amount, precision)}`;
}

/**
 * Get CSS class for credits amount based on positive/negative
 * @param {number} amount - Credits amount
 * @returns {string} CSS class name
 */
export function getCreditsColorClass(amount) {
  if (amount > 0) return 'text-green-600';
  if (amount < 0) return 'text-red-600';
  return 'text-muted-foreground';
}
