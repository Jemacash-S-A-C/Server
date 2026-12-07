import { MAX_LOAN_AMOUNT } from '../loan-limits';
import { IsNumber, IsInt, IsOptional, IsUUID, Min, Max } from 'class-validator';

export class CreateApplicationDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Max(MAX_LOAN_AMOUNT)
  @Min(100)
  amount: number;

  @IsInt()
  @Min(1)
  @Max(5)
  term_months: number;

  @IsUUID()
  @IsOptional()
  guarantee_id?: string;
}
