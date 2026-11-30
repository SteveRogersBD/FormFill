export interface ResumePdf { bytes: Uint8Array; name: string; }

export function resumePdfName(name: string): string {
  return `${name.trim().replace(/\.pdf$/i, '').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 100) || 'Resume'}.pdf`;
}
