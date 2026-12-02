
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import * as sql from 'mssql';

@Injectable()
export class DatabaseService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(DatabaseService.name);

  private pool: sql.ConnectionPool;

  constructor(private readonly configService: ConfigService) {}

  async onModuleInit(): Promise<void> {
    const config: sql.config = {
      user: this.configService.getOrThrow<string>('DB_USER'),
      password: this.configService.getOrThrow<string>('DB_PASSWORD'),
      server: this.configService.getOrThrow<string>('DB_SERVER'),
      port: Number(this.configService.get<string>('DB_PORT') ?? 1433),
      database: this.configService.getOrThrow<string>('DB_DATABASE'),

      options: {
        encrypt:
          this.configService.get<string>('DB_ENCRYPT') === 'true',

        trustServerCertificate:
          this.configService.get<string>(
            'DB_TRUST_SERVER_CERTIFICATE',
          ) === 'true',
      },

      pool: {
        max: 10,
        min: 0,
        idleTimeoutMillis: 30000,
      },
    };

    this.pool = new sql.ConnectionPool(config);

    await this.pool.connect();

    this.logger.log('Successfully connected to Microsoft SQL Server');
  }

  get connection(): sql.ConnectionPool {
    if (!this.pool?.connected) {
      throw new Error('Database connection is not available');
    }

    return this.pool;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.pool?.connected) {
      await this.pool.close();
      this.logger.log('Database connection closed');
    }
  }
}
