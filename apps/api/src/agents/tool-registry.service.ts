import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AgentTool, AgentToolDefinition } from './agent-tool';

const DEFAULT_TOOL_TIMEOUT_MS = 10_000;
export const AGENT_TOOLS = Symbol('AGENT_TOOLS');
const KNOWLEDGE_TOOL_NAMES = new Set([
  'knowledge_search',
  'knowledge_list_documents',
]);

@Injectable()
export class ToolRegistryService {
  private readonly timeoutMs: number;
  private readonly toolsByName: ReadonlyMap<string, AgentTool>;

  constructor(
    @Inject(AGENT_TOOLS) tools: AgentTool[],
    configService: ConfigService,
  ) {
    const toolsByName = new Map<string, AgentTool>();
    for (const tool of tools) {
      if (toolsByName.has(tool.name)) {
        throw new Error(`Duplicate agent tool registration: ${tool.name}`);
      }
      toolsByName.set(tool.name, tool);
    }
    this.toolsByName = toolsByName;
    this.timeoutMs = this.resolvePositiveInteger(
      configService.get<string>('AGENT_TOOL_TIMEOUT_MS'),
      DEFAULT_TOOL_TIMEOUT_MS,
    );
  }

  definitions(options: {
    includeClientTools?: boolean;
    knowledgeEnabled?: boolean;
    webSearchEnabled?: boolean;
  } = {}): AgentToolDefinition[] {
    return [...this.toolsByName.values()]
      .filter((tool) => tool.execution !== 'client' || options.includeClientTools === true)
      .filter((tool) => !KNOWLEDGE_TOOL_NAMES.has(tool.name) || options.knowledgeEnabled === true)
      .filter((tool) => tool.name !== 'web_research' || options.webSearchEnabled !== false)
      .map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      }));
  }

  isClientTool(toolName: string) {
    return this.toolsByName.get(toolName)?.execution === 'client';
  }

  async execute(
    userId: string,
    toolName: string,
    input: unknown,
    signal?: AbortSignal,
  ) {
    const tool = this.toolsByName.get(toolName);
    if (!tool) {
      throw new BadRequestException(`Unsupported tool: ${toolName}`);
    }
    if (tool.execution === 'client' || !tool.execute) {
      throw new BadRequestException(`Tool requires browser execution: ${toolName}`);
    }

    const timeoutMs = tool.timeoutMs ?? this.timeoutMs;
    const timeoutController = new AbortController();
    const timeoutId = globalThis.setTimeout(() => {
      timeoutController.abort(new DOMException('Tool execution timed out', 'TimeoutError'));
    }, timeoutMs);
    const combinedSignal = signal
      ? AbortSignal.any([signal, timeoutController.signal])
      : timeoutController.signal;

    try {
      return await this.raceWithSignal(
        tool.execute(input, { userId, signal: combinedSignal }),
        combinedSignal,
      );
    } finally {
      globalThis.clearTimeout(timeoutId);
    }
  }

  private raceWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted) {
      return Promise.reject(signal.reason);
    }

    return new Promise<T>((resolve, reject) => {
      const handleAbort = () => reject(signal.reason);
      signal.addEventListener('abort', handleAbort, { once: true });
      promise.then(
        (value) => {
          signal.removeEventListener('abort', handleAbort);
          resolve(value);
        },
        (error: unknown) => {
          signal.removeEventListener('abort', handleAbort);
          reject(error);
        },
      );
    });
  }

  private resolvePositiveInteger(value: string | undefined, fallback: number) {
    const parsed = Number.parseInt(value ?? '', 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }
}
