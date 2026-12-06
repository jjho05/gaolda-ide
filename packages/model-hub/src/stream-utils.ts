import fs from "node:fs";

/**
 * Managed file `WriteStream` wrapper that attaches a persistent `'error'` listener
 * immediately upon creation so async `open`/`write` errors never cause uncaught
 * `ERR_UNHANDLED_ERROR` crashes and always wait for full descriptor closure before rename.
 */
export interface TrackedFileWriter {
  write(chunk: Buffer): Promise<void>;
  finalize(): Promise<void>;
  destroy(): Promise<void>;
}

/**
 * Opens a tracked `fs.WriteStream` at `filePath` with persistent error/close tracking.
 */
export function createTrackedFileWriter(
  filePath: string,
  options?: { flags?: "w" | "a" },
): TrackedFileWriter {
  const stream = fs.createWriteStream(filePath, { flags: options?.flags ?? "w" });
  let streamError: Error | null = null;
  let finished = false;
  let closed = false;

  const recordError = (err: Error) => {
    if (streamError === null) {
      streamError = err;
    }
  };

  stream.on("error", recordError);
  stream.once("finish", () => {
    finished = true;
  });
  stream.once("close", () => {
    closed = true;
  });

  const getFailure = (): Error | null => {
    if (streamError !== null) {
      return streamError;
    }
    if (stream.errored) {
      return stream.errored;
    }
    return null;
  };

  return {
    async write(chunk: Buffer): Promise<void> {
      const existingError = getFailure();
      if (existingError !== null) {
        throw existingError;
      }
      if (closed || stream.closed || stream.destroyed || stream.writableEnded) {
        throw new Error("Write stream is closed and cannot accept more chunks");
      }

      const canContinue = stream.write(chunk);
      const syncError = getFailure();
      if (syncError !== null) {
        throw syncError;
      }
      if (canContinue) {
        return;
      }

      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          stream.off("drain", onDrain);
          stream.off("error", onError);
          stream.off("close", onClose);
        };
        const onDrain = () => {
          cleanup();
          const err = getFailure();
          if (err !== null) {
            reject(err);
          } else {
            resolve();
          }
        };
        const onError = (err: Error) => {
          cleanup();
          reject(err);
        };
        const onClose = () => {
          cleanup();
          reject(getFailure() ?? new Error("Write stream closed unexpectedly before draining"));
        };
        stream.once("drain", onDrain);
        stream.once("error", onError);
        stream.once("close", onClose);
      });
    },

    async finalize(): Promise<void> {
      const existingError = getFailure();
      if (existingError !== null) {
        throw existingError;
      }
      if (closed || stream.closed) {
        if (finished) {
          return;
        }
        throw new Error("Write stream closed unexpectedly before finalizing");
      }
      if (stream.destroyed) {
        throw new Error("Write stream was destroyed before finalizing");
      }

      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          stream.off("finish", onFinish);
          stream.off("error", onError);
          stream.off("close", onClose);
        };
        const tryResolve = () => {
          const err = getFailure();
          if (err !== null) {
            cleanup();
            reject(err);
            return;
          }
          if (finished && (closed || stream.closed)) {
            cleanup();
            resolve();
          }
        };
        const onFinish = () => {
          finished = true;
          tryResolve();
        };
        const onError = (err: Error) => {
          cleanup();
          reject(err);
        };
        const onClose = () => {
          closed = true;
          const err = getFailure();
          if (err !== null) {
            cleanup();
            reject(err);
            return;
          }
          if (finished) {
            cleanup();
            resolve();
            return;
          }
          cleanup();
          reject(new Error("Write stream closed unexpectedly before finishing flush"));
        };
        stream.once("finish", onFinish);
        stream.once("error", onError);
        stream.once("close", onClose);
        if (!stream.writableEnded) {
          stream.end();
        } else {
          tryResolve();
        }
      });
    },

    async destroy(): Promise<void> {
      if (closed || stream.closed) {
        return;
      }
      await new Promise<void>((resolve) => {
        const onClose = () => {
          closed = true;
          resolve();
        };
        stream.once("close", onClose);
        if (!stream.destroyed) {
          stream.destroy();
        }
      });
    },
  };
}
