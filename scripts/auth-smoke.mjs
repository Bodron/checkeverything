import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { MongoClient } from "mongodb";
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());
const base = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000");
if (!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) throw new Error("Testul de autentificare rulează numai împotriva serverului local.");
if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI lipsește.");
const mongo = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
const db = mongo.db(process.env.MONGODB_DB || "pofta");
const email = `auth-smoke-${randomBytes(8).toString("hex")}@example.invalid`;
const password = randomBytes(24).toString("base64url");
let cookie = "";
async function post(path, body, origin = base.origin, withCookie = false) {
  return fetch(new URL(`/api/auth/${path}`, base), { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, ...(withCookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
}
function readCookies(response) {
  return response.headers.getSetCookie().map((entry) => entry.split(";")[0]).join("; ");
}
try {
  const anonymous = await fetch(new URL("/cont", base), { redirect: "manual" });
  assert.equal(anonymous.status, 307);
  assert.equal(anonymous.headers.get("location"), "/conectare");
  console.log("PASS accesul anonim la cont este redirecționat");

  const rejectedOrigin = await post("sign-in/email", { email, password }, "https://untrusted.example.invalid");
  assert.equal(rejectedOrigin.status, 403);
  console.log("PASS cererile de autentificare din alte origini sunt respinse");

  const weak = await post("sign-up/email", { name: "Smoke test", email, password: "short" });
  assert.equal(weak.status, 400);
  const created = await post("sign-up/email", { name: "Smoke test", email, password });
  assert.equal(created.status, 200);
  const cookies = created.headers.getSetCookie();
  assert.ok(cookies.some((value) => /HttpOnly/i.test(value) && /SameSite=Lax/i.test(value)));
  cookie = readCookies(created);
  const createdBody = await created.json();
  assert.ok(createdBody.user?.id);
  assert.ok(!JSON.stringify(createdBody).includes(password));
  const duplicate = await post("sign-up/email", { name: "Smoke duplicate", email: email.toUpperCase(), password });
  assert.equal(duplicate.status, 422);
  console.log("PASS aceeași adresă de email nu poate crea două conturi");
  console.log("PASS înregistrarea creează sesiune cu cookie HttpOnly și respinge parole scurte");

  const user = await db.collection("authUsers").findOne({ email });
  assert.ok(user);
  const accounts = await db.collection("authAccounts").find({ $or: [{ userId: user._id }, { userId: user._id.toString() }] }).toArray();
  assert.equal(accounts.length, 1);
  assert.ok(accounts[0].password && accounts[0].password !== password && !accounts[0].password.includes(password));
  assert.equal(user.password, undefined);
  console.log("PASS baza de date păstrează hash-ul, fără parolă în clar");

  const session = await fetch(new URL("/api/auth/get-session", base), { headers: { Cookie: cookie } }).then((response) => response.json());
  assert.equal(session.user.id, createdBody.user.id);
  const privatePage = await fetch(new URL("/cont", base), { headers: { Cookie: cookie }, redirect: "manual" });
  assert.equal(privatePage.status, 200);
  assert.ok((await privatePage.text()).includes(email));
  console.log("PASS sesiunea persistă între cereri și permite accesul la cont");

  assert.equal((await post("sign-out", {}, base.origin, true)).status, 200);
  const expired = await fetch(new URL("/api/auth/get-session", base), { headers: { Cookie: cookie } }).then((response) => response.json());
  assert.equal(expired, null);
  console.log("PASS deconectarea invalidează cookie-ul vechi pe server");

  const wrong = await post("sign-in/email", { email, password: `${password}wrong` });
  assert.equal(wrong.status, 401);
  const correct = await post("sign-in/email", { email: email.toUpperCase(), password, rememberMe: false });
  assert.equal(correct.status, 200);
  const sessionCookie = correct.headers.getSetCookie().find((entry) => entry.startsWith("pofta.session_token="));
  assert.ok(sessionCookie && !/Max-Age=|Expires=/i.test(sessionCookie));
  cookie = readCookies(correct);
  console.log("PASS parola greșită este respinsă, iar reconectarea normalizează emailul");
  assert.equal((await post("sign-out", {}, base.origin, true)).status, 200);

  let throttled = false;
  for (let attempt = 0; attempt < 12; attempt++) {
    const response = await post("sign-in/email", { email, password: `${password}wrong` });
    if (response.status === 429) { throttled = true; break; }
    assert.equal(response.status, 401);
  }
  assert.ok(throttled);
  console.log("PASS încercările repetate sunt limitate");
} finally {
  const user = await db.collection("authUsers").findOne({ email });
  if (user) {
    const selector = { $or: [{ userId: user._id }, { userId: user._id.toString() }] };
    await db.collection("authSessions").deleteMany(selector);
    await db.collection("authAccounts").deleteMany(selector);
    await db.collection("authUsers").deleteOne({ _id: user._id, email });
    console.log("CLEANUP contul temporar și sesiunile lui au fost eliminate");
  }
  await mongo.close();
}
