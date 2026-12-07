import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Evaluation } from './entities/evaluation.entity';
import { UpdateEvaluationDto } from './entities/update-evaluation.dto';
import { LoanApplication, ApplicationStatus } from '../applications/entities/loan-application.entity';

@Injectable()
export class EvaluationService {
  constructor(
    @InjectRepository(Evaluation) private readonly repo: Repository<Evaluation>,
  ) {}

  async initiate(applicationId: string): Promise<Evaluation> {
    const existing = await this.repo.findOne({ where: { application_id: applicationId } });
    if (existing) return existing;
    const evaluation = this.repo.create({ application_id: applicationId });
    return this.repo.save(evaluation);
  }

  async findByApplication(applicationId: string): Promise<Evaluation> {
    const ev = await this.repo.findOne({ where: { application_id: applicationId } });
    if (!ev) throw new NotFoundException('Evaluation not found');
    return ev;
  }

  async update(
    applicationId: string,
    userId: string,
    dto: UpdateEvaluationDto,
  ): Promise<Evaluation> {
    return this.repo.manager.transaction(async tx => {
      const app = await tx.findOne(LoanApplication, {
        where: { id: applicationId, user_id: userId }, lock: { mode: 'pessimistic_write' },
      });
      if (!app) throw new NotFoundException();
      if (app.status !== ApplicationStatus.SUBMITTED || dto.status !== undefined) throw new ForbiddenException();
      const ev = await tx.findOneBy(Evaluation, { application_id: applicationId });
      if (!ev) throw new NotFoundException('Evaluation not found');
      return tx.save(Object.assign(ev, dto));
    });
  }
}
