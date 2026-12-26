import { prisma } from "@/lib/prisma";
import {
  isStudioObjectStorageConfigured,
  studioPutObject,
} from "@/lib/studio-s3";

/** Upload a generated GLB to studio object storage and return the blob id. */
export async function persistStudioGlbBuffer(
  userId: string,
  buffer: Buffer,
  provenance?: {
    sourceNodeId?: string;
    sourceNodeType?: string;
    sourceNodeLabel?: string;
  }
): Promise<string | null> {
  if (!isStudioObjectStorageConfigured()) return null;
  if (!buffer.length) return null;

  const created = await prisma.studioBlob.create({
    data: {
      userId,
      s3Key: `${userId}/pending`,
      mimeType: "model/gltf-binary",
      byteSize: buffer.length,
      sourceNodeId: provenance?.sourceNodeId,
      sourceNodeType: provenance?.sourceNodeType ?? "threeDGen",
      sourceNodeLabel: provenance?.sourceNodeLabel ?? "3D Generation",
      mediaFieldKind: "outputModelDataUrl",
    },
  });
  const s3Key = `${userId}/${created.id}`;
  await prisma.studioBlob.update({
    where: { id: created.id },
    data: { s3Key },
  });
  await studioPutObject(s3Key, buffer, "model/gltf-binary");
  return created.id;
}
