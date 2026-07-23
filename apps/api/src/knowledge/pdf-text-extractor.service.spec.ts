import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PdfTextExtractorService } from './pdf-text-extractor.service';

class StubPdfTextExtractor extends PdfTextExtractorService {
  requestedPages: number[] = [];

  protected async loadDocument() {
    return {
      numPages: 2,
      getPage: async (pageNumber: number) => {
        this.requestedPages.push(pageNumber);
        return {
          getTextContent: async () => ({
            items: pageNumber === 1
              ? [
                  { str: ' First ', hasEOL: false, height: 10, transform: [1, 0, 0, 1, 0, 100] },
                  { str: 'page ', hasEOL: true, height: 10, transform: [1, 0, 0, 1, 0, 100] },
                  { str: ' paragraph ', hasEOL: true, height: 10, transform: [1, 0, 0, 1, 0, 70] },
                ]
              : [{ str: 'Second page', hasEOL: true, height: 10, transform: [1, 0, 0, 1, 0, 100] }],
          }),
        };
      },
      destroy: async () => undefined,
    };
  }
}

test('extracts PDF text page by page and preserves page numbers', async () => {
  const service = new StubPdfTextExtractor();
  const pages = await service.extract(Buffer.from('%PDF-stub'));

  assert.deepEqual(service.requestedPages, [1, 2]);
  assert.deepEqual(pages.map((page) => page.pageNumber), [1, 2]);
  assert.equal(pages[0].text, 'First page\n\nparagraph');
  assert.equal(pages[1].text, 'Second page');
});

test('rejects PDFs with no extractable text using the explicit text-only message', async () => {
  class EmptyPdf extends PdfTextExtractorService {
    protected async loadDocument() {
      return {
        numPages: 1,
        getPage: async () => ({ getTextContent: async () => ({ items: [] }) }),
        destroy: async () => undefined,
      };
    }
  }

  await assert.rejects(() => new EmptyPdf().extract(Buffer.from('%PDF-stub')), /当前只支持文本型 PDF/);
});
