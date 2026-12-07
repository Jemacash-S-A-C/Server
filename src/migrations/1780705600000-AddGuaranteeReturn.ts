import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddGuaranteeReturn1780705600000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query('ALTER TABLE loan_applications ADD COLUMN IF NOT EXISTS guarantee_returned_at timestamptz');
  }
  async down(q: QueryRunner) {
    await q.query('ALTER TABLE loan_applications DROP COLUMN guarantee_returned_at');
  }
}
