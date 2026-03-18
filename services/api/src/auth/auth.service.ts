import {
  Injectable,
  ConflictException,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { Resend } from 'resend';
import { PrismaService } from '../prisma/prisma.service';
import { Role } from '@prisma/client';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { AUTH, ACCESS_TOKEN_EXPIRY_SECONDS } from './constants';

export interface TokenPayload {
  sub: string;
  email: string;
  type: 'access' | 'refresh';
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

@Injectable()
export class AuthService {
  private resend: Resend;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {
    const apiKey = process.env.RESEND_API_KEY;
    this.resend = new Resend(apiKey || 're_placeholder');
  }

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  async register(dto: RegisterDto): Promise<{ message: string }> {
    await this.ensureOtpCooldown(dto.email);

    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing) {
      if (existing.emailVerified) {
        throw new ConflictException('Email already registered');
      }
      await this.prisma.otpVerification.deleteMany({ where: { email: dto.email } });
    }

    const passwordHash = await bcrypt.hash(dto.password, AUTH.SALT_ROUNDS);
    const expiresAt = new Date(Date.now() + AUTH.OTP_EXPIRY_MINUTES * 60 * 1000);
    const code = this.generateOtp();

    await this.prisma.user.upsert({
      where: { email: dto.email },
      create: {
        email: dto.email,
        name: dto.name,
        passwordHash,
        role: Role.USER,
        emailVerified: false,
        updatedAt: new Date(),
      },
      update: {
        name: dto.name,
        passwordHash,
        updatedAt: new Date(),
      },
    });

    await this.prisma.otpVerification.create({
      data: { email: dto.email, code, expiresAt },
    });

    await this.sendOtpEmail(dto.email, code);

    return { message: 'OTP sent to your email. Verify to complete registration.' };
  }

  async sendOtp(email: string): Promise<{ message: string }> {
    await this.ensureOtpCooldown(email);

    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) throw new BadRequestException('User not found');
    if (user.emailVerified) throw new BadRequestException('Email already verified');

    const code = this.generateOtp();
    const expiresAt = new Date(Date.now() + AUTH.OTP_EXPIRY_MINUTES * 60 * 1000);
    await this.prisma.otpVerification.deleteMany({ where: { email } });
    await this.prisma.otpVerification.create({
      data: { email, code, expiresAt },
    });
    await this.sendOtpEmail(email, code);
    return { message: 'OTP sent to your email.' };
  }

  private async ensureOtpCooldown(email: string): Promise<void> {
    const recent = await this.prisma.otpVerification.findFirst({
      where: { email },
      orderBy: { createdAt: 'desc' },
    });
    if (recent) {
      const elapsed = (Date.now() - recent.createdAt.getTime()) / 1000;
      if (elapsed < AUTH.OTP_COOLDOWN_SECONDS) {
        throw new BadRequestException(
          `Please wait ${Math.ceil(AUTH.OTP_COOLDOWN_SECONDS - elapsed)} seconds before requesting another OTP`,
        );
      }
    }
  }

  private async sendOtpEmail(to: string, code: string): Promise<void> {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey || apiKey === 're_placeholder') {
      console.log(`[DEV] OTP for ${to}: ${code}`);
      return;
    }
    const from = process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev';
    try {
      await this.resend.emails.send({
        from,
        to: [to],
        subject: 'Your VPN verification code',
        html: `<p>Your verification code is: <strong>${code}</strong></p><p>It expires in ${AUTH.OTP_EXPIRY_MINUTES} minutes.</p>`,
      });
    } catch (e) {
      console.error('Resend send failed:', e);
      throw new BadRequestException(
        'Failed to send OTP email. Check RESEND_API_KEY and RESEND_FROM_EMAIL.',
      );
    }
  }

  async verifyOtp(email: string, code: string): Promise<AuthTokens> {
    const record = await this.prisma.otpVerification.findFirst({
      where: { email, code },
      orderBy: { createdAt: 'desc' },
    });
    if (!record) throw new BadRequestException('Invalid or expired OTP');
    if (new Date() > record.expiresAt) {
      await this.prisma.otpVerification.delete({ where: { id: record.id } });
      throw new BadRequestException('OTP expired');
    }

    const user = await this.prisma.user.update({
      where: { email },
      data: { emailVerified: true, updatedAt: new Date() },
    });
    await this.prisma.otpVerification.deleteMany({ where: { email } });

    return this.issueTokens(user.id, user.email);
  }

  async login(dto: LoginDto): Promise<AuthTokens> {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!user || !user.passwordHash) {
      // avoid revealing which part is wrong
      throw new UnauthorizedException('Invalid email or password');
    }

    // account lockout check
    const lockUntil = (user as any).lockUntil as Date | null | undefined;
    if (lockUntil && lockUntil > new Date()) {
      throw new UnauthorizedException('Account temporarily locked. Try again later.');
    }

    if (!user.emailVerified) {
      throw new UnauthorizedException('Please verify your email first');
    }

    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      const attempts = ((user as any).failedLoginAttempts ?? 0) + 1;
      const update: { failedLoginAttempts: number; lockUntil?: Date | null } = {
        failedLoginAttempts: attempts,
      };
      if (attempts >= 5) {
        update.lockUntil = new Date(Date.now() + 15 * 60 * 1000);
      }
      await this.prisma.user.update({
        where: { id: user.id },
        data: update as any,
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    // successful login: reset counters
    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockUntil: null } as any,
    });

    return this.issueTokens(user.id, user.email);
  }

  async logout(refreshToken: string): Promise<{ message: string }> {
    try {
      const payload = this.jwtService.verify<TokenPayload>(refreshToken);
      if (payload.type !== 'refresh') return { message: 'Logged out' };
      const tokenHash = this.hashToken(refreshToken);
      const stored = await this.prisma.refreshToken.findFirst({
        where: { tokenHash, userId: payload.sub },
      });
      if (stored && !stored.revokedAt) {
        await this.revokeRefreshToken(stored.id);
      }
    } catch {
      // ignore invalid tokens
    }
    return { message: 'Logged out' };
  }

  async refresh(refreshToken: string): Promise<AuthTokens> {
    let payload: TokenPayload;
    try {
      payload = this.jwtService.verify<TokenPayload>(refreshToken);
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (payload.type !== 'refresh') {
      throw new UnauthorizedException('Invalid token type');
    }

    const tokenHash = this.hashToken(refreshToken);
    const stored = await this.prisma.refreshToken.findFirst({
      where: { tokenHash, userId: payload.sub },
      include: { user: true },
    });
    if (!stored) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (stored.revokedAt || new Date() > stored.expiresAt) {
      throw new UnauthorizedException('Refresh token has been revoked or expired');
    }

    await this.revokeRefreshToken(stored.id);

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) throw new UnauthorizedException('User not found');

    return this.issueTokens(user.id, user.email);
  }

  async forgotPassword(email: string): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.passwordHash) {
      // Do not reveal whether email exists
      return { message: 'If that account exists, a reset email has been sent.' };
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await (this.prisma as any).passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });

    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev';
    const resetLinkBase = process.env.RESET_PASSWORD_URL || 'https://example.com/reset-password';
    const resetLink = `${resetLinkBase}?token=${rawToken}`;

    if (!apiKey || apiKey === 're_placeholder') {
      console.log(`[DEV] Password reset link for ${email}: ${resetLink}`);
      return { message: 'If that account exists, a reset email has been sent.' };
    }

    try {
      await this.resend.emails.send({
        from,
        to: [email],
        subject: 'Reset your VPN password',
        html: `<p>Click the link below to reset your password:</p><p><a href="${resetLink}">${resetLink}</a></p><p>This link expires in 1 hour.</p>`,
      });
    } catch (e) {
      console.error('Resend password reset send failed:', e);
      // Still respond generically
    }

    return { message: 'If that account exists, a reset email has been sent.' };
  }

  async resetPassword(token: string, newPassword: string): Promise<{ message: string }> {
    const tokenHash = this.hashToken(token);
    const record = await (this.prisma as any).passwordResetToken.findFirst({
      where: { tokenHash },
      include: { user: true },
    });
    if (!record || record.usedAt || new Date() > record.expiresAt) {
      throw new BadRequestException('Invalid or expired reset token');
    }

    const passwordHash = await bcrypt.hash(newPassword, AUTH.SALT_ROUNDS);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash, updatedAt: new Date() },
      }),
      (this.prisma as any).passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
      // revoke all refresh tokens for this user
      this.prisma.refreshToken.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    return { message: 'Password has been reset.' };
  }

  private async revokeRefreshToken(id: string): Promise<void> {
    await this.prisma.refreshToken.update({
      where: { id },
      data: { revokedAt: new Date() },
    });
  }

  private async issueTokens(userId: string, email: string): Promise<AuthTokens> {
    const accessPayload: TokenPayload = { sub: userId, email, type: 'access' };
    const refreshPayload: TokenPayload = { sub: userId, email, type: 'refresh' };
    const accessToken = this.jwtService.sign(accessPayload, {
      expiresIn: AUTH.ACCESS_TOKEN_EXPIRY,
    });
    const refreshToken = this.jwtService.sign(refreshPayload, {
      expiresIn: AUTH.REFRESH_TOKEN_EXPIRY,
    });

    const tokenHash = this.hashToken(refreshToken);
    const expiresAt = new Date(Date.now() + AUTH.REFRESH_TOKEN_EXPIRY_DAYS * 24 * 60 * 60 * 1000);
    await this.prisma.refreshToken.create({
      data: { userId, tokenHash, expiresAt },
    });

    return {
      accessToken,
      refreshToken,
      expiresIn: ACCESS_TOKEN_EXPIRY_SECONDS,
    };
  }

  private generateOtp(): string {
    const digits = '0123456789';
    let code = '';
    for (let i = 0; i < AUTH.OTP_LENGTH; i++) {
      code += digits[Math.floor(Math.random() * digits.length)];
    }
    return code;
  }
}
