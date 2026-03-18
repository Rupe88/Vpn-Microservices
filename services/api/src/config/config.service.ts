import { Injectable, HttpException, HttpStatus } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';

const VPN_SERVICE_URL = process.env.VPN_SERVICE_URL || '';
const MOCK_CONFIG = `[Interface]
PrivateKey = (generate-with-vpn-service)
Address = 10.0.0.2/24
DNS = 1.1.1.1

[Peer]
PublicKey = server-public-key
Endpoint = vpn.example.com:51820
AllowedIPs = 0.0.0.0/0
`;

@Injectable()
export class ConfigService {
  constructor(
    private readonly httpService: HttpService,
    private readonly prisma: PrismaService,
  ) {}

  async getConfigForDevice(userId: string, deviceId: string): Promise<{ config: string; mock?: boolean }> {
    const device = await this.prisma.device.findUnique({
      where: { id: deviceId },
      include: { vpnKeys: true },
    });
    if (!device) throw new HttpException('Device not found', HttpStatus.NOT_FOUND);
    if (device.userId !== userId) throw new HttpException('Forbidden', HttpStatus.FORBIDDEN);

    if (!VPN_SERVICE_URL || VPN_SERVICE_URL === 'mock') {
      return { config: MOCK_CONFIG, mock: true };
    }

    try {
      const res = await firstValueFrom(
        this.httpService.post<{ config?: string }>(
          `${VPN_SERVICE_URL}/vpn/configs`,
          { deviceId, userId },
          { timeout: 10000 },
        ),
      );
      const config = res.data?.config ?? MOCK_CONFIG;
      return { config };
    } catch {
      return { config: MOCK_CONFIG, mock: true };
    }
  }
}
