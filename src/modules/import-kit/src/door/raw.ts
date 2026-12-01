import { Buffer } from 'node:buffer';
import type { ParsedRecord, ReaderLimits, SourceBundle } from '../types.ts';
import { limitsFor, RecordCollector, safeValue, textId } from '../readers/records.ts';
import { fail } from '../readers/errors.ts';
import { removeCredentials } from '../provenance/credentials.ts';
import { DoorError } from './protocol.ts';
import type { ImportDoorRawRuntimeOptions } from './types.ts';
import type { UploadRow } from './uploads.ts';

/** Upload custody is already verified. Never decode it before the seed reads it. */
export async function readRawSource(options: ImportDoorRawRuntimeOptions, upload: Pick<UploadRow, 'name' | 'bundle_sha256' | 'total_bytes'>,
  bytes: Uint8Array, namespace: string, limits: ReaderLimits): Promise<{source: SourceBundle; liveCredentialsRemoved: boolean}> {
  const bounded = limitsFor(limits), location = {artifact: upload.name};
  textId(upload.name); safeValue(upload.name);
  if (bytes.byteLength > bounded.maxBytes) fail('SOURCE_BYTE_LIMIT',location);
  // Snapshot custody before the callback, whose working buffer may be mutated.
  const base64 = Buffer.from(bytes).toString('base64');
  let records: ParsedRecord[];
  try {
    records = await options.readRaw({bytes:Uint8Array.from(bytes),name:upload.name,sha256:upload.bundle_sha256,size:upload.total_bytes},Object.freeze({...bounded}));
  } catch (error) {
    if (error instanceof DoorError) throw error;
    fail('SOURCE_RAW_READER_FAILED',location);
  }
  if (!Array.isArray(records)) fail('INVALID_PARSED_RECORDS',location);
  if (records.length > bounded.maxRecords) fail('SOURCE_RECORD_LIMIT',location);
  // A credential in one row may also occur in another row's mapped fields.
  const secrets = new Set<string>();
  try {
    for (const record of records) for (const value of removeCredentials(record.payload).secrets) secrets.add(value);
  } catch { fail('INVALID_OR_CREDENTIAL_SOURCE_DATA',location); }
  const removedValues = [...secrets];
  safeValue(upload.name,removedValues,location);
  const collector = new RecordCollector(namespace,bounded,[]);
  collector.add(records,location,upload.bundle_sha256,{secrets:removedValues});
  collector.bundle.artifacts.push({name:upload.name,sha256:upload.bundle_sha256,size:upload.total_bytes,
    original:collector.credentialsRemoved ? {status:'unavailable',reason:'credentials-removed'} : {status:'available',base64}});
  return {source:collector.bundle,liveCredentialsRemoved:collector.liveCredentialsRemoved};
}
