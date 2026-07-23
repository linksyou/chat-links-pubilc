import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ExtractedPage } from './pdf-text-extractor.service';

export type TextChunk = {
  content: string;
  chunkIndex: number;
  charCount: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string;
  metadata: {
    chunkIndex: number;
    title: string;
    pageStart: number;
    pageEnd: number;
    sectionTitle: string;
  };
};

const DEFAULT_CHUNK_SIZE = 1000;
const DEFAULT_CHUNK_OVERLAP = 150;

@Injectable()
export class ChunkingService {
  private readonly chunkSize: number;
  private readonly chunkOverlap: number;

  constructor(configService: ConfigService) {
    this.chunkSize = this.resolvePositiveInteger(configService.get<string>('RAG_CHUNK_SIZE'), DEFAULT_CHUNK_SIZE);
    this.chunkOverlap = Math.min(
      this.resolvePositiveInteger(configService.get<string>('RAG_CHUNK_OVERLAP'), DEFAULT_CHUNK_OVERLAP),
      Math.max(this.chunkSize - 1, 0),
    );
  }

  chunk(pages: ExtractedPage[], title: string): TextChunk[] {
    const chunks: TextChunk[] = [];
    for (const page of pages) {
      const normalized = page.text
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (!normalized) continue;

      let start = 0;
      while (start < normalized.length) {
        const hardEnd = Math.min(start + this.chunkSize, normalized.length);
        const end = this.findChunkEnd(normalized, start, hardEnd);
        const content = normalized.slice(start, end).trim();
        if (content) {
          const chunkIndex = chunks.length;
          chunks.push({
            content,
            chunkIndex,
            charCount: content.length,
            pageStart: page.pageNumber,
            pageEnd: page.pageNumber,
            sectionTitle: title,
            metadata: {
              chunkIndex,
              title,
              pageStart: page.pageNumber,
              pageEnd: page.pageNumber,
              sectionTitle: title,
            },
          });
        }
        if (end >= normalized.length) break;
        start = Math.max(end - this.chunkOverlap, start + 1);
      }
    }
    return chunks;
  }

  private findChunkEnd(text: string, start: number, hardEnd: number) {
    if (hardEnd >= text.length) return text.length;
    const window = text.slice(start, hardEnd);
    const paragraphBreak = window.lastIndexOf('\n\n');
    if (paragraphBreak > this.chunkSize * 0.45) return start + paragraphBreak;

    const sentenceBreak = Math.max(
      window.lastIndexOf('. '),
      window.lastIndexOf('。'),
      window.lastIndexOf('！'),
      window.lastIndexOf('？'),
      window.lastIndexOf('! '),
      window.lastIndexOf('? '),
    );
    return sentenceBreak > this.chunkSize * 0.5 ? start + sentenceBreak + 1 : hardEnd;
  }

  private resolvePositiveInteger(value: string | undefined, fallback: number) {
    const parsed = Number.parseInt(value ?? '', 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }
}
