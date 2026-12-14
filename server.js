"use strict";

const http = require("node:http");
const { createHash, randomBytes, timingSafeEqual } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { directions, cohorts, tasks, assignments, rewards } = require("./catalog.js");

const host = process.env.ODK_HOST || "127.0.0.1";
const port = Number(process.env.ODK_PORT || 8080);
const configuredKey = process.env.ODK_CURATOR_KEY;
const curatorKey = configuredKey || randomBytes(18).toString("base64url");
const digest = value => createHash("sha256").update(value).digest();
const curatorDigest = digest(curatorKey);
const db = new DatabaseSync(process.env.ODK_DB || path.join(__dirname, "odk-data.sqlite"));
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS participants (
    id INTEGER PRIMARY KEY, alias TEXT NOT NULL, cohort TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS work (
    id INTEGER PRIMARY KEY, task TEXT NOT NULL, text TEXT NOT NULL, points INTEGER NOT NULL,
    submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, approved_at TEXT
  );
  CREATE TABLE IF NOT EXISTS work_participants (
    work_id INTEGER NOT NULL REFERENCES work(id), participant INTEGER NOT NULL REFERENCES participants(id),
    task TEXT NOT NULL, PRIMARY KEY (participant, task)
  );
  CREATE INDEX IF NOT EXISTS work_members ON work_participants(work_id);
  CREATE TABLE IF NOT EXISTS exchanges (
    participant INTEGER NOT NULL REFERENCES participants(id), reward TEXT NOT NULL, cost INTEGER NOT NULL,
    PRIMARY KEY (participant, reward)
  );
  CREATE TABLE IF NOT EXISTS activity (
    id INTEGER PRIMARY KEY, participant INTEGER NOT NULL REFERENCES participants(id),
    action TEXT NOT NULL, direction TEXT NOT NULL, occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

const publicFiles = new Set(["/index.html", "/app.js", "/catalog.js", "/style.css"]);
const contentTypes = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".jpg": "image/jpeg",
  ".webp": "image/webp", ".png": "image/png", ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8" };

function problem(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function respond(response, status, data, headers = {}) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  response.end(JSON.stringify(data));
}

async function payload(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers["content-type"] || "")) {
    problem(415, "Ожидается запрос в формате JSON.");
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 40000) problem(413, "Слишком большой запрос.");
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { problem(400, "Не удалось прочитать запрос."); }
  if (!data || typeof data !== "object" || Array.isArray(data)) problem(400, "Некорректный запрос.");
  return data;
}

function participant(request) {
  const token = (request.headers.cookie || "").match(/(?:^|;\s*)odk_session=([\w-]{43})(?:;|$)/)?.[1];
  return token && db.prepare("SELECT id, alias, cohort, code FROM participants WHERE token = ?").get(digest(token).toString("hex"));
}

function requireCurator(request) {
  const provided = (request.headers.authorization || "").match(/^Bearer (.{1,256})$/)?.[1];
  if (!provided || !timingSafeEqual(digest(provided), curatorDigest)) problem(401, "Введите действующий ключ куратора.");
}

function transaction(action) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function profileState(user) {
  if (!user) return { profile: null, submissions: {}, redeemed: [], points: 0 };
  const works = db.prepare(`SELECT w.task, w.text, w.points, w.approved_at FROM work w
    JOIN work_participants m ON m.work_id = w.id WHERE m.participant = ?`).all(user.id);
  const exchanges = db.prepare("SELECT reward, cost FROM exchanges WHERE participant = ?").all(user.id);
  const submissions = Object.fromEntries(works.map(row => [row.task, {
    text: row.text, approved: !!row.approved_at, points: row.points,
  }]));
  return { profile: user, submissions, redeemed: exchanges.map(row => row.reward),
    points: works.reduce((sum, row) => sum + (row.approved_at ? row.points : 0), 0) };
}

function record(user, action, direction) {
  db.prepare("INSERT INTO activity(participant, action, direction) VALUES (?, ?, ?)").run(user.id, action, direction);
}

