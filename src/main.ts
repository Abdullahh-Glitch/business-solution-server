import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';

import type {
  NextFunction,
  Request,
  Response,
} from 'express';

import { AppModule, ObserveInstrument } from './app.module';
import { verifyCsrfToken } from './auth/csrf.util';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });

  app.enableShutdownHooks();

  const allowedOrigin = (
    process.env.FRONTEND_URL ?? 'http://localhost:5173'
  ).replace(/\/+$/, '');

  const csrfSecret = process.env.CSRF_SECRET;

  if (!csrfSecret || csrfSecret.length < 32) {
    throw new Error('A CSRF_SECRET of at least 32 characters is required');
  }

  app.enableCors({
    origin: allowedOrigin,
    credentials: true,
  });

  app.use(cookieParser());

  // Validate all browser requests that can change data.
  app.use(
    (
      request: Request,
      response: Response,
      next: NextFunction,
    ) => {
      const method = request.method.toUpperCase();

      if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        return next();
      }

      // Require the expected frontend origin.
      const origin = request.headers.origin;

      if (origin !== allowedOrigin) {
        return response.status(403).json({
          message: 'Invalid request origin',
        });
      }

      const cookieToken = request.cookies?.csrf_token;
      const headerToken = request.headers['x-csrf-token'];

      if (
        !cookieToken ||
        typeof headerToken !== 'string' ||
        cookieToken !== headerToken ||
        !verifyCsrfToken(headerToken, csrfSecret)
      ) {
        return response.status(403).json({
          message: 'Invalid or missing CSRF token',
        });
      }

      next();
    },
  );

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  await app.listen(process.env.PORT ?? 3000);
}

void bootstrap();