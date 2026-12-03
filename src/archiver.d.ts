declare module 'archiver' {
  import type { Writable } from 'node:stream';

  export interface ArchiverError extends Error {
    code?: string;
    data?: unknown;
  }

  export interface ZipArchiveOptions {
    zlib?: {
      level?: number;
    };
  }

  export class ZipArchive {
    constructor(options?: ZipArchiveOptions);
    on(event: 'warning', listener: (warn: ArchiverError) => void): this;
    on(event: 'error', listener: (err: ArchiverError) => void): this;
    on(event: string, listener: (...args: unknown[]) => void): this;
    pipe(destination: Writable): Writable;
    append(source: string | Buffer, data: { name: string }): this;
    file(filename: string, data: { name: string }): this;
    finalize(): Promise<void>;
    abort(): void;
  }
}
