import { AgentTool } from './agent-tool';

export const WORKSPACE_TOOL_NAMES = new Set([
  'workspace_list',
  'workspace_read',
  'workspace_search',
  'workspace_write',
]);

export function createWorkspaceClientTools(): AgentTool[] {
  return [
    {
      name: 'workspace_list',
      description: 'List files and directories inside the user-selected project workspace.',
      execution: 'client',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative directory path. Use an empty string for the project root.' },
          depth: { type: 'integer', minimum: 1, maximum: 4, description: 'Directory traversal depth.' },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'workspace_read',
      description: 'Read a UTF-8 text file and return its content, byte size, and SHA-256.',
      execution: 'client',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path to read.' },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
    {
      name: 'workspace_search',
      description: 'Search for literal text across project files in the user-selected workspace.',
      execution: 'client',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Literal text to find.' },
          path: { type: 'string', description: 'Optional relative directory to search.' },
          maxResults: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum matching lines.' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
    {
      name: 'workspace_write',
      description: 'Safely create or replace a complete UTF-8 text file. Replacements require the SHA-256 returned by the latest workspace_read.',
      execution: 'client',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path to create or replace.' },
          content: { type: 'string', description: 'Complete UTF-8 file content.' },
          operation: {
            type: 'string',
            enum: ['create', 'replace'],
            description: 'Use create only for a new path and replace only for an existing file.',
          },
          expectedSha256: {
            type: 'string',
            pattern: '^[a-fA-F0-9]{64}$',
            description: 'Required for replace. Use the SHA-256 from the most recent workspace_read of this path.',
          },
        },
        required: ['path', 'content', 'operation'],
        allOf: [
          {
            if: {
              properties: { operation: { const: 'replace' } },
              required: ['operation'],
            },
            then: { required: ['expectedSha256'] },
          },
        ],
        additionalProperties: false,
      },
    },
  ];
}
