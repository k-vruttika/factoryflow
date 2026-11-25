import { finished } from 'node:stream/promises';
import mongoose from 'mongoose';

/** GridFS bucket on the current connection (product images now; reports and models later). */
const bucket = (bucketName) =>
  new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName });

/** Store a buffer; resolves to the new file's ObjectId. */
export async function putFile(bucketName, buffer, { filename, contentType, metadata = {} }) {
  const upload = bucket(bucketName).openUploadStream(filename, {
    metadata: { contentType, ...metadata },
  });
  upload.end(buffer);
  await finished(upload);
  return upload.id;
}

export const openFile = (bucketName, id) =>
  bucket(bucketName).openDownloadStream(new mongoose.Types.ObjectId(String(id)));

/** Delete a file; a file that is already gone is not an error. */
export async function deleteFile(bucketName, id) {
  if (!id) return;
  try {
    await bucket(bucketName).delete(new mongoose.Types.ObjectId(String(id)));
  } catch (err) {
    if (!/not found/i.test(err.message)) throw err;
  }
}

/** Content type from the first bytes, so a file's claimed type cannot lie (no SVG: scripts). */
export function sniffImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}
