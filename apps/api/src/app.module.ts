import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { AiProxyModule } from './ai-proxy/ai-proxy.module';
import { AgentsModule } from './agents/agents.module';
import { AttachmentsModule } from './attachments/attachments.module';
import { AuthModule } from './auth/auth.module';
import { GlobalExceptionFilter } from './common/errors/global-exception.filter';
import { RedactingLogger } from './common/logging/redacting-logger';
import { RateLimitGuard } from './common/rate-limit/rate-limit.guard';
import { HealthModule } from './health/health.module';
import { KnowledgeModule } from './knowledge/knowledge.module';
import { MessagesModule } from './messages/messages.module';
import { PrismaModule } from './prisma/prisma.module';
import { SessionsModule } from './sessions/sessions.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    PrismaModule,
    AuthModule,
    SessionsModule,
    MessagesModule,
    AttachmentsModule,
    KnowledgeModule,
    AgentsModule,
    AiProxyModule,
    HealthModule,
  ],
  providers: [
    GlobalExceptionFilter,
    RedactingLogger,
    RateLimitGuard,
    {
      provide: APP_GUARD,
      useExisting: RateLimitGuard,
    },
  ],
})
export class AppModule {}
