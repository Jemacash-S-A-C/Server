import { IsNumber, IsInt, IsOptional, IsUUID, Min, Max } from 'class-validator';

export class CreateApplicationDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(100)
  @Max(50000)
  amount: number;

  @IsInt()
  @Min(1)
  @Max(5)
  term_months: number;

  @IsUUID()
  @IsOptional()
  guarantee_id?: string;
}
