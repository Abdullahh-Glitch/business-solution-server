
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import * as sql from 'mssql';

import { DatabaseService } from '../database/database.service';

export interface AuthenticatedUser {
  sub: number;
  enterpriseId: number;
  accountId: number | null;
  categoryId: number;
  username: string;
}

type AuthenticatedRequest = Request & {
  user?: AuthenticatedUser;
  cookies?: Record<string, string>;
};

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly databaseService: DatabaseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request =
      context.switchToHttp().getRequest<AuthenticatedRequest>();

    const token = request.cookies?.access_token;

    if (!token) {
      throw new UnauthorizedException('Authentication required');
    }

    let payload: AuthenticatedUser;

    // 1. Verify JWT signature and expiration.
    try {
      payload =
        await this.jwtService.verifyAsync<AuthenticatedUser>(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    // 2. Validate the expected token fields.
    if (
      !payload ||
      typeof payload.sub !== 'number' ||
      typeof payload.enterpriseId !== 'number' ||
      typeof payload.categoryId !== 'number' ||
      typeof payload.username !== 'string' ||
      !(
        payload.accountId === null ||
        typeof payload.accountId === 'number'
      ) ||
      payload.categoryId !== 2
    ) {
      throw new UnauthorizedException('Invalid authentication token');
    }

    // 3. Verify the login and Enterprise still exist and are active.
    const result = await this.databaseService.connection
      .request()
      .input('userId', sql.Int, payload.sub)
      .input('enterpriseId', sql.Int, payload.enterpriseId)
      .input('accountId', sql.Int, payload.accountId)
      .input('categoryId', sql.Int, payload.categoryId)
      .input('username', sql.VarChar(50), payload.username)
      .query(`
        SELECT
          L.Id,
          L.EnterpriseId,
          L.AccountId,
          L.CategoryId,
          L.UserN
        FROM dbo.Login AS L
        INNER JOIN dbo.Enterprises AS E
          ON E.Id = L.EnterpriseId
        WHERE
          L.Id = @userId
          AND L.EnterpriseId = @enterpriseId
          AND (
            L.AccountId = @accountId
            OR (L.AccountId IS NULL AND @accountId IS NULL)
          )
          AND L.CategoryId = @categoryId
          AND L.UserN = @username
          AND L.Deleted = 0
          AND E.Deleted = 0
      `);

    const user = result.recordset[0];

    if (!user) {
      throw new UnauthorizedException(
        'Your session is no longer valid. Please log in again.',
      );
    }

    // 4. Attach the verified database identity to the request.
    request.user = {
      sub: user.Id,
      enterpriseId: user.EnterpriseId,
      accountId: user.AccountId,
      categoryId: user.CategoryId,
      username: user.UserN,
    };

    return true;
  }
}