function submit(user, data) {
  const task = typeof data.task === "string" && Object.hasOwn(tasks, data.task) ? tasks[data.task] : null;
  const text = typeof data.text === "string" ? data.text.trim() : "";
  if (!task || assignments[task.directionId][user.cohort] !== data.task || !text || text.length > 5000) {
    problem(400, "Выбери задание своего профиля и добавь результат до 5000 символов.");
  }
  transaction(() => {
    const existing = db.prepare("SELECT task FROM work_participants WHERE participant = ? AND task = ?");
    if (existing.get(user.id, data.task)) return;
    let partner;
    if (task.joint) {
      const code = typeof data.partner === "string" ? data.partner.trim().toUpperCase() : "";
      partner = db.prepare("SELECT id, cohort FROM participants WHERE code = ?").get(code);
      if (!partner || ![user.cohort, partner.cohort].includes("school") ||
          ![user.cohort, partner.cohort].includes("specialist")) {
        problem(400, "Для совместной работы нужен код участника другой роли: школьника или молодого специалиста.");
      }
      if (existing.get(partner.id, data.task)) problem(409, "У этого участника уже есть совместная работа по заданию.");
    }
    const { lastInsertRowid: workId } = db.prepare("INSERT INTO work(task, text, points) VALUES (?, ?, ?)").run(data.task, text, task.points);
    const member = db.prepare("INSERT INTO work_participants(work_id, participant, task) VALUES (?, ?, ?)");
    member.run(workId, user.id, data.task);
    if (partner) member.run(workId, partner.id, data.task);
  });
  return profileState(user);
}

function rating(user) {
  return db.prepare(`SELECT p.id, p.alias, COALESCE(SUM(CASE WHEN w.approved_at IS NOT NULL THEN w.points ELSE 0 END), 0) AS score
    FROM participants p LEFT JOIN work_participants m ON m.participant = p.id LEFT JOIN work w ON w.id = m.work_id
    GROUP BY p.id ORDER BY score DESC, p.id`).all().map(row => ({
    name: row.alias, score: row.score, you: row.id === user?.id,
  }));
}

function dashboard() {
  const people = db.prepare("SELECT cohort, COUNT(*) AS count FROM participants GROUP BY cohort").all();
  const entries = db.prepare("SELECT direction, action, COUNT(*) AS count FROM activity GROUP BY direction, action").all();
  const works = db.prepare(`SELECT w.id, w.task, w.text, w.approved_at, w.submitted_at,
    GROUP_CONCAT(p.alias, ' · ') AS members
    FROM work w JOIN work_participants m ON m.work_id = w.id JOIN participants p ON p.id = m.participant
    GROUP BY w.id ORDER BY w.submitted_at DESC, w.id DESC`).all();
  const directionsReport = directions.map(([id, title]) => {
    const work = works.filter(row => tasks[row.task].directionId === id);
    return { title, spins: entries.find(row => row.direction === id && row.action === "spin")?.count || 0,
      scans: entries.find(row => row.direction === id && row.action === "scan")?.count || 0,
      sent: work.length, approved: work.filter(row => row.approved_at).length };
  });
  return {
    total: people.reduce((sum, row) => sum + row.count, 0),
    active: db.prepare(`SELECT COUNT(*) AS count FROM participants p
      WHERE EXISTS (SELECT 1 FROM activity a WHERE a.participant = p.id)
         OR EXISTS (SELECT 1 FROM work_participants m WHERE m.participant = p.id)`).get().count,
    approved: works.filter(row => row.approved_at).length,
    joint: works.filter(row => tasks[row.task].joint).length,
    cohorts: Object.keys(cohorts).map(id => ({ label: cohorts[id], count: people.find(row => row.cohort === id)?.count || 0 })),
    queue: works.filter(row => !row.approved_at).map(({ id, task, text, members, submitted_at: date }) => ({ id, task, text, members, date })),
    directions: directionsReport,
  };
}

