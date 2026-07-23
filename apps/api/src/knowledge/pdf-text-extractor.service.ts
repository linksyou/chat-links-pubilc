import { BadRequestException, Injectable } from '@nestjs/common';

export type ExtractedPage = {
  pageNumber: number;
  text: string;
};

type PdfTextItem = {
  str: string;
  hasEOL: boolean;
  height: number;
  transform: number[];
};

type PdfDocument = {
  numPages: number;
  getPage(pageNumber: number): Promise<{
    getTextContent(): Promise<{ items: Array<PdfTextItem | { type: string }> }>;
  }>;
  destroy(): Promise<void>;
};

@Injectable()
export class PdfTextExtractorService {
  async extract(buffer: Buffer): Promise<ExtractedPage[]> {
    const document = await this.loadDocument(new Uint8Array(buffer));
    try {
      const pages: ExtractedPage[] = [];
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        const page = await document.getPage(pageNumber);
        const content = await page.getTextContent();
        pages.push({
          pageNumber,
          text: this.cleanPageItems(content.items),
        });
      }

      if (!pages.some((page) => page.text.length > 0)) {
        throw new BadRequestException('当前只支持文本型 PDF');
      }
      return pages;
    } finally {
      await document.destroy();
    }
  }

  cleanPageItems(items: Array<PdfTextItem | { type: string }>): string {
    const lines: string[] = [];
    let line = '';
    let previousY: number | undefined;
    let previousHeight = 0;

    const flushLine = () => {
      const cleaned = line.replace(/[ \t\f\v]+/g, ' ').trim();
      if (cleaned) lines.push(cleaned);
      line = '';
    };

    for (const item of items) {
      if (!('str' in item)) continue;
      const y = Number(item.transform?.[5]);
      if (
        lines.length > 0 &&
        lines.at(-1) !== '' &&
        previousY !== undefined &&
        Number.isFinite(y) &&
        Math.abs(previousY - y) > Math.max(previousHeight, item.height, 1) * 1.6
      ) {
        flushLine();
        if (lines.at(-1) !== '') lines.push('');
      }

      const text = item.str.replace(/[ \t\f\v]+/g, ' ').trim();
      if (text) line += `${line ? ' ' : ''}${text}`;
      if (item.hasEOL) flushLine();
      if (Number.isFinite(y)) previousY = y;
      previousHeight = item.height;
    }
    flushLine();

    return lines.join('\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  protected async loadDocument(data: Uint8Array): Promise<PdfDocument> {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loadingTask = getDocument({ data, useWorkerFetch: false });
    const document = await loadingTask.promise;
    return {
      numPages: document.numPages,
      getPage: (pageNumber) => document.getPage(pageNumber) as unknown as ReturnType<PdfDocument['getPage']>,
      destroy: () => loadingTask.destroy(),
    };
  }
}
