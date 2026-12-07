import { Controller, Sse, UseGuards } from '@nestjs/common';
import { filter, map, merge, Subject, timer } from 'rxjs';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User, UserRole } from '../users/entities/user.entity';

// Only invalidations are streamed. Each consumer re-fetches through its authorized API.
export const reviewChanges = new Subject<string>();

@Controller()
@UseGuards(JwtAuthGuard)
export class LiveController {
  @Sse('live')
  live(@CurrentUser() user: User) {
    const changes = reviewChanges.pipe(filter(owner => owner === '*' || owner === user.id || user.role !== UserRole.Member));
    return merge(changes, timer(0, 30000)).pipe(map(() => ({ data: 'refresh' })));
  }
}
