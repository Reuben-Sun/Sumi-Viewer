export type MComicErrorCode =
  | 'BAD_MAGIC'
  | 'NO_VALID_HEADER'
  | 'UNSUPPORTED_VERSION'
  | 'BAD_BLOCK'
  | 'CHECKSUM'
  | 'BAD_TABLE'
  | 'OUT_OF_RANGE'
  | 'CODEC'
  | 'READ_ONLY'
  | 'IO'
  | 'INVALID_ARG';

export class MComicError extends Error {
  constructor(public code: MComicErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = 'MComicError';
  }
}
