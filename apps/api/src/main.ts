import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/errors/global-exception.filter';
import { RedactingLogger } from './common/logging/redacting-logger';

type CorsCallback = (error: Error | null, allow?: boolean) => void;

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const configService = app.get(ConfigService);
  const logger = app.get(RedactingLogger);

  app.useLogger(logger);
  app.useGlobalFilters(app.get(GlobalExceptionFilter));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      stopAtFirstError: false,
    }),
  );
  app.enableCors({
    origin: createCorsOriginResolver(configService),
    credentials: configService.get<string>('CORS_ALLOW_CREDENTIALS', 'false') === 'true',
    allowedHeaders: ['Authorization', 'Content-Type'],
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  const port = configService.get<number>('PORT', 3001);
  await app.listen(port);
}

function createCorsOriginResolver(configService: ConfigService) {
  const allowedOrigins = resolveAllowedOrigins(configService);

  return (origin: string | undefined, callback: CorsCallback) => {
    if (!origin || allowedOrigins.has(origin)) {
      callback(null, true);
      return;
    }

    callback(new Error('Origin is not allowed by CORS'), false);
  };
}

function resolveAllowedOrigins(configService: ConfigService): Set<string> {
  const configuredOrigins = configService
    .get<string>('CORS_ORIGINS', '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (configuredOrigins.length > 0) {
    return new Set(configuredOrigins);
  }

  if (configService.get<string>('NODE_ENV') === 'production') {
    throw new Error('CORS_ORIGINS is required in production');
  }

  return new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);
}

void bootstrap();