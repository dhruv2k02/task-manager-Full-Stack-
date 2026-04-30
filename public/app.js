const app = document.querySelector("#app");

const state = {
  token: localStorage.getItem("token"),
  user: JSON.parse(localStorage.getItem("user") || "null"),
  users: [],
  projects: [],
  tasks: [],
  deletedTasks: [],
  summary: {},
  selectedProjectId: null,
  authMode: "login",
  showTaskForm: false
};

function api(path, options = {}) {
  return fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(options.headers || {})
    }
  }).then(async (res) => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  });
}

function saveSession(data) {
  state.token = data.token;
  state.user = data.user;
  localStorage.setItem("token", data.token);
  localStorage.setItem("user", JSON.stringify(data.user));
}

function logout() {
  state.token = null;
  state.user = null;
  localStorage.clear();
  renderAuth();
}

function html(strings, ...values) {
  return strings.map((part, i) => `${part}${values[i] ?? ""}`).join("");
}

function escapeText(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

function renderAuth(error = "") {
  const isSignup = state.authMode === "signup";
  app.innerHTML = html`
    <section class="auth-shell">
      <div class="auth-intro">
        <h1>Task Manager</h1>
        <p>A simple app to create projects, assign tasks and check progress.</p>
      </div>
      <div class="auth-panel">
        <form class="auth-card form-grid" id="authForm">
          <div>
            <h2>${isSignup ? "Create account" : "Welcome back"}</h2>
            <p class="muted">Demo login: admin@example.com / Admin123!</p>
          </div>
          ${error ? `<p class="error">${escapeText(error)}</p>` : ""}
          ${isSignup ? `<label>Name<input name="name" required minlength="2" /></label>` : ""}
          <label>Email<input type="email" name="email" required value="${isSignup ? "" : "admin@example.com"}" /></label>
          <label>Password<input type="password" name="password" required minlength="8" value="${isSignup ? "" : "Admin123!"}" /></label>
          <button>${isSignup ? "Sign up" : "Log in"}</button>
          <button class="secondary" type="button" id="toggleAuth">${isSignup ? "Use existing account" : "Create new account"}</button>
        </form>
      </div>
    </section>
  `;

  document.querySelector("#toggleAuth").addEventListener("click", () => {
    state.authMode = isSignup ? "login" : "signup";
    renderAuth();
  });

  document.querySelector("#authForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    try {
      const data = await api(`/api/auth/${isSignup ? "signup" : "login"}`, {
        method: "POST",
        body: JSON.stringify(payload)
      });
      saveSession(data);
      await loadApp();
    } catch (err) {
      renderAuth(err.message);
    }
  });
}

async function loadApp() {
  try {
    const [users, projects, dashboard, deletedTasks] = await Promise.all([
      api("/api/users"),
      api("/api/projects"),
      api("/api/dashboard"),
      api("/api/deleted-tasks")
    ]);
    state.users = users.users;
    state.projects = projects.projects;
    state.summary = dashboard.summary || {};
    state.tasks = dashboard.tasks || [];
    state.deletedTasks = deletedTasks.tasks || [];
    if (!state.selectedProjectId && state.projects[0]) state.selectedProjectId = state.projects[0].id;
    renderApp();
  } catch (err) {
    logout();
  }
}

function metric(label, value, tone = "") {
  return `<div class="metric ${tone}"><span class="muted">${label}</span><strong>${Number(value || 0)}</strong></div>`;
}

