import { BadRequestException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { ApplicationsService } from './applications.service';
import { ApplicationStatus, LoanApplication } from './entities/loan-application.entity';
import { EvaluationService } from '../evaluation/evaluation.service';
import { Guarantee } from '../guarantees/entities/guarantee.entity';

describe('repayment terms', () => {
  const repo = { create: jest.fn(data => data), save: jest.fn(async data => data), findOne: jest.fn() };
  const guaranteeRepo = { findOne: jest.fn() };
  const service = new ApplicationsService(repo as unknown as Repository<LoanApplication>,
    guaranteeRepo as unknown as Repository<Guarantee>, {} as EvaluationService);

  it.each([[100, 1], [2500, 2], [2500, 3], [2500.01, 4], [2500.01, 5], [5000, 5]])(
    'accepts S/ %s over %s months', async (amount, term_months) => {
      await expect(service.create('user', { amount, term_months })).resolves.toMatchObject({ amount, term_months, monthly_rate_bps: 350 });
    });

  it.each([[2500, 4], [2500, 5], [2501, 6], [2501, 1.5], [5000.01, 1], [5000.01, 5]])(
    'rejects S/ %s over %s months', async (amount, term_months) => {
      await expect(service.create('user', { amount, term_months })).rejects.toBeInstanceOf(BadRequestException);
    });

  it('uses 90% of resale value for new loans backed by existing collateral', async () => {
    guaranteeRepo.findOne.mockResolvedValue({ ai_resale_value: '2000.01', estimated_value: '2200' });
    const dto = { amount: 1800, term_months: 1, guarantee_id: 'asset' };
    await expect(service.create('user', dto)).resolves.toMatchObject({ amount: 1800 });
    await expect(service.create('user', { ...dto, amount: 1800.01 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('checks the stored term when only the draft amount is reduced', async () => {
    repo.findOne.mockResolvedValue({ amount: 3000, term_months: 5, status: ApplicationStatus.DRAFT });
    await expect(service.update('draft', 'user', { amount: 2500 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('requires an old draft to be updated before submission', async () => {
    repo.findOne.mockResolvedValue({ amount: 3000, term_months: 12, status: ApplicationStatus.DRAFT });
    await expect(service.submit('draft', 'user')).rejects.toBeInstanceOf(BadRequestException);
  });
});
