import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';

import type { Request, Response } from 'express';

import { AuthService } from './auth.service';
import { AuthGuard, AuthenticatedUser } from './auth.guard';
import { LoginDto } from './dto/login.dto';
import { createCsrfToken } from './csrf.util';

type AuthenticatedRequest = Request & {
  user: AuthenticatedUser;
};

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() loginDto: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.login(
      loginDto.username,
      loginDto.password,
    );

    response.cookie('access_token', result.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 15 * 60 * 1000,
      path: '/',
    });

    return {
      message: 'Login successful',
      user: result.user,
    };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  getMe(@Req() request: AuthenticatedRequest) {
    return {
      user: {
        id: request.user.sub,
        enterpriseId: request.user.enterpriseId,
        accountId: request.user.accountId,
        categoryId: request.user.categoryId,
        username: request.user.username,
      },
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  logout(@Res({ passthrough: true }) response: Response) {
    const cookieOptions = {
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax' as const,
      path: '/',
    };

    response.clearCookie('access_token', {
      ...cookieOptions,
      httpOnly: true,
    });

    response.clearCookie('csrf_token', {
      ...cookieOptions,
      httpOnly: false,
    });

    return {
      message: 'Logout successful',
    };
  }

  @Get('csrf')
  getCsrfToken(@Res({ passthrough: true }) response: Response) {
    const secret = process.env.CSRF_SECRET;

    if (!secret) {
      throw new Error('CSRF_SECRET is not configured');
    }

    const token = createCsrfToken(secret);

    response.cookie('csrf_token', token, {
      httpOnly: false,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 15 * 60 * 1000,
      path: '/',
    });

    return { message: 'CSRF token issued' };
  }
}
