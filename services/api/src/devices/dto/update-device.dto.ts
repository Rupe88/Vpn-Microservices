import { IsEnum, IsOptional, IsString, MinLength } from 'class-validator';
import { DevicePlatform, DeviceStatus } from '@prisma/client';

export class UpdateDeviceDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsEnum(DevicePlatform)
  platform?: DevicePlatform;

  @IsOptional()
  @IsEnum(DeviceStatus)
  status?: DeviceStatus;
}
