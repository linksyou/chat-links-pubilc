import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { RedactingLogger } from '../logging/redacting-logger';
import { createSafeErrorResponse, getStatusCode } from './safe-error-response';

type HttpRequest = {
  method?: string;
  url?: string;
  originalUrl?: string;
};

type HttpResponse = {
  status(code: number): HttpResponse;
  json(body: unknown): void;
};

@Catch()
@Injectable()
export class GlobalExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: RedactingLogger) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<HttpRequest>();
    const response = ctx.getResponse<HttpResponse>();
    const statusCode = getStatusCode(exception);
    const path = request.originalUrl ?? request.url;

    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `${request.method ?? 'HTTP'} ${path ?? ''} failed with ${statusCode}`,
        exception instanceof Error ? exception.stack : undefined,
        GlobalExceptionFilter.name,
      );
    }

    response.status(statusCode).json(
      createSafeErrorResponse(exception, {
        path,
        exposeDetails: exception instanceof HttpException && statusCode === HttpStatus.BAD_REQUEST,
      }),
    );
  }
}