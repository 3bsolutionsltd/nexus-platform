import { isMainThread } from 'node:worker_threads';

export default async context => {
  context.payload.status = 'worker-updated';
  return { isMainThread, status: context.payload.status };
};
