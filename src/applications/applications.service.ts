import { withRepaymentStatus } from './loan-summary';
import { reviewChanges } from '../admin/live.controller';
import { MAX_LOAN_AMOUNT } from './loan-limits';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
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
      select: { id: true, user_id: true, amount: true, term_months: true, monthly_rate_bps: true, status: true, reviewer_id: true, review_notes: true, reviewed_at: true },
      order: { updated_at: 'DESC' },
    });
    return (await withRepaymentStatus(this.repo.manager, apps)).map(({ id, status, reviewer_id, reviewed_at, review_notes }) =>
      ({ id, status, reviewer_id, reviewed_at, review_notes }));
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

  async create(userId: string, dto: CreateApplicationDto): Promise<LoanApplication> {
    this.validateLoan(dto.amount, dto.term_months);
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
    return this.repo.save(app);
  }

  async submit(id: string, userId: string): Promise<LoanApplication> {
    const app = await this.findOne(id, userId);

    if (app.status !== ApplicationStatus.DRAFT) {
      throw new BadRequestException('Only draft applications can be submitted');
    }

    this.validateLoan(Number(app.amount), app.term_months);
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
