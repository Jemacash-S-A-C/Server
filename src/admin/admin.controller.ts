import { guaranteeRegister } from './guarantee-register';
import { reviewQueue } from '../applications/review-queue';
import { BadRequestException, Body, CanActivate, ConflictException, Controller, ExecutionContext, ForbiddenException, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { DataSource, Not } from 'typeorm';
import { randomUUID } from 'crypto';
import { LoanApplication, ApplicationStatus as Status } from '../applications/entities/loan-application.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { Guarantee, GuaranteeStatus } from '../guarantees/entities/guarantee.entity';
import { Evaluation, EvaluationStatus } from '../evaluation/entities/evaluation.entity';
import { loanSummaries, withRepaymentStatus } from '../applications/loan-summary';
import { Payment } from '../payments/entities/payment.entity';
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

@Controller('admin')
@UseGuards(JwtAuthGuard, StaffGuard)
export class AdminController {
  constructor(private readonly db: DataSource) {}

  @Get('snapshot')
  async snapshot() {
    const [users, apps, payments, guarantees, evaluations, queue] = await Promise.all([
      this.db.manager.find(User, { select: { id: true, full_name: true, role: true, email: true, phone: true, created_at: true } }),
      this.db.manager.find(LoanApplication, { order: { updated_at: 'DESC' } }),
      this.db.manager.find(Payment, { order: { created_at: 'DESC' } }),
      this.db.manager.find(Guarantee, { where: { status: Not(GuaranteeStatus.DRAFT) }, order: { created_at: 'DESC' }, select: { id: true, name: true, user_id: true, type: true, estimated_value: true, status: true, created_at: true } }),
      this.db.manager.find(Evaluation, { select: { application_id: true, approved_amount: true } }),
      reviewQueue(this.db.manager),
    ]);
    return { users, payments, guarantees: guaranteeRegister(guarantees, apps), applications: loanSummaries(apps, evaluations, payments).map(app => ({ ...app, queue_position: queue.get(app.id)?.queue_position ?? null })) };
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
    return { app: (await withRepaymentStatus(this.db.manager, [app]))[0], evaluation, documents, signature, history: app.review_history };
  }

  @Get('documents/:id')
  async document(@Param('id', ParseUUIDPipe) id: string) {
    const doc = await this.db.manager.findOneBy(Document, { id });
    if (!doc) throw new NotFoundException();
    return doc;
  }

  @Post('applications/:id/action')
  async action(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: User,
    @Body() body: { action?: string; notes?: string; expectedReviewer?: string | null }) {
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
        if (app.reviewer_id && app.reviewer_id !== actor.id && (actor.role !== UserRole.Admin || body.expectedReviewer !== app.reviewer_id)) throw new ConflictException('Solicitud asignada.');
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
    reviewChanges.next(['claim', 'release'].includes(action) ? '*' : app.user_id);
    return { status: app.status };
  }
}
