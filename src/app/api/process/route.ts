import { FileFailure, assertSameOrigin, parseContentType, parseFilenameHeader, readBoundedBody } from "@/lib/admission";
import { buildOutputPackage } from "@/lib/serialize";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Builder = typeof buildOutputPackage;

const json = (body: unknown, status: number) => Response.json(body, {
  status,
  headers: { "Cache-Control": "no-store" },
});

export async function handleProcessRequest(
  request: Request,
  clock: () => Date = () => new Date(),
  builder: Builder = buildOutputPackage,
): Promise<Response> {
  try {
    assertSameOrigin(request.headers.get("host"), request.headers.get("origin"));
  } catch {
    return json({ error: { code: "REQUEST_REJECTED", message: "The request was rejected." } }, 403);
  }
  try {
    const filename = parseFilenameHeader(request.headers.get("x-source-filename-b64"));
    parseContentType(request.headers.get("content-type"));
    const bytes = await readBoundedBody(request.body, request.headers.get("content-length"));
    const output = builder(bytes, filename, clock);
    return json({
      filenames: output.filenames,
      result: output.result,
      outputs: {
        northstarImportCsvBase64: Buffer.from(output.northstarImportCsv, "utf8").toString("base64"),
        exceptionsSafeCsvBase64: Buffer.from(output.exceptionsSafeCsv, "utf8").toString("base64"),
        reconciliationJsonBase64: Buffer.from(output.reconciliationJson, "utf8").toString("base64"),
      },
    }, 200);
  } catch (error) {
    if (error instanceof FileFailure) {
      return json({ error: { code: error.code, message: "The file could not be processed." } }, 400);
    }
    return json({ error: { code: "INTERNAL_PROCESSING_ERROR", message: "The file could not be processed." } }, 500);
  }
}

export async function POST(request: Request): Promise<Response> {
  return handleProcessRequest(request);
}
