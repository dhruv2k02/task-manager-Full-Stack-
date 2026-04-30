const fs = require("fs");
const path = require("path");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Database = require("better-sqlite3");
const { z } = require("zod");

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-me";
const dbPath = process.env.DATABASE_PATH || path.join(__dirname, "data", "task-manager.db");

fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma("foreign_keys = ON");

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('Admin', 'Member')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active', 'Completed', 'Archived')),
      owner_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_members (
      project_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(project_id, user_id),
      FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      assignee_id INTEGER,
      status TEXT NOT NULL DEFAULT 'Todo' CHECK(status IN ('Todo', 'In Progress', 'Done')),
      priority TEXT NOT NULL DEFAULT 'Medium' CHECK(priority IN ('Low', 'Medium', 'High')),
      due_date TEXT,
      created_by INTEGER NOT NULL,
      deleted_at TEXT,
      deleted_by INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY(assignee_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  const taskColumns = db.prepare("PRAGMA table_info(tasks)").all().map((column) => column.name);
  if (!taskColumns.includes("deleted_at")) db.exec("ALTER TABLE tasks ADD COLUMN deleted_at TEXT");
  if (!taskColumns.includes("deleted_by")) db.exec("ALTER TABLE tasks ADD COLUMN deleted_by INTEGER");

  const count = db.prepare("SELECT COUNT(*) AS total FROM users").get().total;
  if (count === 0) {
    const insertUser = db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)");
    const adminHash = bcrypt.hashSync("Admin123!", 10);
    const memberHash = bcrypt.hashSync("Member123!", 10);
    const admin = insertUser.run("Admin User", "admin@example.com", adminHash, "Admin").lastInsertRowid;
    const member = insertUser.run("Member User", "member@example.com", memberHash, "Member").lastInsertRowid;
    const project = db.prepare(
      "INSERT INTO projects (name, description, due_date, owner_id) VALUES (?, ?, ?, ?)"
    ).run("College Website", "Project for managing website work.", "2026-05-15", admin).lastInsertRowid;
    db.prepare("INSERT INTO project_members (project_id, user_id) VALUES (?, ?), (?, ?)").run(project, admin, project, member);
    db.prepare(
      "INSERT INTO tasks (project_id, title, description, assignee_id, status, priority, due_date, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(project, "Create home page", "Make basic home page layout.", member, "In Progress", "High", "2026-05-03", admin);
    db.prepare(
      "INSERT INTO tasks (project_id, title, description, assignee_id, status, priority, due_date, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(project, "Test login page", "Check signup and login forms.", admin, "Todo", "Medium", "2026-05-01", admin);
  }
}

initDb();

const signupSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120),
  password: z.string().min(8).max(120)
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1)
});

const projectSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional().default(""),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  memberIds: z.array(z.number().int().positive()).optional().default([])
});

const taskSchema = z.object({
  projectId: z.number().int().positive(),
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(1000).optional().default(""),
  assigneeId: z.number().int().positive().nullable().optional(),
  status: z.enum(["Todo", "In Progress", "Done"]).default("Todo"),
  priority: z.enum(["Low", "Medium", "High"]).default("Medium"),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal(""))
});

function signUser(user) {
  return jwt.sign({ id: user.id, role: user.role, name: user.name }, JWT_SECRET, { expiresIn: "8h" });
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

function validate(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) {
    const message = result.error.issues.map((issue) => issue.message).join(", ");
    const err = new Error(message);
    err.status = 400;
    throw err;
  }
  return result.data;
}

function auth(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ error: "Authentication required." });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.prepare("SELECT id, name, email, role FROM users WHERE id = ?").get(payload.id);
    if (!user) return res.status(401).json({ error: "User no longer exists." });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired session." });
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== "Admin") return res.status(403).json({ error: "Admin access required." });
  next();
}

function canAccessProject(userId, projectId) {
  return Boolean(
    db.prepare("SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?").get(projectId, userId)
  );
}

function requireProjectAccess(req, res, next) {
  const projectId = Number(req.params.projectId || req.body.projectId || req.query.projectId);
  if (!Number.isInteger(projectId)) return res.status(400).json({ error: "Valid projectId is required." });
  if (req.user.role === "Admin" || canAccessProject(req.user.id, projectId)) return next();
  res.status(403).json({ error: "You are not assigned to this project." });
}

