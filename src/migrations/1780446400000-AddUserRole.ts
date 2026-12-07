import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserRole1780446400000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE users_role_enum AS ENUM ('member', 'moderator', 'admin');
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
    `);
    await queryRunner.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS role users_role_enum NOT NULL DEFAULT 'member'");
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE users DROP COLUMN role');
    await queryRunner.query('DROP TYPE users_role_enum');
  }
}
