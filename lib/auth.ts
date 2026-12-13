import { betterAuth } from "better-auth/minimal";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { MongoClient } from "mongodb";

const globalAuth = globalThis as typeof globalThis & { poftaAuthMongo?: MongoClient };
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error("MONGODB_URI este necesar pentru autentificare.");
if (!process.env.BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET este necesar pentru autentificare.");
const client = globalAuth.poftaAuthMongo ?? new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
globalAuth.poftaAuthMongo = client;
export const authDb = client.db(process.env.MONGODB_DB || "pofta");

export const auth = betterAuth({
  appName: "Poftă",
  baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  secret: process.env.BETTER_AUTH_SECRET,
  database: mongodbAdapter(authDb, { client }),
  emailAndPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 },
  user: { modelName: "authUsers" },
  account: { modelName: "authAccounts" },
  verification: { modelName: "authVerifications" },
  session: { modelName: "authSessions", expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24, cookieCache: { enabled: false } },
  rateLimit: {
    enabled: true, storage: "database", modelName: "authRateLimits", window: 60, max: 100,
    customRules: { "/sign-in/email": { window: 60, max: 10 }, "/sign-up/email": { window: 60, max: 5 } },
  },
  advanced: {
    cookiePrefix: "pofta",
    ipAddress: { ipAddressHeaders: process.env.AUTH_TRUSTED_IP_HEADER ? [process.env.AUTH_TRUSTED_IP_HEADER] : [] },
  },
});
