# Greige Inspection System – Samples & Defects

Plain HTML / CSS / JS app with Supabase as the database and login.

## Pages

| Page | Who | What |
|---|---|---|
| `index.html` | everyone | Login (username + password) |
| `dashboard.html` | everyone | Home – Supervisor sees **Samples** / **Defects** cards, Team Leader sees **Approvals** / **Analytics** |
| `entry.html?type=samples` | supervisor | Pick machine → choose **+X / R 1/2 / R+** → comment (required) → submit |
| `entry.html?type=defects` | supervisor | Pick machine → write the defect → optional comment → submit |
| `approvals.html` | team leader | Production and Engineering each **Accept / Reject** for their own department; missing replies show as **Did not reply** (updates live) |
| `analytics.html` | team leader | KPIs, charts per day / machine / defect / option / supervisor, **CSV export** |
| `replies.html` | Director only | How much Production and Engineering accepted, rejected or did not reply: charts, tables per department / type / person, all records, **CSV export** |

## Setup (one time)

### 1. Create the database tables
Supabase → **SQL Editor** → New query → paste all of `supabase/schema.sql` → **Run**.

### 2. Create the users
**Quick way:** open `supabase/setup_all.sql`, replace the password placeholders,
paste it into the SQL Editor and **Run**. It creates `inspection` (supervisor), `production` and `engineering`
(team leaders) and `mohamed` (director, can delete). Put the placeholders back afterwards. Don't save real passwords in the file.

**Manual way:** Supabase → **Authentication → Users → Add user → Create new user**

- Email: `<username>@jad.local` (e.g. `sup1@jad.local`, `leader1@jad.local`)
- Password: anything you choose
- Tick **Auto Confirm User**

People log in with just the username part (`sup1`) and the password.
Every new user starts as **supervisor**.

### 2b. Department replies + 9 Production users
Run these two in the SQL Editor, in this order:

1. `supabase/department_replies.sql` – each sample/defect is sent to Production and/or Engineering;
   every user of a department can reply for it. The final status is *pending* until every department
   it was sent to has replied, then *rejected* if any department rejected, otherwise *approved*.
2. `supabase/production_users.sql` – adds `production1` … `production9` (Knitting Production) with random
   passwords. The passwords are shown at the end of the script and on the Director's **Users** page.

### 3. Make someone Team Leader (and set display names)
Run in the SQL Editor:

```sql
update public.profiles set role = 'team_leader' where username = 'leader1';
update public.profiles set full_name = 'Ahmed Ali' where username = 'sup1';
```

### 4. Open the app
The best way is VS Code with the **Live Server** extension: right-click `index.html` → *Open with Live Server*.
Or from this folder:

```powershell
npx http-server -p 5500
```

then open http://localhost:5500

## Deploy on Cloudflare Pages
1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
2. Authorize the **Cloudflare Workers and Pages** GitHub app and give it access to
   `omAhmed17/Greige-Inspection-System`.
3. Build settings: Framework preset **None**, Build command **(empty)**, Build output directory **`/`**.
4. **Save and Deploy**. Every push to `main` redeploys automatically.

Logins use the internal email domain `jad.local` (in `config.js`). Leave it as it is:
the existing users were created with it.

## Security notes
- `config.js` contains only the **publishable** key, which is meant to be public.
  Data is protected by the Row Level Security rules in `schema.sql`:
  supervisors only see their own submissions; only team leaders can approve/reject.
- **Never** put the database password or the `service_role` / secret key in any file of this app.

## Changing lists
- Machine numbers / layout: `MACHINE_LAYOUT` in `app.js`
- Sample options: `SAMPLE_OPTIONS` in `app.js` (also update the check in `schema.sql`)
- Quick-pick defect names: `COMMON_DEFECTS` in `app.js`
