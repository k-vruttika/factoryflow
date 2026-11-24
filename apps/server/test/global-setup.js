import { MongoMemoryReplSet } from 'mongodb-memory-server';

/** One in-memory replica set (transactions need one) shared by all test files. */
export default async function globalSetup() {
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  globalThis.__MONGO_REPLSET__ = replSet;
  process.env.TEST_MONGO_URI = replSet.getUri();
}
