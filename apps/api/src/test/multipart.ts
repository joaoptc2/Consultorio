/** One multipart part: a text field or a file. Parts are encoded in the given order. */
export type MultipartPart =
  | { name: string; value: string }
  | { name: string; filename: string; content: Buffer | string; contentType: string };

/** Encodes multipart/form-data for `app.inject` (payload + content-type header with boundary). */
export async function multipart(parts: MultipartPart[]): Promise<{ payload: Buffer; headers: { 'content-type': string } }> {
  const form = new FormData();
  for (const part of parts) {
    if ('filename' in part) {
      const bytes = typeof part.content === 'string' ? Buffer.from(part.content) : part.content;
      form.append(part.name, new Blob([new Uint8Array(bytes)], { type: part.contentType }), part.filename);
    } else {
      form.append(part.name, part.value);
    }
  }
  const encoded = new Response(form);
  const payload = Buffer.from(await encoded.arrayBuffer());
  return { payload, headers: { 'content-type': encoded.headers.get('content-type')! } };
}

/** Smallest valid PDF-looking bytes (magic number `%PDF-`), for upload tests. */
export const FAKE_PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
