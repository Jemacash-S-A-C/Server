import { ConflictException } from '@nestjs/common';
import { AiEvaluationController } from './ai-evaluation.controller';
import { AiEvaluationService } from './ai-evaluation.service';
import { GuaranteesService } from '../guarantees/guarantees.service';
import { User } from '../users/entities/user.entity';
import { ValuateDeviceDto } from './dto/valuate-device.dto';

describe('hardware audit before valuation', () => {
  const ai = { valuateDevice: jest.fn() };
  const guarantees = { findOne: jest.fn() };
  const controller = new AiEvaluationController(ai as unknown as AiEvaluationService, guarantees as unknown as GuaranteesService);
  const user = { id: 'owner' } as User;
  const desktop = { device_category: 'desktop', guarantee_id: 'device', processor: 'declared CPU' } as ValuateDeviceDto;

  beforeEach(() => jest.clearAllMocks());

  it.each(['none', 'discrepancy'])('blocks an audit with status %s before calling AI', async status => {
    guarantees.findOne.mockResolvedValue({ device_category: 'desktop', specs: { audit_verified: status } });
    await expect(controller.valuate(desktop, user)).rejects.toBeInstanceOf(ConflictException);
    expect(ai.valuateDevice).not.toHaveBeenCalled();
  });

  it('uses components from the owned guarantee for the first valuation', async () => {
    guarantees.findOne.mockResolvedValue({ device_category: 'desktop', specs: {
      audit_verified: 'true', audit_source: 'local_agent', cpu_name: 'Ryzen 7 5800X3D', gpu_name: 'RTX 5060',
      total_ram_gb: '16', primary_disk_size_gb: '512', motherboard: 'B550M', primary_disk: 'SSD',
    } });
    await controller.valuate(desktop, user);
    expect(guarantees.findOne).toHaveBeenCalledWith('device', 'owner');
    expect(ai.valuateDevice).toHaveBeenCalledWith(expect.objectContaining({
      processor: 'Ryzen 7 5800X3D', gpu_name: 'RTX 5060', ram: '16 GB', storage: '512 GB',
    }), { motherboard: 'B550M', disk: 'SSD' });
  });

  it.each(['smartphone', 'tablet'])('keeps the photo-based flow for %s', async category => {
    const dto = { device_category: category } as ValuateDeviceDto;
    await controller.valuate(dto, user);
    expect(guarantees.findOne).not.toHaveBeenCalled();
    expect(ai.valuateDevice).toHaveBeenCalledWith(dto);
  });
});
