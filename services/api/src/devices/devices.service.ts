import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DeviceStatus } from '@prisma/client';
import { CreateDeviceDto } from './dto/create-device.dto';
import { UpdateDeviceDto } from './dto/update-device.dto';

@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, dto: CreateDeviceDto) {
    return this.prisma.device.create({
      data: {
        userId,
        name: dto.name,
        platform: dto.platform,
        status: DeviceStatus.ACTIVE,
      },
    });
  }

  async findAll(userId: string) {
    return this.prisma.device.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(userId: string, deviceId: string) {
    const device = await this.prisma.device.findUnique({
      where: { id: deviceId },
      include: { vpnKeys: true },
    });
    if (!device) throw new NotFoundException('Device not found');
    if (device.userId !== userId) throw new ForbiddenException('Not your device');
    return device;
  }

  async update(userId: string, deviceId: string, dto: UpdateDeviceDto) {
    await this.findOne(userId, deviceId);
    return this.prisma.device.update({
      where: { id: deviceId },
      data: dto,
    });
  }

  async remove(userId: string, deviceId: string) {
    await this.findOne(userId, deviceId);
    await this.prisma.device.delete({ where: { id: deviceId } });
    return { message: 'Device deleted' };
  }
}
