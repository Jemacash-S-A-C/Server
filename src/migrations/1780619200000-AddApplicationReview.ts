import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddApplicationReview1780619200000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query("ALTER TABLE loan_applications ADD COLUMN reviewer_id uuid, ADD COLUMN review_notes text, ADD COLUMN reviewed_at timestamptz, ADD COLUMN collected_at timestamptz, ADD COLUMN pickup_accepted_at timestamptz, ADD COLUMN review_history jsonb NOT NULL DEFAULT '[]'::jsonb");
  }
  async down(q: QueryRunner) {
    await q.query('ALTER TABLE loan_applications DROP COLUMN review_history, DROP COLUMN pickup_accepted_at, DROP COLUMN collected_at, DROP COLUMN reviewed_at, DROP COLUMN review_notes, DROP COLUMN reviewer_id');
  }
}
