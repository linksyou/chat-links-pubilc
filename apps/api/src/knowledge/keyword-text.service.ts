import { Injectable } from '@nestjs/common';
import { Jieba } from '@node-rs/jieba';
import { dict } from '@node-rs/jieba/dict';

const CHINESE_PATTERN = /[\u3400-\u9fff]/;

@Injectable()
export class KeywordTextService {
  private readonly jieba = Jieba.withDict(dict);

  create(text: string): string {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (!normalized) return '';
    if (!CHINESE_PATTERN.test(normalized)) return normalized;

    return this.jieba
      .cutForSearch(normalized, true)
      .map((token) => token.trim())
      .filter(Boolean)
      .join(' ');
  }
}
