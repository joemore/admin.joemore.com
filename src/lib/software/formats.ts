import { MediaError } from "../media/types";
import { plainFilename } from "../media/validation";
import { hashSoftwareZip } from "./verify-zip";

type SoftwareFormat = {
  extension: string;
  mime: string;
  aliases: string[];
  verify: typeof hashSoftwareZip;
};

// Each software format supplies a verifier that streams the original customer bytes.
const allowed = new Map<string, SoftwareFormat>([
  ["zip", { extension: "zip", mime: "application/zip", aliases: ["application/x-zip-compressed", "application/octet-stream"], verify: hashSoftwareZip }],
]);

export function softwareFormat(extension: string): SoftwareFormat {
  const format = allowed.get(extension);
  if (!format) throw new MediaError("This software package format is not allowed. Choose a ZIP file.");
  return format;
}

export function validateSoftwarePackage(input: Record<string, unknown>, maxFileSize: number) {
  const filename = plainFilename(input.filename);
  const extension = /\.([^.]+)$/.exec(filename)?.[1].toLowerCase() || "";
  const format = softwareFormat(extension);
  if (input.mimeType != null && input.mimeType !== "" &&
      (typeof input.mimeType !== "string" || ![format.mime, ...format.aliases].includes(input.mimeType.toLowerCase()))) {
    throw new MediaError("The file's MIME type does not match its software package format.");
  }
  if (typeof input.sizeBytes !== "number" || !Number.isSafeInteger(input.sizeBytes) || input.sizeBytes <= 0 || input.sizeBytes > maxFileSize) {
    throw new MediaError(`File size must be between 1 and ${maxFileSize} bytes.`);
  }
  return { filename, sizeBytes: input.sizeBytes, format };
}
