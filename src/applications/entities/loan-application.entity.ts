import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  OneToOne,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { Guarantee } from '../../guarantees/entities/guarantee.entity';

export enum ApplicationStatus {
  DRAFT      = 'draft',
  SUBMITTED  = 'submitted',
  SIGNED     = 'signed',
  APPROVED   = 'approved',
  DISBURSED  = 'disbursed',
  DEFAULTED  = 'defaulted',
  CANCELLED  = 'cancelled',
  REJECTED   = 'rejected',
}

@Entity('loan_applications')
export class LoanApplication {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  user_id: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ nullable: true })
  guarantee_id: string;

  @ManyToOne(() => Guarantee, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'guarantee_id' })
  guarantee: Guarantee;

  @Column({ type: 'numeric', precision: 12, scale: 2 })
  amount: number;

  @Column({ type: 'int' })
  term_months: number;

  @Column({ type: 'int', default: 125 })
  monthly_rate_bps: number;

  @Column({ type: 'enum', enum: ApplicationStatus, default: ApplicationStatus.DRAFT })
  status: ApplicationStatus;

  /** Set when the application transitions to DISBURSED. Used to compute the payment schedule. */
  @Column({ type: 'timestamptz', nullable: true, default: null })
  disbursed_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  reviewer_id: string | null;

  @Column({ type: 'text', nullable: true })
  review_notes: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  reviewed_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  collected_at: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  pickup_accepted_at: Date | null;

  @Column({ type: 'jsonb', select: false, default: () => "'[]'::jsonb" })
  review_history: { id: string; actor_name: string; action: string; notes: string; created_at: string }[];

  @Column({ type: 'timestamptz', nullable: true })
  guarantee_returned_at: Date | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
