import { MAX_LOAN_AMOUNT } from '../../applications/loan-limits';
import { IsEnum, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import { EvaluationStatus } from '../entities/evaluation.entity';

export class UpdateEvaluationDto {
  @IsEnum(EvaluationStatus)
  @IsOptional()
  status?: EvaluationStatus;

  @IsNumber()
  @Max(MAX_LOAN_AMOUNT)
  @Min(0)
  @IsOptional()
  approved_amount?: number;

  @IsNumber()
  @Min(0)
  @IsOptional()
  risk_score?: number;

  @IsString()
  @IsOptional()
  notes?: string;
}
