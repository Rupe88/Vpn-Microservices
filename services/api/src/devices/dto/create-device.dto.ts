import { IsEnum, IsString, MinLength } from 'class-validator';
import { DevicePlatform } from '@prisma/client';

export class CreateDeviceDto {
  @IsString()
  @MinLength(1)
  name: string;

  @IsEnum(DevicePlatform)
  platform: DevicePlatform;
}
