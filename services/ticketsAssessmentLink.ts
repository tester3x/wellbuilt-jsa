// The ID locates a request. It does not grant access to an assessment.
export function ticketsAssessmentId(url: string | null): string | null {
  if (!url) return null;
  const match = /^jsaapp:\/\/offline-job\/?\?requestId=([A-Za-z0-9_-]{43})$/.exec(url);
  return match?.[1] ?? null;
}
