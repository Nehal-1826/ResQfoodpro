# Hosting ResQFood Backend on Render with Supabase PostgreSQL

## 1. Set Up Supabase PostgreSQL
1. Create a project at https://supabase.com/
2. Go to **Project Settings → Database → Connection string → URI** (use the **Session Pooler** URI for IPv4 compatibility on Render).
3. Copy the connection string (it looks like `postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`).
4. *(Optional)* You can run `server/schema.postgres.sql` in the **Supabase SQL Editor**, or let the ResQFood server auto-create all 17 tables and seed demo accounts on first boot.

## 2. Deploy the Backend to Render
1. Go to https://dashboard.render.com/ → **New + → Blueprint** (or **Web Service**).
2. Connect your GitHub repo `Nehal-1826/ResQfoodpro` (uses `render.yaml` with `rootDir: server`).
3. Add environment variable:
   - `DATABASE_URL` = your Supabase Session Pooler URI
   - `DATABASE_SSL` = `true`
   - `RESQFOOD_CLIENT_URL` = `https://resqfoodpro.netlify.app`
4. Deploy and copy your Render service URL (e.g. `https://resqfoodpro-api.onrender.com`).

## 3. Connect Netlify Frontend (`resqfoodpro.netlify.app`)
1. In **Netlify → Site configuration → Environment variables**, add:
   - `VITE_API_BASE` = `https://resqfoodpro-api.onrender.com`
2. Trigger a redeploy on Netlify. Your frontend will now persist all users, surplus listings, reservations, and ledger events in **Supabase PostgreSQL**!
