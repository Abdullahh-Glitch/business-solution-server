
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

import { DatabaseService } from '../database/database.service';
import * as sql from 'mssql';
import * as argon2 from 'argon2';

@Injectable()
export class AuthService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async login(username: string, password: string) {
    const result = await this.databaseService.connection
      .request()
      .input('username', sql.VarChar(50), username)
      .query(`
        SELECT
          L.Id,
          L.EnterpriseId,
          L.AccountId,
          L.CategoryId,
          L.UserN,
          L.PasswordHash,
          E.Name AS EnterpriseName
        FROM dbo.Login AS L
        INNER JOIN dbo.Enterprises AS E
          ON E.Id = L.EnterpriseId
        WHERE
          L.UserN = @username
          AND L.Deleted = 0
          AND L.CategoryId = 2
          AND E.Deleted = 0
      `);

    const user = result.recordset[0];

    if (!user) {
      throw new UnauthorizedException('Invalid username or password');
    }

    let passwordValid = false;

    try {
      passwordValid = await argon2.verify(
        user.PasswordHash,
        password,
      );
    } catch {
      passwordValid = false;
    }

    if (!passwordValid) {
      throw new UnauthorizedException('Invalid username or password');
    }

    const payload = {
      sub: user.Id,
      enterpriseId: user.EnterpriseId,
      accountId: user.AccountId,
      categoryId: user.CategoryId,
      username: user.UserN,
    };

    const accessToken = await this.jwtService.signAsync(payload);

    return {
      accessToken,
      user: {
        id: user.Id,
        enterpriseId: user.EnterpriseId,
        accountId: user.AccountId,
        categoryId: user.CategoryId,
        username: user.UserN,
        enterpriseName: user.EnterpriseName,
      },
    };
  }
}
