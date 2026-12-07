import { LoanApplication } from '../applications/entities/loan-application.entity';
import { Guarantee, GuaranteeStatus } from '../guarantees/entities/guarantee.entity';

type Entry = Guarantee & { application_id: string | null; returned_at: Date | null };

export function guaranteeRegister(guarantees: Guarantee[], applications: LoanApplication[]): Entry[] {
  const equipment = new Map(guarantees.map(g => [g.id, g]));
  const returned = new Set<string>();
  const releases: Entry[] = [];

  for (const app of applications) {
    const g = equipment.get(app.guarantee_id);
    if (!g || !app.guarantee_returned_at) continue;
    releases.push({ ...g, status: GuaranteeStatus.RELEASED, application_id: app.id, returned_at: app.guarantee_returned_at });
    returned.add(g.id);
  }

  const current = guarantees
    .filter(g => g.status !== GuaranteeStatus.RELEASED || !returned.has(g.id))
    .map(g => ({ ...g, application_id: null, returned_at: null }));
  releases.sort((a, b) => b.returned_at!.getTime() - a.returned_at!.getTime());
  return [...current, ...releases];
}
