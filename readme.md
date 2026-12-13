# Virtual Gyan Nepal backend

Express 5 + TypeScript backend with MySQL-backed authentication.

## Setup

1. Install dependencies with `npm install`.
2. Keep the existing `.env` file and add the missing MySQL/JWT settings from
   `.env.example`. Do not replace existing Supabase or Cloudinary settings, or
   duplicate values such as `PORT` that are already configured.
3. Generate a JWT secret locally:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   Put the generated value in `JWT_SECRET`. Do not commit `.env`.
4. Create the database named in `DB_NAME` (replace `virtualgyan` if you chose a
   different name), then run:

   ```powershell
   mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS virtualgyan CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
   npm run db:schema
   ```

5. Add an account. The password prompt is hidden:

   ```powershell
   npm run create-user
   ```

6. Start the API with `npm run dev`. The frontend calls `http://localhost:5000/api`
   by default; set `VITE_API_URL` in the frontend environment to override it.

## Authentication API

- `POST /api/auth/login` — accepts `{ "username": "...", "password": "..." }`.
  The username field accepts either username or email.
- `POST /api/auth/logout` — clears the HttpOnly access-token cookie.
- `GET /api/auth/me` — returns the authenticated user.

Login credentials are checked against bcrypt password hashes. Access tokens are
signed with HS256 and stored in an HttpOnly cookie; sessions expire after one
hour by default or 30 days when “Remember me” is selected.
Authentication middleware reloads the user from MySQL on protected requests,
so inactive users and changed roles take effect immediately. `requireRole(...)`
is available for role-specific routes.

The login endpoint is rate-limited. Public registration is not enabled. The
frontend and API must use matching local hostnames (`localhost` or
`127.0.0.1`) so the browser sends the cookie.
