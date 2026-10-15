export default async context => {
  context.payload.status = 'process-updated';
  return { pid: process.pid, status: context.payload.status };
};
