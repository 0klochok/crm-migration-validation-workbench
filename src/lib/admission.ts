export const MAX_FILE_BYTES = 1_048_576;

export class FileFailure extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "FileFailure";
  }
}

const fail = (code: string): never => {
  throw new FileFailure(code);
};

export function parseFilenameHeader(value: string | null): string {
  if (!value || value.includes("=") || !/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) {
    return fail("FILE_NAME_INVALID");
  }
  let bytes: Buffer;
  try {
    bytes = Buffer.from(value, "base64url");
  } catch {
    return fail("FILE_NAME_INVALID");
  }
  if (bytes.toString("base64url") !== value) return fail("FILE_NAME_INVALID");
  let name: string;
  try {
    name = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return fail("FILE_NAME_INVALID");
  }
  if (
    Array.from(name).length > 128 ||
    name === "." ||
    name === ".." ||
    /[\\/\u0000-\u001f\u007f]/.test(name) ||
    !/\.csv$/i.test(name)
  ) return fail("FILE_NAME_INVALID");
  return name;
}

export function parseContentType(value: string | null): true {
  if (!value) return fail("FILE_TYPE_INVALID");
  const parts = value.split(";").map((part) => part.trim());
  if (parts[0]?.toLowerCase() !== "text/csv") return fail("FILE_TYPE_INVALID");
  if (parts.length === 1) return true;
  if (parts.length !== 2 || !/^charset=utf-8$/i.test(parts[1] ?? "")) {
    return fail("FILE_TYPE_INVALID");
  }
  return true;
}

export function assertSameOrigin(host: string | null, origin: string | null): void {
  if (host !== "127.0.0.1:3000" || origin !== "http://127.0.0.1:3000") {
    fail("REQUEST_ORIGIN_INVALID");
  }
}

export async function readBoundedBody(
  stream: ReadableStream<Uint8Array> | null,
  contentLength: string | null,
): Promise<Uint8Array> {
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > MAX_FILE_BYTES) {
    fail("FILE_TOO_LARGE");
  }
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_FILE_BYTES) {
        await reader.cancel();
        fail("FILE_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}
