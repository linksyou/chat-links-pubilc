export type KnowledgeCitationPages = {
  title: string;
  pageStart: number | null;
  pageEnd: number | null;
};

export function formatKnowledgeCitation(result: KnowledgeCitationPages) {
  const start = result.pageStart;
  const end = result.pageEnd;
  if (start === null) {
    return result.title;
  }
  if (end !== null && end !== start) {
    return `${result.title}，第 ${start}-${end} 页`;
  }
  return `${result.title}，第 ${start} 页`;
}
