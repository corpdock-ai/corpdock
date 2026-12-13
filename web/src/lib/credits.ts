export const DEFAULT_CREDITS_PER_USD = 1000

/**
 * Convert an internal USD-denominated budget/quota value into enterprise Credits.
 * Backend storage keeps `monthly_budget_usd` / `used_budget_usd` for backward compatibility,
 * while all non-model-pricing UI surfaces speak strictly in Credits (积分).
 */
export function usdToCredits(usd: number | undefined | null, creditsPerUsd = DEFAULT_CREDITS_PER_USD): number {
  const rate = Number.isFinite(creditsPerUsd) && creditsPerUsd > 0 ? creditsPerUsd : DEFAULT_CREDITS_PER_USD
  const val = Number(usd || 0)
  if (!Number.isFinite(val)) return 0
  return Math.round(val * rate * 10000) / 10000
}

/**
 * Convert user-entered enterprise Credits back into internal USD units for API persistence.
 */
export function creditsToUsd(credits: number | undefined | null, creditsPerUsd = DEFAULT_CREDITS_PER_USD): number {
  const rate = Number.isFinite(creditsPerUsd) && creditsPerUsd > 0 ? creditsPerUsd : DEFAULT_CREDITS_PER_USD
  const val = Number(credits || 0)
  if (!Number.isFinite(val) || val <= 0) return 0
  return Math.round((val / rate) * 1_000_000) / 1_000_000
}

/**
 * Format an enterprise Credits value cleanly for UI cards, badges, tables, and reports.
 * - Large numbers (>= 100): compact integer/2-decimal with thousands separators (e.g., "30,000", "1,250.5")
 * - Medium numbers (1 <= v < 100): up to 2 decimal places (e.g., "12.5", "0")
 * - Small positive numbers (0 < v < 1): up to 4 decimal places without trailing zeros (e.g., "0.156", "0.0042")
 */
export function formatCredits(
  credits: number | undefined | null,
  opts?: { decimals?: number; withUnit?: boolean },
): string {
  const raw = Number(credits || 0)
  const val = Number.isFinite(raw) ? raw : 0
  const abs = Math.abs(val)

  let formatted: string
  if (typeof opts?.decimals === 'number') {
    formatted = val.toLocaleString('en-US', {
      minimumFractionDigits: opts.decimals,
      maximumFractionDigits: opts.decimals,
    })
  } else if (abs === 0) {
    formatted = '0'
  } else if (abs >= 100) {
    formatted = val.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: Number.isInteger(val) ? 0 : 2,
    })
  } else if (abs >= 1) {
    formatted = val.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })
  } else {
    formatted = Number(val.toFixed(4)).toString()
  }

  return opts?.withUnit ? `${formatted} 积分` : formatted
}
