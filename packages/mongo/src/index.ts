// MongoDB access (plan §B2: the official driver, no Mongoose; validation lives in the database).
export { createMongo, type MongoConfig, type ServiceMongo } from './client.js';
export { readClauseNames, refusalOf, type ClauseNames, type Refusal } from './refusal.js';
export { MongoServerError } from 'mongodb';
export type { ClientSession, Collection, Db, Filter } from 'mongodb';
