export type SessionResponse = {
  id: string;
  title: string;
  customTitle: string | null;
  preview: string;
  activeMessageId: string | null;
  createdAt: Date;
  updatedAt: Date;
};
