/** Maximum principal per microcredit, in Peruvian soles. */
export const MAX_LOAN_AMOUNT = 5000;

export function collateralLoanLimit(value: number) {
  const cents = Math.round(value * 100)
  return Math.min(MAX_LOAN_AMOUNT, Math.floor(cents * 9 / 10) / 100)
}
