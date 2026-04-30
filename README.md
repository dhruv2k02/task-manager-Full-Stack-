# Task Manager

This is a simple task manager web app made using Node.js, Express and SQLite.

## Features

- Signup and login
- Admin and Member roles
- Create projects
- Add team members to project
- Create and assign tasks
- Change task status
- Dashboard for task count and overdue tasks

## Demo Login

Admin:

```txt
admin@example.com
Admin123!
```

Member:

```txt
member@example.com
Member123!
```

## How to run

```bash
npm install
npm start
```

Then open:

```txt
http://localhost:3000
```

## Railway

For Railway deployment add these environment variables:

```txt
JWT_SECRET=your_secret_key_here
DATABASE_PATH=/data/task-manager.db
```

Also add a volume in Railway and mount it to `/data` so the SQLite database is saved.

## Main APIs

- `POST /api/auth/signup`
- `POST /api/auth/login`
- `GET /api/dashboard`
- `GET /api/projects`
- `POST /api/projects`
- `POST /api/tasks`
- `PATCH /api/tasks/:taskId`
