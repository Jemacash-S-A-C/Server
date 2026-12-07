import { EntityManager } from 'typeorm';

export async function reviewQueue(db: EntityManager, userId?: string) {
  // Rank the global waiting list before selecting a customer's own positions.
  const rows: { id: string; queue_position: number }[] = await db.query(`
    SELECT id, queue_position FROM (
      SELECT a.id, a.user_id,
        ROW_NUMBER() OVER (ORDER BY COALESCE(s.created_at, a.created_at), a.id)::int AS queue_position
      FROM loan_applications a
      LEFT JOIN signatures s ON s.application_id = a.id
      WHERE a.status = 'signed' AND a.reviewer_id IS NULL
    ) waiting WHERE ($1::uuid IS NULL OR user_id = $1)
    ORDER BY queue_position
  `, [userId ?? null]);
  return new Map(rows.map(row => [row.id, row]));
}