function projectRowsFor(user) {
  const where = user.role === "Admin" ? "" : "WHERE pm.user_id = @userId";
  return db.prepare(`
    SELECT p.*,
      u.name AS owner_name,
      COUNT(DISTINCT pm_all.user_id) AS member_count,
      COUNT(DISTINCT t.id) AS task_count,
      SUM(CASE WHEN t.status = 'Done' THEN 1 ELSE 0 END) AS done_count
    FROM projects p
    JOIN users u ON u.id = p.owner_id
    JOIN project_members pm_all ON pm_all.project_id = p.id
    LEFT JOIN project_members pm ON pm.project_id = p.id
      LEFT JOIN tasks t ON t.project_id = p.id AND t.deleted_at IS NULL
    ${where}
    GROUP BY p.id
    ORDER BY p.created_at DESC
  `).all({ userId: user.id });
}

app.post("/api/auth/signup", (req, res, next) => {
  try {
    const data = validate(signupSchema, req.body);
    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(data.email.toLowerCase());
    if (existing) return res.status(409).json({ error: "Email is already registered." });
    const hash = bcrypt.hashSync(data.password, 10);
    const id = db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)")
      .run(data.name, data.email.toLowerCase(), hash, "Member").lastInsertRowid;
    const user = db.prepare("SELECT id, name, email, role FROM users WHERE id = ?").get(id);
    res.status(201).json({ token: signUser(user), user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/login", (req, res, next) => {
  try {
    const data = validate(loginSchema, req.body);
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(data.email.toLowerCase());
    if (!user || !bcrypt.compareSync(data.password, user.password_hash)) {
      return res.status(401).json({ error: "Invalid email or password." });
    }
    res.json({ token: signUser(user), user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

app.get("/api/users", auth, (req, res) => {
  const users = db.prepare("SELECT id, name, email, role FROM users ORDER BY name").all();
  res.json({ users });
});

app.get("/api/dashboard", auth, (req, res) => {
  const projectIds = projectRowsFor(req.user).map((project) => project.id);
  const filters = req.user.role === "Admin" ? "" : "AND pm.user_id = @userId";
  const summary = db.prepare(`
    SELECT
      COUNT(DISTINCT t.id) AS total,
      SUM(CASE WHEN t.status = 'Todo' THEN 1 ELSE 0 END) AS todo,
      SUM(CASE WHEN t.status = 'In Progress' THEN 1 ELSE 0 END) AS inProgress,
      SUM(CASE WHEN t.status = 'Done' THEN 1 ELSE 0 END) AS done,
      SUM(CASE WHEN t.status != 'Done' AND t.due_date < date('now') THEN 1 ELSE 0 END) AS overdue
    FROM tasks t
    JOIN projects p ON p.id = t.project_id
    LEFT JOIN project_members pm ON pm.project_id = p.id
    WHERE t.deleted_at IS NULL ${filters}
  `).get({ userId: req.user.id });
  const tasks = projectIds.length
    ? db.prepare(`
        SELECT t.*, p.name AS project_name, u.name AS assignee_name
        FROM tasks t
        JOIN projects p ON p.id = t.project_id
        LEFT JOIN users u ON u.id = t.assignee_id
        WHERE t.deleted_at IS NULL AND t.project_id IN (${projectIds.map(() => "?").join(",")})
        ORDER BY CASE t.status WHEN 'Todo' THEN 1 WHEN 'In Progress' THEN 2 ELSE 3 END, t.due_date IS NULL, t.due_date
      `).all(...projectIds)
    : [];
  res.json({ summary, tasks });
});

app.get("/api/projects", auth, (req, res) => {
  res.json({ projects: projectRowsFor(req.user) });
});

app.post("/api/projects", auth, adminOnly, (req, res, next) => {
  try {
    const data = validate(projectSchema, req.body);
    const tx = db.transaction(() => {
      const id = db.prepare("INSERT INTO projects (name, description, due_date, owner_id) VALUES (?, ?, ?, ?)")
        .run(data.name, data.description, data.dueDate || null, req.user.id).lastInsertRowid;
      const addMember = db.prepare("INSERT OR IGNORE INTO project_members (project_id, user_id) VALUES (?, ?)");
      addMember.run(id, req.user.id);
      data.memberIds.forEach((memberId) => addMember.run(id, memberId));
      return id;
    });
    res.status(201).json({ project: db.prepare("SELECT * FROM projects WHERE id = ?").get(tx()) });
  } catch (err) {
    next(err);
  }
});

app.get("/api/projects/:projectId/tasks", auth, requireProjectAccess, (req, res) => {
  const tasks = db.prepare(`
    SELECT t.*, u.name AS assignee_name, p.name AS project_name
    FROM tasks t
    JOIN projects p ON p.id = t.project_id
    LEFT JOIN users u ON u.id = t.assignee_id
    WHERE t.deleted_at IS NULL AND t.project_id = ?
    ORDER BY t.created_at DESC
  `).all(Number(req.params.projectId));
  res.json({ tasks });
});

app.post("/api/tasks", auth, requireProjectAccess, (req, res, next) => {
  try {
    const data = validate(taskSchema, req.body);
    if (data.assigneeId && !canAccessProject(data.assigneeId, data.projectId)) {
      return res.status(400).json({ error: "Assignee must be a member of the selected project." });
    }
    if (req.user.role !== "Admin" && data.assigneeId !== req.user.id) {
      return res.status(403).json({ error: "Members can only create tasks assigned to themselves." });
    }
    const id = db.prepare(`
      INSERT INTO tasks (project_id, title, description, assignee_id, status, priority, due_date, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.projectId,
      data.title,
      data.description,
      data.assigneeId || null,
      data.status,
      data.priority,
      data.dueDate || null,
      req.user.id
    ).lastInsertRowid;
    res.status(201).json({ task: db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) });
  } catch (err) {
    next(err);
  }
});

app.patch("/api/tasks/:taskId", auth, (req, res, next) => {
  try {
    const existing = db.prepare("SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL").get(Number(req.params.taskId));
    if (!existing) return res.status(404).json({ error: "Task not found." });
    if (req.user.role !== "Admin" && existing.assignee_id !== req.user.id) {
      return res.status(403).json({ error: "Members can only update their assigned tasks." });
    }
    const data = validate(taskSchema.partial().omit({ projectId: true }), req.body);
    const nextTask = { ...existing };
    if (data.title !== undefined) nextTask.title = data.title;
    if (data.description !== undefined) nextTask.description = data.description;
    if (data.assigneeId !== undefined) nextTask.assignee_id = data.assigneeId;
    if (data.status !== undefined) nextTask.status = data.status;
    if (data.priority !== undefined) nextTask.priority = data.priority;
    if (data.dueDate !== undefined) nextTask.due_date = data.dueDate || null;
    if (nextTask.assignee_id && !canAccessProject(nextTask.assignee_id, existing.project_id)) {
      return res.status(400).json({ error: "Assignee must be a project member." });
    }
    db.prepare(`
      UPDATE tasks SET title = ?, description = ?, assignee_id = ?, status = ?, priority = ?, due_date = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      nextTask.title,
      nextTask.description,
      nextTask.assignee_id,
      nextTask.status,
      nextTask.priority,
      nextTask.due_date,
      existing.id
    );
    res.json({ task: db.prepare("SELECT * FROM tasks WHERE id = ?").get(existing.id) });
  } catch (err) {
    next(err);
  }
});

app.delete("/api/tasks/:taskId", auth, (req, res) => {
  const existing = db.prepare("SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL").get(Number(req.params.taskId));
  if (!existing) return res.status(404).json({ error: "Task not found." });
  if (req.user.role !== "Admin" && existing.assignee_id !== req.user.id) {
    return res.status(403).json({ error: "Members can only delete their assigned tasks." });
  }
  db.prepare("UPDATE tasks SET deleted_at = CURRENT_TIMESTAMP, deleted_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
    .run(req.user.id, existing.id);
  res.json({ message: "Task deleted." });
});

app.get("/api/deleted-tasks", auth, (req, res) => {
  const filters = req.user.role === "Admin" ? "" : "AND t.assignee_id = @userId";
  const tasks = db.prepare(`
    SELECT t.*, p.name AS project_name, u.name AS assignee_name, d.name AS deleted_by_name
    FROM tasks t
    JOIN projects p ON p.id = t.project_id
    LEFT JOIN users u ON u.id = t.assignee_id
    LEFT JOIN users d ON d.id = t.deleted_by
    WHERE t.deleted_at IS NOT NULL ${filters}
    ORDER BY t.deleted_at DESC
  `).all({ userId: req.user.id });
  res.json({ tasks });
});

app.post("/api/tasks/:taskId/restore", auth, (req, res) => {
  const existing = db.prepare("SELECT * FROM tasks WHERE id = ? AND deleted_at IS NOT NULL").get(Number(req.params.taskId));
  if (!existing) return res.status(404).json({ error: "Deleted task not found." });
  if (req.user.role !== "Admin" && existing.assignee_id !== req.user.id) {
    return res.status(403).json({ error: "Members can only restore their assigned tasks." });
  }
  db.prepare("UPDATE tasks SET deleted_at = NULL, deleted_by = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
    .run(existing.id);
  res.json({ message: "Task restored." });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || "Something went wrong." });
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});