function renderApp(error = "") {
  const selectedProject = state.projects.find((project) => project.id === state.selectedProjectId);
  const visibleTasks = selectedProject
    ? state.tasks.filter((task) => task.project_id === selectedProject.id)
    : state.tasks;
  const isAdmin = state.user.role === "Admin";

  app.innerHTML = html`
    <section class="shell">
      <header class="topbar">
        <div class="brand">Task Manager<span>${escapeText(state.user.name)} - ${state.user.role}</span></div>
        <div class="row">
          <button class="secondary" id="refreshBtn">Refresh</button>
          <button id="logoutBtn">Log out</button>
        </div>
      </header>
      <div class="content">
        ${error ? `<p class="error">${escapeText(error)}</p>` : ""}
        <section class="metrics">
          ${metric("Total tasks", state.summary.total)}
          ${metric("Todo", state.summary.todo)}
          ${metric("In progress", state.summary.inProgress)}
          ${metric("Done", state.summary.done)}
          ${metric("Overdue", state.summary.overdue)}
        </section>
        <section class="workspace">
          <aside class="panel">
            <div class="row between">
              <h2>Projects</h2>
              <span class="pill">${state.projects.length}</span>
            </div>
            <div class="project-list">
              ${state.projects.map((project) => `
                <button class="project-item ${project.id === state.selectedProjectId ? "active" : ""}" data-project="${project.id}">
                  <strong>${escapeText(project.name)}</strong>
                  <span>${project.task_count || 0} tasks · ${project.member_count || 0} members</span>
                </button>
              `).join("") || `<div class="empty">No projects yet.</div>`}
            </div>
            ${isAdmin ? projectForm() : ""}
            <div class="deleted-box">
              <h2>Deleted Tasks</h2>
              <div class="task-list">
                ${state.deletedTasks.map(deletedTaskCard).join("") || `<div class="empty">No deleted tasks.</div>`}
              </div>
            </div>
          </aside>
          <section class="panel">
            <div class="row between">
              <div>
                <h2>${selectedProject ? escapeText(selectedProject.name) : "Tasks"}</h2>
                <p class="muted">${selectedProject ? escapeText(selectedProject.description || "No description") : "Select a project to focus the board."}</p>
              </div>
              <div class="row">
                ${selectedProject ? `<span class="pill">${selectedProject.done_count || 0}/${selectedProject.task_count || 0} done</span>` : ""}
                ${selectedProject ? `<button id="toggleTaskForm" class="secondary" style="border-radius: 50%; width: 32px; height: 32px; padding: 0; display: flex; align-items: center; justify-content: center; font-size: 20px;" title="Create Task">+</button>` : ""}
              </div>
            </div>
            ${selectedProject && state.showTaskForm ? taskForm(selectedProject, isAdmin) : ""}
            <div class="task-list">
              ${visibleTasks.map(taskCard).join("") || `<div class="empty">No tasks match this view.</div>`}
            </div>
          </section>
        </section>
      </div>
    </section>
  `;

  document.querySelector("#logoutBtn").addEventListener("click", logout);
  document.querySelector("#refreshBtn").addEventListener("click", loadApp);
  document.querySelectorAll("[data-project]").forEach((button) => {
    button.addEventListener("click", () => {
      state.selectedProjectId = Number(button.dataset.project);
      renderApp();
    });
  });

  const projectCreate = document.querySelector("#projectForm");
  if (projectCreate) projectCreate.addEventListener("submit", submitProject);

  const taskCreate = document.querySelector("#taskForm");
  if (taskCreate) taskCreate.addEventListener("submit", submitTask);

  const toggleTaskFormBtn = document.querySelector("#toggleTaskForm");
  if (toggleTaskFormBtn) {
    toggleTaskFormBtn.addEventListener("click", () => {
      state.showTaskForm = !state.showTaskForm;
      renderApp();
    });
  }

  document.querySelectorAll("[data-status-task]").forEach((select) => {
    select.addEventListener("change", () => updateTask(select.dataset.statusTask, { status: select.value }));
  });

  document.querySelectorAll("[data-delete-task]").forEach((button) => {
    button.addEventListener("click", () => deleteTask(button.dataset.deleteTask));
  });

  document.querySelectorAll("[data-restore-task]").forEach((button) => {
    button.addEventListener("click", () => restoreTask(button.dataset.restoreTask));
  });
}

function userOptions(selectedId = "") {
  return state.users.map((user) => `
    <option value="${user.id}" ${Number(selectedId) === user.id ? "selected" : ""}>${escapeText(user.name)} (${user.role})</option>
  `).join("");
}

function projectForm() {
  return html`
    <form class="form-grid" id="projectForm" style="margin-top:1rem">
      <h2>New project</h2>
      <label>Name<input name="name" required minlength="2" /></label>
      <label>Description<textarea name="description"></textarea></label>
      <label>Due date<input type="date" name="dueDate" /></label>
      <label>Team members
        <select name="memberIds" multiple size="4">${userOptions()}</select>
      </label>
      <button>Create project</button>
    </form>
  `;
}

