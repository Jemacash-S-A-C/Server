import { EntityManager, In } from 'typeorm';
import { LoanApplication, ApplicationStatus } from './entities/loan-application.entity';
import { Payment, PaymentStatus } from '../payments/entities/payment.entity';
import { Evaluation } from '../evaluation/entities/evaluation.entity';

export function loanSummary(app: LoanApplication, principal: number, payments: Payment[]) {
  payments = payments.filter(p => p.user_id === app.user_id && p.status === PaymentStatus.COMPLETED && p.cuota_number >= 1 && p.cuota_number <= app.term_months);
  payments.sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
  let lastSettlement: Date | null = null;
  const rate = app.monthly_rate_bps / 10000;
  const installment = rate ? principal * rate / (1 - (1 + rate) ** -app.term_months) : principal / app.term_months;
  const amount = Math.round(installment * 100) / 100;
  const schedule = Array.from({ length: app.term_months }, (_, index) => {
    const number = index + 1;
    let cents = 0;
    for (const payment of payments.filter(p => p.cuota_number === number)) {
      const previous = cents;
      cents += Math.round(Number(payment.amount) * 100);
      if (previous < Math.round(amount * 100) && cents >= Math.round(amount * 100)
          && (!lastSettlement || payment.created_at > lastSettlement)) lastSettlement = payment.created_at;
    }
    const paid = cents / 100;
    const balance = Math.max(0, Math.round((amount - paid) * 100) / 100);
    const due = app.disbursed_at && new Date(app.disbursed_at);
    if (due) due.setMonth(due.getMonth() + number);
    const status = balance === 0 ? 'paid' : !due ? 'unscheduled' : due.getTime() < Date.now() ? 'overdue' : 'pending';
    return { number, amount, paid, balance, due, status };
  });
  const settled = [ApplicationStatus.DISBURSED, ApplicationStatus.DEFAULTED].includes(app.status)
    && amount > 0 && schedule.every(q => q.balance === 0);
  const paid_off_at = settled ? lastSettlement : null;
  const settlementStatus = app.guarantee_id && !app.guarantee_returned_at ? 'awaiting_return' : 'paid_off';
  return { ...app, status: settled ? settlementStatus : app.status, paid_off_at, principal, schedule, paid: schedule.reduce((s, q) => s + q.paid, 0),
    balance: schedule.reduce((s, q) => s + q.balance, 0) };
}

export function loanSummaries(apps: LoanApplication[], evaluations: Evaluation[], payments: Payment[]) {
  const amounts = new Map(evaluations.map(e => [e.application_id, e.approved_amount]));
  const byLoan = new Map<string, Payment[]>();
  for (const p of payments) {
    const group = byLoan.get(p.application_id) ?? [];
    group.push(p);
    byLoan.set(p.application_id, group);
  }
  return apps.map(a => loanSummary(a, Number(amounts.get(a.id) ?? a.amount), byLoan.get(a.id) ?? []));
}

export async function withRepaymentStatus(db: EntityManager, apps: LoanApplication[]) {
  const ids = apps.filter(app => [ApplicationStatus.DISBURSED, ApplicationStatus.DEFAULTED].includes(app.status)).map(app => app.id);
  if (!ids.length) return apps;
  const where = { application_id: In(ids) };
  const [evaluations, payments] = await Promise.all([
    db.find(Evaluation, { where, select: { application_id: true, approved_amount: true } }),
    db.find(Payment, { where: { ...where, status: PaymentStatus.COMPLETED } }),
  ]);
  const summaries = loanSummaries(apps.filter(a => ids.includes(a.id)), evaluations, payments);
  const byId = new Map(summaries.map(a => [a.id, a]));
  return apps.map(app => {
    const summary = byId.get(app.id);
    return summary ? { ...app, status: summary.status, balance: summary.balance, paid_off_at: summary.paid_off_at } : app;
  });
}
