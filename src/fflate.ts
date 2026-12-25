// workerd has no worker_threads, which fflate's asynchronous functions need.
import { gunzipSync, gzipSync, type FlateCallback } from "../upstream/node_modules/fflate";

export * from "../upstream/node_modules/fflate";

const deferred = (run: (data: Uint8Array) => Uint8Array) => (data: Uint8Array, callback: FlateCallback) => {
  let result: Uint8Array;
  try {
    result = run(data);
  } catch (error) {
    return callback(error as never, null as never);
  }
  callback(null, result);
};

export const gzip = deferred(gzipSync);
export const gunzip = deferred(gunzipSync);
