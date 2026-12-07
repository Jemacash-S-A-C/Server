import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User } from '../users/entities/user.entity';
import { Body, Controller, Get, Inject, Param, Patch, UseGuards, forwardRef } from '@nestjs/common';
import { EvaluationService } from './evaluation.service';
import { UpdateEvaluationDto } from './entities/update-evaluation.dto';
import { ApplicationsService } from '../applications/applications.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';

@UseGuards(JwtAuthGuard)
@Controller('applications/:applicationId/evaluation')
export class EvaluationController {
  constructor(
    private readonly evaluationService: EvaluationService,
    @Inject(forwardRef(() => ApplicationsService))
    private readonly applicationsService: ApplicationsService,
  ) {}

  @Get()
  async findOne(@Param('applicationId') applicationId: string, @CurrentUser() user: User) {
    await this.applicationsService.findOne(applicationId, user.id);
    return this.evaluationService.findByApplication(applicationId);
  }

  @Patch()
  async update(
    @Param('applicationId') applicationId: string,
    @CurrentUser() user: User,
    @Body() dto: UpdateEvaluationDto,
  ) {
    return this.evaluationService.update(applicationId, user.id, dto);
  }
}
