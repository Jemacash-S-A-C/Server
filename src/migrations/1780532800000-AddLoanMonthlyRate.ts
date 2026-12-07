import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddLoanMonthlyRate1780532800000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE loan_applications ADD COLUMN IF NOT EXISTS monthly_rate_bps integer NOT NULL DEFAULT 125');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE loan_applications DROP COLUMN monthly_rate_bps');
  }
}
