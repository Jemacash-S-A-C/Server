import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Signature } from './entities/signature.entity';
import { CreateSignatureDto } from './dto/create-signature.dto';
import { LoanApplication, ApplicationStatus } from '../applications/entities/loan-application.entity';
import { Guarantee, GuaranteeStatus } from '../guarantees/entities/guarantee.entity';
import { reviewChanges } from '../admin/live.controller';

@Injectable()
export class SignatureService {
  constructor(
    @InjectRepository(Signature)
    private readonly repo: Repository<Signature>,
  ) {}

  async create(
    applicationId: string,
    userId: string,
    dto: CreateSignatureDto,
  ): Promise<Signature> {
    const signature = await this.repo.manager.transaction(async tx => {
      const app = await tx.findOne(LoanApplication, { where: { id: applicationId, user_id: userId }, lock: { mode: 'pessimistic_write' } });
      if (!app) throw new NotFoundException();
      const existing = await tx.findOneBy(Signature, { application_id: app.id });
      if (existing) return existing;
      if (app.status !== ApplicationStatus.SUBMITTED) throw new BadRequestException('La solicitud no está lista para firmar.');
      if (app.guarantee_id) {
        const pledged = await tx.update(Guarantee, { id: app.guarantee_id, user_id: userId, status: In([GuaranteeStatus.ACTIVE, GuaranteeStatus.RELEASED]) }, { status: GuaranteeStatus.PLEDGED });
        if (!pledged.affected) throw new ConflictException('La garantía ya no está disponible.');
      }
      app.status = ApplicationStatus.SIGNED;
      await tx.save(app);
      return tx.save(Signature, { application_id: app.id, ...dto });
    });
    reviewChanges.next(userId);
    return signature;
  }

  async findByApplication(applicationId: string): Promise<Signature> {
    const sig = await this.repo.findOne({ where: { application_id: applicationId } });
    if (!sig) throw new NotFoundException('Signature not found');
    return sig;
  }
}
