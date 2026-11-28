import type fs from "node:fs";

/**
 * Writes a buffer chunk to a Node `WriteStream`, waiting for `drain` if backpressure is signaled.
 */
export async function writeChunkWithBackpressure(
  stream: fs.WriteStream,
  chunk: Buffer,
): Promise<void> {
  if (stream.write(chunk)) {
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
      resolve();
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error("Write stream closed unexpectedly before draining"));
    };
    stream.once("drain", onDrain);
    stream.once("error", onError);
    stream.once("close", onClose);
  });
}

/**
 * Ends a `WriteStream` and resolves only after all buffered bytes have flushed (`finish`).
 */
export async function finalizeWriteStream(stream: fs.WriteStream): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      stream.off("finish", onFinish);
      stream.off("error", onError);
    };
    const onFinish = () => {
      cleanup();
      resolve();
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    stream.once("finish", onFinish);
    stream.once("error", onError);
    stream.end();
  });
}

/**
 * Destroys an open `WriteStream` cleanly so file descriptors are released before `.part` cleanup.
 */
export async function destroyWriteStreamQuietly(stream: fs.WriteStream | null): Promise<void> {
  if (!stream || stream.destroyed) {
    return;
  }
  await new Promise<void>((resolve) => {
    stream.once("close", () => resolve());
    stream.destroy();
  });
}
