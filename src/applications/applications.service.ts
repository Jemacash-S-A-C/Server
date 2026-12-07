import { reviewQueue } from './review-queue';
import { withRepaymentStatus } from './loan-summary';
import { reviewChanges } from '../admin/live.controller';
import { collateralLoanLimit, MAX_LOAN_AMOUNT } from './loan-limits';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';
import {
  LoanApplication,
  ApplicationStatus,
} from './entities/loan-application.entity';
import { CreateApplicationDto } from './dto/create-application.dto';
import { UpdateApplicationDto } from './dto/update-application.dto';
import { EvaluationService } from '../evaluation/evaluation.service';
import { Guarantee, GuaranteeStatus } from '../guarantees/entities/guarantee.entity';

@Injectable()
export class ApplicationsService {
  constructor(
    @InjectRepository(LoanApplication)
    private readonly repo: Repository<LoanApplication>,
    @InjectRepository(Guarantee)
    private readonly guaranteeRepo: Repository<Guarantee>,
    @Inject(forwardRef(() => EvaluationService))
    private readonly evaluationService: EvaluationService,
  ) {}

  async reviews(userId: string) {
    const apps = await this.repo.find({
      where: { user_id: userId },
      select: { id: true, guarantee_id: true, guarantee_returned_at: true, disbursed_at: true, user_id: true, amount: true, term_months: true, monthly_rate_bps: true, status: true, reviewer_id: true, review_notes: true, reviewed_at: true },
      order: { updated_at: 'DESC' },
    });
    const [summaries, queue] = await Promise.all([withRepaymentStatus(this.repo.manager, apps), reviewQueue(this.repo.manager, userId)]);
    return summaries.map(app => ({
      id: app.id, guarantee_id: app.guarantee_id, status: app.status, reviewer_id: app.reviewer_id,
      reviewed_at: app.reviewed_at, review_notes: app.review_notes, disbursed_at: app.disbursed_at,
      guarantee_returned_at: app.guarantee_returned_at, paid_off_at: 'paid_off_at' in app ? app.paid_off_at : null,
      queue_position: app.status === ApplicationStatus.SIGNED && !app.reviewer_id ? queue.get(app.id)?.queue_position ?? null : null,
    }));

  }

  async findAll(userId: string) {
    const apps = await this.repo.find({
      where: { user_id: userId },
      relations: { guarantee: true },
      order: { created_at: 'DESC' },
    });
    return withRepaymentStatus(this.repo.manager, apps);
  }

  async detail(id: string, userId: string) {
    const app = await this.findOne(id, userId);
    return (await withRepaymentStatus(this.repo.manager, [app]))[0];
  }

  async findOne(id: string, userId: string): Promise<LoanApplication> {
    const app = await this.repo.findOne({ where: { id, user_id: userId } });
    if (!app) throw new NotFoundException('Application not found');
    return app;
  }

  async confirmReturn(id: string, userId: string) {
    await this.repo.manager.transaction(async tx => {
      const app = await tx.findOne(LoanApplication, { where: { id, user_id: userId }, lock: { mode: 'pessimistic_write' } });
      if (!app) throw new NotFoundException();
      if (app.guarantee_returned_at) return;
      const [summary] = await withRepaymentStatus(tx, [app]);
      if (summary.status !== 'awaiting_return') throw new BadRequestException('La solicitud no tiene una devolución pendiente.');
      const otherPledge = await tx.existsBy(LoanApplication, {
        id: Not(id), guarantee_id: app.guarantee_id, guarantee_returned_at: IsNull(),
        status: In([ApplicationStatus.SIGNED, ApplicationStatus.APPROVED, ApplicationStatus.DISBURSED, ApplicationStatus.DEFAULTED]),
      });
      if (otherPledge) throw new BadRequestException('La garantía está vinculada a otro préstamo.');
      const released = await tx.update(Guarantee, { id: app.guarantee_id, user_id: userId,
        status: In([GuaranteeStatus.PLEDGED, GuaranteeStatus.SEIZED]) }, { status: GuaranteeStatus.RELEASED });
      if (!released.affected) throw new BadRequestException('La garantía no está en custodia.');
      await tx.update(LoanApplication, { id }, { guarantee_returned_at: new Date() });
    });
    reviewChanges.next(userId);
    return this.detail(id, userId);
  }

  async create(userId: string, dto: CreateApplicationDto): Promise<LoanApplication> {
    this.validateLoan(dto.amount, dto.term_months);
    await this.checkAvailableGuarantee(dto.guarantee_id, userId, dto.amount);
    const app = this.repo.create({ ...dto, user_id: userId, monthly_rate_bps: 350, status: ApplicationStatus.DRAFT });
    return this.repo.save(app);
  }