async function api(request, response, pathname) {
  const user = participant(request);
  if (request.method === "GET") {
    if (pathname === "/api/me") return respond(response, 200, profileState(user));
    if (pathname === "/api/rating") return respond(response, 200, rating(user));
    if (pathname === "/api/curator") {
      requireCurator(request);
      return respond(response, 200, dashboard());
    }
    problem(404, "Раздел не найден.");
  }
  if (request.method !== "POST") problem(405, "Метод не поддерживается.");
  const origin = request.headers.origin;
  if (origin && (!URL.canParse(origin) || new URL(origin).host !== request.headers.host)) {
    problem(403, "Источник запроса не совпадает с адресом сайта.");
  }
  const data = await payload(request);
  if (pathname === "/api/profile") {
    if (user) return respond(response, 200, profileState(user));
    const alias = typeof data.alias === "string" ? data.alias.trim().replace(/\s+/gu, " ") : "";
    if (!/^[\p{L}\p{N} _.-]{2,35}$/u.test(alias) || typeof data.cohort !== "string" || !Object.hasOwn(cohorts, data.cohort)) {
      problem(400, "Укажи псевдоним из 2–35 букв или цифр и выбери категорию.");
    }
    const token = randomBytes(32).toString("base64url");
    const code = randomBytes(6).toString("hex").toUpperCase();
    const { lastInsertRowid: id } = db.prepare("INSERT INTO participants(alias, cohort, code, token) VALUES (?, ?, ?, ?)")
      .run(alias, data.cohort, code, digest(token).toString("hex"));
    return respond(response, 201, profileState({ id, alias, cohort: data.cohort, code }),
      { "Set-Cookie": `odk_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` });
  }
  if (pathname === "/api/approve") {
    requireCurator(request);
    if (!Number.isSafeInteger(data.id)) problem(400, "Номер работы недействителен.");
    db.prepare("UPDATE work SET approved_at = CURRENT_TIMESTAMP WHERE id = ? AND approved_at IS NULL").run(data.id);
    return respond(response, 200, dashboard());
  }
  if (!user) problem(401, "Сначала создай профиль участника.");
  if (pathname === "/api/submit") return respond(response, 200, submit(user, data));
  if (pathname === "/api/activity") {
    if (!["spin", "scan"].includes(data.action) || typeof data.direction !== "string" || !Object.hasOwn(assignments, data.direction)) {
      problem(400, "Неизвестное направление.");
    }
    record(user, data.action, data.direction);
    return respond(response, 200, { ok: true });
  }
  if (pathname === "/api/redeem") {
    const reward = rewards.find(([id]) => id === data.reward);
    if (!reward) problem(400, "Награда не найдена.");
    transaction(() => {
      const exchanges = db.prepare("SELECT reward, cost FROM exchanges WHERE participant = ?").all(user.id);
      if (exchanges.some(row => row.reward === reward[0])) return;
      const available = profileState(user).points - exchanges.reduce((sum, row) => sum + row.cost, 0);
      if (available < reward[2]) problem(409, "На балансе пока недостаточно баллов.");
      db.prepare("INSERT INTO exchanges(participant, reward, cost) VALUES (?, ?, ?)").run(user.id, reward[0], reward[2]);
    });
    return respond(response, 200, profileState(user));
  }
  problem(404, "Раздел не найден.");
}

const server = http.createServer(async (request, response) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  try {
    let pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (pathname.startsWith("/api/")) return await api(request, response, pathname);
    if (request.method !== "GET") problem(405, "Метод не поддерживается.");
    if (pathname === "/") pathname = "/index.html";
    const asset = /^\/assets\/[\w.-]+\.(?:svg|jpg|webp|png|ttf|txt)$/i.test(pathname);
    if (!asset && !publicFiles.has(pathname)) problem(404, "Файл не найден.");
    const file = await readFile(path.join(__dirname, pathname.slice(1)));
    response.writeHead(200, { "Content-Type": contentTypes[path.extname(pathname).toLowerCase()], "Cache-Control": "no-cache" });
    response.end(file);
  } catch (error) {
    if (response.destroyed) return;
    const status = error.status || (error.code === "ENOENT" ? 404 : 500);
    if (status === 500) console.error(error);
    respond(response, status, { error: error.status ? error.message : status === 404 ? "Файл не найден." : "Ошибка сервера." });
  }
});

server.listen(port, host, () => {
  console.log(`Колесо возможностей: http://${host}:${server.address().port}/`);
  if (!configuredKey) console.log(`Ключ куратора на время этого запуска: ${curatorKey}`);
});