function taskForm(project, isAdmin) {
  const assignee = isAdmin ? "" : state.user.id;
  return html`
    <form class="form-grid" id="taskForm">
      <input type="hidden" name="projectId" value="${project.id}" />
      <div class="two">
        <label>Task title<input name="title" required minlength="2" /></label>
        <label>Assignee
          <select name="assigneeId" ${isAdmin ? "" : "disabled"}>
            ${userOptions(assignee)}
          </select>
        </label>
      </div>
      <div class="two">
        <label>Status
          <select name="status">
            <option>Todo</option>
            <option>In Progress</option>
            <option>Done</option>
          </select>
        </label>
        <label>Priority
          <select name="priority">
            <option>Low</option>
            <option selected>Medium</option>
            <option>High</option>
          </select>
        </label>
      </div>
      <label>Due date<input type="date" name="dueDate" /></label>
      <label>Description<textarea name="description"></textarea></label>
      <button>Create task</button>
    </form>
  `;
}

function taskCard(task) {
  const overdue = task.status !== "Done" && task.due_date && task.due_date < new Date().toISOString().slice(0, 10);
  const statusClass = task.status === "Done" ? "done" : task.status === "In Progress" ? "progress" : "";
  return html`
    <article class="task-card">
      <div class="task-head">
        <div>
          <h3>${escapeText(task.title)}</h3>
          <p class="muted">${escapeText(task.description || "No description")}</p>
        </div>
        <span class="pill ${statusClass}">${task.status}</span>
      </div>
      <div class="row">
        <span class="pill ${String(task.priority).toLowerCase()}">${task.priority}</span>
        <span class="pill">${escapeText(task.assignee_name || "Unassigned")}</span>
        ${task.due_date ? `<span class="pill ${overdue ? "overdue" : ""}">Due ${task.due_date}</span>` : ""}
      </div>
      <label>Status
        <select data-status-task="${task.id}">
          ${["Todo", "In Progress", "Done"].map((status) => `<option ${task.status === status ? "selected" : ""}>${status}</option>`).join("")}
        </select>
      </label>
      <button class="danger" data-delete-task="${task.id}" type="button">Delete Task</button>
    </article>
  `;
}

function deletedTaskCard(task) {
  return html`
    <article class="task-card deleted-task">
      <div class="task-head">
        <div>
          <h3>${escapeText(task.title)}</h3>
          <p class="muted">${escapeText(task.project_name || "Project")} - deleted by ${escapeText(task.deleted_by_name || "Unknown")}</p>
          <p class="muted">Deleted at: ${escapeText(task.deleted_at || "-")}</p>
        </div>
        <span class="pill">${escapeText(task.status)}</span>
      </div>
      <div class="row">
        <span class="pill">${escapeText(task.assignee_name || "Unassigned")}</span>
        <button class="restore-btn" data-restore-task="${task.id}" type="button">Restore Task</button>
      </div>
    </article>
  `;
}

async function submitProject(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const payload = {
    name: form.get("name"),
    description: form.get("description"),
    dueDate: form.get("dueDate"),
    memberIds: form.getAll("memberIds").map(Number)
  };
  try {
    await api("/api/projects", { method: "POST", body: JSON.stringify(payload) });
    await loadApp();
  } catch (err) {
    renderApp(err.message);
  }
}

async function submitTask(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const payload = {
    projectId: Number(form.get("projectId")),
    title: form.get("title"),
    description: form.get("description"),
    assigneeId: Number(form.get("assigneeId") || state.user.id),
    status: form.get("status"),
    priority: form.get("priority"),
    dueDate: form.get("dueDate")
  };
  try {
    await api("/api/tasks", { method: "POST", body: JSON.stringify(payload) });
    await loadApp();
  } catch (err) {
    renderApp(err.message);
  }
}

async function updateTask(taskId, payload) {
  try {
    await api(`/api/tasks/${taskId}`, { method: "PATCH", body: JSON.stringify(payload) });
    await loadApp();
  } catch (err) {
    renderApp(err.message);
  }
}

async function deleteTask(taskId) {
  if (!confirm("Delete this task?")) return;
  try {
    await api(`/api/tasks/${taskId}`, { method: "DELETE" });
    await loadApp();
  } catch (err) {
    renderApp(err.message);
  }
}

async function restoreTask(taskId) {
  try {
    await api(`/api/tasks/${taskId}/restore`, { method: "POST" });
    await loadApp();
  } catch (err) {
    renderApp(err.message);
  }
}

if (state.token && state.user) {
  loadApp();
} else {
  renderAuth();
}
