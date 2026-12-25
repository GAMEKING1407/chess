import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scryptAsync = promisify(scrypt);
const APP_ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(APP_ROOT, "main");
const DB_PATH = resolve(process.env.DB_PATH || join(APP_ROOT, "data", "chess.sqlite"));
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 3000);
const SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 16 * 1024;
const COOKIE_NAME = "chess_session";

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

await mkdir(dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL,
    username_normalized TEXT NOT NULL UNIQUE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    wins INTEGER NOT NULL DEFAULT 0,
    draws INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    games INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expires_at ON sessions(expires_at);
`);

const DUMMY_SALT = randomBytes(16);
const DUMMY_HASH = await scryptAsync("not-a-user-password", DUMMY_SALT, 64);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(response, status, payload) {
  const body = payload === null ? "" : JSON.stringify(payload);
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(status === 204 ? undefined : body);
}

function sendError(response, status, message) {
  sendJson(response, status, { error: message });
}

function setSessionCookie(response, token, maxAgeSeconds = SESSION_DURATION_MS / 1000) {
  response.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}`,
  );
}

function getCookie(request, name) {
  const cookieHeader = request.headers.cookie || "";
  const prefix = `${name}=`;
  const value = cookieHeader.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return value ? value.slice(prefix.length) : null;
}

function getCurrentUser(request) {
  const token = getCookie(request, COOKIE_NAME);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;

  const tokenHash = createHash("sha256").update(token).digest("hex");
  const session = db.prepare(`
    SELECT users.id, users.username, users.wins, users.draws, users.losses, users.games, sessions.expires_at
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ?
  `).get(tokenHash);
  if (!session) return null;
  if (session.expires_at <= Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }
  return session;
}

function refreshSession(request, response) {
  const token = getCookie(request, COOKIE_NAME);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return;

  const tokenHash = createHash("sha256").update(token).digest("hex");
  db.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
    .run(Date.now() + SESSION_DURATION_MS, tokenHash);
  setSessionCookie(response, token);
}

function requireUser(request) {
  const user = getCurrentUser(request);
  if (!user) throw new HttpError(401, "Please log in to continue.");
  return user;
}

function publicUser(user) {
  return {
    username: user.username,
    wins: user.wins,
    draws: user.draws,
    losses: user.losses,
    games: user.games,
  };
}

async function readJson(request) {
  if (!request.headers["content-type"]?.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "Send request data as JSON.");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "Request body is too large.");
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "JSON request body must be an object.");
  }
  return body;
}

function validateOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return;
  const protocol = request.socket.encrypted ? "https" : "http";
  if (origin !== `${protocol}://${request.headers.host}`) {
    throw new HttpError(403, "Cross-origin requests are not allowed.");
  }
}

async function createSession(userId, response) {
  const now = Date.now();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .run(tokenHash, userId, now + SESSION_DURATION_MS);
  setSessionCookie(response, token);
}

