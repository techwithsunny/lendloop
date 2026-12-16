// Reads a body as text, and stops as soon as it is longer than `maxBytes`. Returns null then.
// `request.text()` would read all of it first, however much the other end sends. It would also
// quietly drop a byte-order mark and patch up bytes that aren't UTF-8, so the text would no
// longer be what was sent. This decoder keeps the mark and throws on bad bytes, which means the
// text turns back into exactly the bytes received, and a signature over it is a signature over
// them.
export async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<string | null> {
  if (body === null) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}