  async update(id: string, userId: string, dto: UpdateApplicationDto): Promise<LoanApplication> {
    const app = await this.findOne(id, userId);
    if (app.status !== ApplicationStatus.DRAFT) {
      throw new BadRequestException('Only draft applications can be updated');
    }
    if (dto.amount      !== undefined) app.amount      = dto.amount;
    if (dto.term_months !== undefined) app.term_months = dto.term_months;
    if (dto.guarantee_id !== undefined) app.guarantee_id = dto.guarantee_id;
    this.validateLoan(Number(app.amount), app.term_months);
    await this.checkAvailableGuarantee(app.guarantee_id, userId, Number(app.amount));
    return this.repo.save(app);
  }

  async submit(id: string, userId: string): Promise<LoanApplication> {
    const app = await this.findOne(id, userId);

    if (app.status !== ApplicationStatus.DRAFT) {
      throw new BadRequestException('Only draft applications can be submitted');
    }

    this.validateLoan(Number(app.amount), app.term_months);
    await this.checkAvailableGuarantee(app.guarantee_id, userId, Number(app.amount));
    app.status = ApplicationStatus.SUBMITTED;
    const saved = await this.repo.save(app);

    // NOTE: the guarantee is pledged only when the user actually signs the contract,
    // not here — so an abandoned application does not lock the guarantee.

    await this.evaluationService.initiate(saved.id);

    return saved;
  }

  /**
   * User-initiated cancellation before signing.
   */
  async cancel(id: string, userId: string): Promise<LoanApplication> {
    const app = await this.findOne(id, userId);

    if (!['draft', 'submitted'].includes(app.status)) {
      throw new BadRequestException('Only draft or submitted applications can be cancelled');
    }

    const cancelled = await this.repo.update({ id, user_id: userId, status: app.status }, { status: ApplicationStatus.CANCELLED });
    if (!cancelled.affected) throw new BadRequestException('La solicitud cambió de estado.');
    return this.findOne(id, userId);
  }

  private async checkAvailableGuarantee(id: string | null | undefined, userId: string, amount: number) {
    if (!id) return;
    const available = await this.guaranteeRepo.findOne({
      where: { id, user_id: userId, status: In([GuaranteeStatus.ACTIVE, GuaranteeStatus.RELEASED]) },
      select: { estimated_value: true, ai_resale_value: true },
    });
    if (!available) throw new BadRequestException('La garantía no está disponible para otro préstamo.');
    const limit = collateralLoanLimit(Number(available.ai_resale_value ?? available.estimated_value));
    if (amount > limit) throw new BadRequestException('El monto supera el 90% del valor de la garant\u00eda.');
  }

  private validateLoan(amount: number, months: number) {
    if (amount > MAX_LOAN_AMOUNT) throw new BadRequestException('El monto máximo de un préstamo es S/ 5,000.');
    const maximum = amount > 2500 ? 5 : 3;
    if (!Number.isInteger(months) || months < 1 || months > maximum) {
      throw new BadRequestException(`Para este monto, el plazo debe ser de 1 a ${maximum} meses.`);
    }
  }

  /**
   * Triggered by the field agent after physical device collection and verification.
   * Transitions approved → disbursed, stamps disbursed_at, keeps guarantee as pledged.
   * Provisional: will be restricted to agent/admin role once that flow is built.
   */
  async disburse(id: string, userId: string): Promise<LoanApplication> {
    const app = await this.findOne(id, userId);
    if (app.status !== ApplicationStatus.APPROVED) {
      throw new BadRequestException('Only approved applications can be disbursed');
    }
    const now = new Date();
    const result = await this.repo.update({ id, user_id: userId, status: ApplicationStatus.APPROVED }, { status: ApplicationStatus.DISBURSED, disbursed_at: now, collected_at: now, pickup_accepted_at: now });
    if (!result.affected) throw new BadRequestException('La solicitud cambió de estado.');
    reviewChanges.next(userId);
    return this.findOne(id, userId);
  }

  /**
   * Declares a loan in default: sets status to DEFAULTED and guarantee to SEIZED.
   * Called by the DefaultsService cron job — no userId check (internal use).
   */
  async declareDefault(id: string): Promise<LoanApplication> {
    const app = await this.repo.findOne({ where: { id } });
    if (!app) throw new NotFoundException('Application not found');
    if (app.status !== ApplicationStatus.DISBURSED) {
      throw new BadRequestException('Only disbursed applications can be declared in default');
    }
    app.status = ApplicationStatus.DEFAULTED;
    const saved = await this.repo.save(app);

    if (saved.guarantee_id) {
      await this.guaranteeRepo.update(
        { id: saved.guarantee_id },
        { status: GuaranteeStatus.SEIZED },
      );
    }

    return saved;
  }
}
