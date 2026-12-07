import { loanSummary } from './loan-summary';
import { LoanApplication, ApplicationStatus } from './entities/loan-application.entity';
import { Payment, PaymentStatus } from '../payments/entities/payment.entity';

const app = { user_id: 'member', status: ApplicationStatus.DISBURSED, term_months: 2, monthly_rate_bps: 0 } as LoanApplication;
const payment = (cuota_number: number, amount: number, day: number, status = PaymentStatus.COMPLETED) =>
  ({ user_id: app.user_id, cuota_number, amount, status, created_at: new Date(2026, 0, day) }) as Payment;

it('keeps an outstanding installment active despite overpayments or failed receipts', () => {
  const result = loanSummary(app, 100, [payment(1, 100, 1), payment(2, 49.99, 2), payment(2, 50, 3, PaymentStatus.FAILED)]);
  expect(result).toMatchObject({ status: 'disbursed', paid_off_at: null, balance: 0.01 });
});

it('closes a historical loan on the date its last outstanding cent was received', () => {
  const result = loanSummary(app, 100, [payment(2, 25, 3), payment(1, 50, 1), payment(2, 25, 2), payment(2, 1, 4)]);
  expect(result).toMatchObject({ status: 'paid_off', balance: 0, paid_off_at: new Date(2026, 0, 3) });
});

it('waits for the pledged equipment to be returned after full repayment', () => {
  const secured = { ...app, guarantee_id: 'equipment' };
  const payments = [payment(1, 50, 1), payment(2, 50, 2)];
  expect(loanSummary(secured, 100, payments).status).toBe('awaiting_return');
  expect(loanSummary({ ...secured, guarantee_returned_at: new Date() }, 100, payments).status).toBe('paid_off');
});
