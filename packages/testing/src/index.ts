// Test support (plan §B5): throwaway servers made exactly as plan §B4 says, and fixtures that mint
// correct IDs. Never imported by code that runs in production.
export { mint, testContext, type Minted } from './fixtures.js';
export { startMinio, type TestMinio } from './minio.js';
export { MONGO_MODELS, startMongo, type MongoModel, type TestMongo } from './mongo.js';
export {
  startPostgres,
  type PostgresConnection,
  type PostgresModel,
  type TestPostgres,
} from './postgres.js';
export { REPO_ROOT } from './repo.js';
