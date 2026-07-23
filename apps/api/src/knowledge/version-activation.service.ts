import { Injectable } from '@nestjs/common';
import { KnowledgeDocumentVersionStatus, Prisma } from '../generated/prisma/client';

@Injectable()
export class VersionActivationService {
  async activate(tx: Prisma.TransactionClient, documentId: string, versionId: string) {
    await tx.knowledgeDocumentVersion.update({
      where: { id: versionId },
      data: { status: KnowledgeDocumentVersionStatus.READY, errorMessage: null },
    });
    await tx.knowledgeDocument.update({
      where: { id: documentId },
      data: { currentVersionId: versionId },
    });
  }
}
