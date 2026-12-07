import { MAX_LOAN_AMOUNT } from '../loan-limits';
import { IsString, IsNumber, IsInt, IsOptional, Min, Max } from 'class-validator';

export class UpdateApplicationDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Max(MAX_LOAN_AMOUNT)
  @Min(100)
  @IsOptional()
  amount?: number;

  @IsInt()
  @Max(5)
  @Min(1)
  @IsOptional()
  term_months?: number;

  @IsString()
  @IsOptional()
  guarantee_id?: string;
}