async function handleApi(request, response, pathname) {
  if (pathname === "/api/me" && request.method === "GET") {
    const user = getCurrentUser(request);
    if (user) refreshSession(request, response);
    sendJson(response, 200, { user: user ? publicUser(user) : null });
    return;
  }

  if (request.method !== "POST") {
    throw new HttpError(405, "Method not allowed.");
  }
  validateOrigin(request);

  if (pathname === "/api/register") {
    const body = await readJson(request);
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!/^[A-Za-z0-9_-]{2,20}$/.test(username)) {
      throw new HttpError(400, "Username must be 2–20 characters using letters, numbers, underscores, or hyphens.");
    }
    if (password.length < 10 || password.length > 128) {
      throw new HttpError(400, "Password must be between 10 and 128 characters.");
    }

    const salt = randomBytes(16);
    const passwordHash = await scryptAsync(password, salt, 64);
    let result;
    try {
      result = db.prepare(`
        INSERT INTO users (username, username_normalized, password_salt, password_hash, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(username, username.toLowerCase(), salt.toString("hex"), passwordHash.toString("hex"), Date.now());
    } catch (error) {
      if (error.errcode === 2067 || error.errcode === 1555) {
        throw new HttpError(409, "That username is already registered.");
      }
      throw error;
    }

    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(result.lastInsertRowid);
    await createSession(user.id, response);
    sendJson(response, 201, { user: publicUser(user) });
    return;
  }

  if (pathname === "/api/login") {
    const body = await readJson(request);
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const user = db.prepare("SELECT * FROM users WHERE username_normalized = ?").get(username.toLowerCase());
    const salt = user ? Buffer.from(user.password_salt, "hex") : DUMMY_SALT;
    const expectedHash = user ? Buffer.from(user.password_hash, "hex") : DUMMY_HASH;
    const passwordHash = await scryptAsync(password, salt, 64);
    if (!user || !timingSafeEqual(passwordHash, expectedHash)) {
      throw new HttpError(401, "Username or password is incorrect.");
    }

    await createSession(user.id, response);
    sendJson(response, 200, { user: publicUser(user) });
    return;
  }

  if (pathname === "/api/logout") {
    const token = getCookie(request, COOKIE_NAME);
    if (token && /^[a-f0-9]{64}$/.test(token)) {
      const tokenHash = createHash("sha256").update(token).digest("hex");
      db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    }
    setSessionCookie(response, "", 0);
    sendJson(response, 204, null);
    return;
  }

  if (pathname === "/api/results") {
    const user = requireUser(request);
    const body = await readJson(request);
    if (!["win", "draw", "loss"].includes(body.result)) {
      throw new HttpError(400, "Result must be win, draw, or loss.");
    }
    const resultColumn = { win: "wins", draw: "draws", loss: "losses" }[body.result];
    db.prepare(`UPDATE users SET ${resultColumn} = ${resultColumn} + 1, games = games + 1 WHERE id = ?`)
      .run(user.id);
    const updatedUser = db.prepare("SELECT * FROM users WHERE id = ?").get(user.id);
    sendJson(response, 200, { user: publicUser(updatedUser) });
    return;
  }

  throw new HttpError(404, "API endpoint not found.");
}

async function serveStatic(request, response, pathname) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    throw new HttpError(405, "Method not allowed.");
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, "Invalid URL path.");
  }
  const relativePath = decodedPath === "/" ? "game.html" : decodedPath.slice(1);
  const filePath = resolve(PUBLIC_DIR, relativePath);
  const pathFromPublic = relative(PUBLIC_DIR, filePath);
  if (
    pathFromPublic === ".." ||
    pathFromPublic.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) ||
    isAbsolute(pathFromPublic)
  ) {
    throw new HttpError(404, "File not found.");
  }

  let fileInfo;
  try {
    fileInfo = await stat(filePath);
  } catch {
    throw new HttpError(404, "File not found.");
  }
  if (!fileInfo.isFile()) throw new HttpError(404, "File not found.");

  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
  };
  const content = await readFile(filePath);
  response.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Length": content.length,
    "Content-Type": contentTypes[extname(filePath).toLowerCase()] || "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(request.method === "HEAD" ? undefined : content);
}

const server = createServer(async (request, response) => {
  try {
    const requestHost = request.headers.host?.split(":")[0].toLowerCase();
    if (HOST === "127.0.0.1" && requestHost === "localhost") {
      const target = new URL(request.url, `http://${request.headers.host}`);
      target.hostname = HOST;
      response.writeHead(308, {
        "Cache-Control": "no-store",
        Location: target.href,
      });
      response.end();
      return;
    }

    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url.pathname);
    } else {
      await serveStatic(request, response, url.pathname);
    }
  } catch (error) {
    if (error instanceof HttpError) {
      sendError(response, error.status, error.message);
      return;
    }
    console.error("Request failed:", error);
    if (!response.headersSent) sendError(response, 500, "An unexpected server error occurred.");
    else response.destroy();
  }
});

server.on("error", (error) => {
  console.error("Could not start chess server:", error.message);
  db.close();
  process.exitCode = 1;
});

server.listen(PORT, HOST, () => {
  console.log(`Chess is running at http://${HOST}:${PORT}`);
  console.log(`Account database: ${DB_PATH}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
