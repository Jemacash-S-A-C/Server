import { BadRequestException, Body, CanActivate, ConflictException, Controller, ExecutionContext, ForbiddenException, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import { LoanApplication, ApplicationStatus as Status } from '../applications/entities/loan-application.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { Guarantee, GuaranteeStatus } from '../guarantees/entities/guarantee.entity';
import { Evaluation, EvaluationStatus } from '../evaluation/entities/evaluation.entity';
import { Payment, PaymentStatus } from '../payments/entities/payment.entity';
import { Document } from '../documents/entities/document.entity';
import { Signature } from '../signature/entities/signature.entity';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { reviewChanges } from './live.controller';

@Injectable()
class StaffGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const user = context.switchToHttp().getRequest().user as User;
    return user.role === UserRole.Admin || user.role === UserRole.Moderator;
  }
}

function loanSummary(app: LoanApplication, principal: number, payments: Payment[]) {
  const rate = app.monthly_rate_bps / 10000;
  const installment = rate ? principal * rate / (1 - (1 + rate) ** -app.term_months) : principal / app.term_months;
  const amount = Math.round(installment * 100) / 100;
  const schedule = Array.from({ length: app.term_months }, (_, index) => {
    const number = index + 1;
    const paid = payments.filter(p => p.cuota_number === number && p.status === PaymentStatus.COMPLETED)
      .reduce((sum, p) => sum + Number(p.amount), 0);
    const balance = Math.max(0, Math.round((amount - paid) * 100) / 100);
    const due = app.disbursed_at && new Date(app.disbursed_at);
    if (due) due.setMonth(due.getMonth() + number);
    const status = balance === 0 ? 'paid' : !due ? 'unscheduled' : due.getTime() < Date.now() ? 'overdue' : 'pending';
    return { number, amount, paid, balance, due, status };
  });
  return { ...app, principal, schedule, paid: schedule.reduce((s, q) => s + q.paid, 0),
    balance: schedule.reduce((s, q) => s + q.balance, 0) };
}

@Controller('admin')
@UseGuards(JwtAuthGuard, StaffGuard)
export class AdminController {
  constructor(private readonly db: DataSource) {}

  @Get('snapshot')
  async snapshot() {
    const [users, apps, payments, guarantees, evaluations] = await Promise.all([
      this.db.manager.find(User, { select: { id: true, full_name: true, role: true, email: true, phone: true, created_at: true } }),
      this.db.manager.find(LoanApplication, { order: { updated_at: 'DESC' } }),
      this.db.manager.find(Payment, { order: { created_at: 'DESC' } }),
      this.db.manager.find(Guarantee, { select: { id: true, name: true, user_id: true, type: true, estimated_value: true, status: true, created_at: true } }),
      this.db.manager.find(Evaluation, { select: { application_id: true, approved_amount: true } }),
    ]);
    const amounts = new Map(evaluations.map(e => [e.application_id, e.approved_amount]));
    const byLoan = new Map<string, Payment[]>();
    for (const p of payments) {
      const group = byLoan.get(p.application_id) ?? [];
      group.push(p);
      byLoan.set(p.application_id, group);
    }
    return { users, payments, guarantees, applications: apps.map(a => loanSummary(a, Number(amounts.get(a.id) ?? a.amount), byLoan.get(a.id) ?? [])) };
  }

  @Get('applications/:id')
  async detail(@Param('id', ParseUUIDPipe) id: string) {
    const app = await this.db.getRepository(LoanApplication).createQueryBuilder('app')
      .addSelect('app.review_history').leftJoinAndSelect('app.guarantee', 'guarantee').where('app.id = :id', { id }).getOne();
    if (!app) throw new NotFoundException();
    const [evaluation, documents, signature] = await Promise.all([
      this.db.manager.findOneBy(Evaluation, { application_id: id }),
      this.db.manager.find(Document, { where: { application_id: id, user_id: app.user_id }, select: { id: true, user_id: true, application_id: true, document_type: true, original_name: true, file_size: true, mime_type: true, status: true, notes: true, created_at: true } }),
      this.db.manager.findOneBy(Signature, { application_id: id }),
    ]);
    return { app, evaluation, documents, signature, history: app.review_history };
  }

  @Get('documents/:id')
  async document(@Param('id', ParseUUIDPipe) id: string) {
    const doc = await this.db.manager.findOneBy(Document, { id });
    if (!doc) throw new NotFoundException();
    return doc;
  }

  @Post('applications/:id/action')
  async action(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: User,
    @Body() body: { action?: string; notes?: string }) {
    const action = body?.action ?? '';
    const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';
    if (!['claim','release','approve','reject','collect'].includes(action) || notes.length > 2000 ||
        (!['claim','release'].includes(action) && notes.length < 5)) throw new BadRequestException('Acción o motivo inválido.');
    const app = await this.db.transaction(async tx => {
      const app = await tx.getRepository(LoanApplication).createQueryBuilder('app')
        .addSelect('app.review_history').where('app.id = :id', { id }).setLock('pessimistic_write').getOne();
      if (!app) throw new NotFoundException();
      if (app.user_id === actor.id) throw new ForbiddenException();
      if (app.status !== (action === 'collect' ? Status.APPROVED : Status.SIGNED)) throw new ConflictException('La solicitud cambió de estado.');
      if (action === 'claim') {
        if (app.reviewer_id && app.reviewer_id !== actor.id && actor.role !== UserRole.Admin) throw new ConflictException('Solicitud asignada.');
        app.reviewer_id = actor.id;
      } else {
        if (!app.reviewer_id || (app.reviewer_id !== actor.id && actor.role !== UserRole.Admin)) throw new ForbiddenException();
        if (action === 'release') app.reviewer_id = null;
        else if (action === 'collect') {
          app.disbursed_at = app.collected_at = new Date();
          app.status = Status.DISBURSED;
        } else {
          app.status = action === 'approve' ? Status.APPROVED : Status.REJECTED;
          app.review_notes = notes;
          app.reviewed_at = new Date();
          await tx.update(Evaluation, { application_id: id }, { status: action === 'approve' ? EvaluationStatus.APPROVED : EvaluationStatus.REJECTED, notes });
          if (action === 'reject' && app.guarantee_id) await tx.update(Guarantee, { id: app.guarantee_id, user_id: app.user_id }, { status: GuaranteeStatus.ACTIVE });
        }
      }
      app.review_history.push({ id: randomUUID(), actor_name: actor.full_name, action, notes, created_at: new Date().toISOString() });
      return tx.save(app);
    });
    reviewChanges.next(app.user_id);
    return { status: app.status };
  }
}
