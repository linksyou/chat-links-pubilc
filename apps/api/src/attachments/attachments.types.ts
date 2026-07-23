export type AttachmentKindResponse = 'image' | 'pdf' | 'other';

export type AttachmentResponse = {
  id: string;
  originalName: string;
  mimeType: string;
  byteSize: number;
  kind: AttachmentKindResponse;
  createdAt: Date;
  updatedAt: Date;
};

