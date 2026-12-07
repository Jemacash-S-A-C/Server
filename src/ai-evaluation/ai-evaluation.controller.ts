import { Body, ConflictException, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AiEvaluationService } from './ai-evaluation.service';
import { ValuateDeviceDto } from './dto/valuate-device.dto';
import { GuaranteesService } from '../guarantees/guarantees.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User } from '../users/entities/user.entity';

@UseGuards(JwtAuthGuard)
@Controller('guarantees')
export class AiEvaluationController {
  constructor(private readonly aiEvaluationService: AiEvaluationService, private readonly guarantees: GuaranteesService) {}

  @Post('ai-valuate')
  @HttpCode(200)
  async valuate(@Body() dto: ValuateDeviceDto, @CurrentUser() user: User) {
    if (!['desktop', 'laptop'].includes(dto.device_category)) return this.aiEvaluationService.valuateDevice(dto);
    if (!dto.guarantee_id) throw new ConflictException('Completa la auditoría de hardware antes de la valuación.');
    const device = await this.guarantees.findOne(dto.guarantee_id, user.id);
    const specs = device.specs;
    if (device.device_category !== dto.device_category || specs?.audit_verified !== 'true' || specs.audit_source !== 'local_agent') {
      throw new ConflictException('La garantía necesita un reporte de hardware verificado.');
    }
    return this.aiEvaluationService.valuateDevice({
      ...dto,
      brand: device.brand || dto.brand,
      model: device.model || dto.model,
      manufacture_year: device.manufacture_year || dto.manufacture_year,
      processor: specs.cpu_name || '',
      gpu_name: specs.gpu_name,
      ram: specs.total_ram_gb ? `${specs.total_ram_gb} GB` : '',
      storage: specs.primary_disk_size_gb ? `${specs.primary_disk_size_gb} GB` : '',
    }, { motherboard: specs.motherboard, disk: specs.primary_disk });
  }

  @Get('ai-ping')
  ping() {
    return this.aiEvaluationService.ping();
  }
}
