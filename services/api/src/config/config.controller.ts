import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ConfigService } from './config.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@Controller('devices')
@UseGuards(JwtAuthGuard)
export class ConfigController {
  constructor(private readonly configService: ConfigService) {}

  @Get(':id/config')
  getConfig(
    @CurrentUser('sub') userId: string,
    @Param('id') deviceId: string,
  ) {
    return this.configService.getConfigForDevice(userId, deviceId);
  }
}
