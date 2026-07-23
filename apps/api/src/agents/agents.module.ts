import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AgentModelService } from './agent-model.service';
import { AgentOrchestratorService } from './agent-orchestrator.service';
import { AgentTool } from './agent-tool';
import { AgentsController } from './agents.controller';
import { ClientToolBrokerService } from './client-tool-broker.service';
import { KnowledgeListDocumentsTool } from './knowledge-list-documents.tool';
import { KnowledgeSearchTool } from './knowledge-search.tool';
import { AGENT_TOOLS, ToolRegistryService } from './tool-registry.service';
import { WebResearchTool } from './web-research.tool';
import { createWorkspaceClientTools } from './workspace-client.tools';

@Module({
  imports: [AuthModule, ConfigModule, PrismaModule, KnowledgeModule],
  controllers: [AgentsController],
  providers: [
    AgentModelService,
    AgentOrchestratorService,
    ClientToolBrokerService,
    KnowledgeListDocumentsTool,
    KnowledgeSearchTool,
    WebResearchTool,
    {
      provide: AGENT_TOOLS,
      useFactory: (
        knowledgeSearch: KnowledgeSearchTool,
        knowledgeListDocuments: KnowledgeListDocumentsTool,
        webResearch: WebResearchTool,
      ): AgentTool[] => [
        knowledgeSearch,
        knowledgeListDocuments,
        webResearch,
        ...createWorkspaceClientTools(),
      ],
      inject: [
        KnowledgeSearchTool,
        KnowledgeListDocumentsTool,
        WebResearchTool,
      ],
    },
    ToolRegistryService,
  ],
})
export class AgentsModule {}
