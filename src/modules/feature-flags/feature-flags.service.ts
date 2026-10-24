import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';

@Injectable()
export class FeatureFlagsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Missing flag = disabled (fail closed). */
  async isEnabled(key: string): Promise<boolean> {
    const f = await this.prisma.featureFlag.findUnique({
      where: { key },
      select: { enabled: true },
    });
    return f?.enabled ?? false;
  }
}
