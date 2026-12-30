# IELTS Reading Studio · Vercel + Supabase

Use the site root for students and `/teacher.html` for teachers. The browser files remain HTML, CSS and JavaScript. The TypeScript server runs on Node 24 and exposes one same-origin endpoint, `POST /api/progress`. The Vercel adapter lives in api/, private code in server/ and type-only declarations in shared/. The local editor PIN is independent of the teacher dashboard password.

## 1. Open the source

Use Node.js 24.x, npm and Git. If you received the B1 ZIP, unzip it. The source/ directory is a ready-to-inspect snapshot. To keep the Git history, run these commands from the unzipped folder instead of editing the snapshot.

```sh
git clone IELTS-Reading-B1.bundle classroom
cd classroom
git remote remove origin
git log --oneline --decorate
```

Removing origin here only detaches the local bundle in the new clone. If you already cloned your own Git repository, skip these commands. The tag `pilot-before-b1` preserves the original application. Build output and dependencies are generated, never committed.

## 2. Install and check

In the repository root run:

```sh
node --version
npm ci
npm run typecheck
npm test
npm run build
```

The build checks strict types, runs tests and copies only index.html, teacher.html and pilot.js into dist. Use a clean output directory. Node 24 runs the tests directly against the TypeScript adapter using built-in type stripping. Type checking is a separate mandatory build step. Only development packages are needed. Node 22 type definitions cover the built-in API subset used here. The runtime target is Node 24.

Tests mock the REST service and browser elements. They never require credentials or write live data. The content fingerprint test intentionally protects the original educational payload. Update it only after reviewing intentional content changes.

## 3. Confirm the existing database

Do **not** run the included SQL migration again. Keep it as schema history. In the correct Supabase project check that the Data API exposes the public schema. In SQL Editor these read-only queries inspect configuration without retrieving any student data:

```sql
select column_name, data_type from information_schema.columns
where table_schema='public' and table_name='ielts_pilot_progress';
select relrowsecurity from pg_class where oid='public.ielts_pilot_progress'::regclass;
select pg_get_constraintdef(oid) from pg_constraint
where conrelid='public.ielts_pilot_progress'::regclass and contype='p';
select grantee, privilege_type from information_schema.role_table_grants
where table_schema='public' and table_name='ielts_pilot_progress';
select tgname, pg_get_triggerdef(oid) from pg_trigger
where tgrelid='public.ielts_pilot_progress'::regclass and not tgisinternal;
```

Compare with supabase/migrations/202612300001_classroom_progress.sql. Expect the owner_hash and exercise_id primary key, answers as JSONB, revision and saved_at, RLS enabled and the stamp_progress update trigger. Check service_role can read, insert and update. PUBLIC, anon and authenticated must have no table access. Stop and investigate mismatches. Never grant public access to make a test pass.

## 4. Configure Vercel and Git

Use a private Git repository. For a new authorized empty remote, add its URL as origin and push the main branch and checkpoint tag. Check `git remote -v` first. Never force-push over an existing project.

In Vercel select the intended team and existing project, or import the private repository when authorized. Use its root directory, Other preset, Node 24.x, build command `npm run build` and output directory `dist`. Leave the root api/ directory in the repository. Deploying just dist omits the backend. The configuration in vercel.json sets the preset, build, output and response headers. A first import can publish production, so confirm the destination and hostname before starting that deployment.

In Project Settings → Environment Variables set these values separately for each trusted environment. Use the server environment only. Never include them in browser code, Git, URLs, screenshots or logs.

| Name | Value |
|---|---|
| SUPABASE_URL | HTTPS project base URL from Supabase settings |
| SUPABASE_SERVICE_ROLE_KEY | Server secret starting with sb_secret_ or the legacy service_role JWT. No Bearer prefix. Never use a publishable or anon key. |
| TEACHER_PASSWORD | A fresh random shared password, 16–512 characters, shared privately with authorized teachers only |

Use a test project with a compatible table and synthetic data for Development and trusted Preview. Avoid preview access to production secrets, including untrusted branches. Keep production keys restricted to Production. If no safe test environment exists, run simulated checks and defer live tests until authorized. Redeploy after changing variables. The server sends a modern secret only through apikey and sends a legacy service JWT through both apikey and Authorization. Privileged keys bypass RLS, so every request must go through the server's authorization checks.

## 5. Run locally and preview

After linking to an authorized Vercel project, use the CLI with Node 24:

```sh
npx vercel link
npx vercel dev
```

Select the existing team and project. Use its Development settings or a private, ignored .env.local based on .env.example. Open the local HTTP address printed by the CLI. A file opened directly from disk or an exported HTML copy is local practice only. If the CLI asks to create a new project, stop unless that destination is approved.

Push a non-production branch to the linked repository for a preview. Check the preview URL with the steps below. HTTP 503 suggests missing or invalid server settings. HTTP 502 warrants checking connectivity, key, table permissions and returned data. HTTP 409 indicates a competing update. Retry and review the current version before merging.

## 6. Live acceptance checks

Use synthetic names in separate normal browser profiles, with authorization to write test records. Check the same URL throughout. Never copy or share bearer credentials.

1. In profile A, enter a name and optional class. Answer one question inline and another in the sheet. Wait 1.4 seconds plus network time for “Đã lưu trên hệ thống”. Change an answer and click “Lưu tiến độ”. Do not submit.
2. Check the test row independently in Supabase Table Editor. Verify exercise ID, answers, server time and incremented revision. Refresh and then quit and reopen the browser at the same URL. Verify both answer views. Switch units and back. Each exercise keeps its own answers.
3. In profile B use the same name and a different class. Verify A’s answers are absent. Save different answers. Confirm separate database rows. Verify a missing credential or teacher password cannot retrieve records.
4. In a third profile open /teacher.html. Try a wrong password, then the configured password. Refresh and inspect both students using Xem. Check every question including blanks, class, counts and Vietnam time. Log out.
5. Disconnect after loading, edit and save. Confirm “Chưa lưu được — Thử lại”, retained answers and no success message. Reconnect, retry and refresh the teacher view. Check the new data in Supabase. Test stale tabs only with synthetic data.
6. Smoke-test editing, grading, timer, highlighting, notes and standalone export. Do not import untrusted HTML.

## 7. Cutover and rollback

Before releasing, identify the permanent HTTPS origin and check for active students. Preserve the exact scheme, hostname and port when possible. Browser identity, drafts, teacher edits and preferences are origin-specific. Changing hostnames keeps database rows but may make previous work inaccessible to students. Finish active exercises and back up teacher documents before switching. Never match by name for recovery.

After preview acceptance and production approval, merge the reviewed commit into the configured production branch. Verify the intended domain with separate profiles. Keep the existing deployment available until cutover is accepted. For rollback, restore a known working deployment in Vercel or revert to a known working Vercel-compatible Git revision and redeploy. For the very first cutover, retain the previous site's routing as the fallback. The pre-B1 tag uses the old host integration. An application rollback does not restore database rows or browser storage.

One student per browser profile. Wait for save confirmation before closing. Only the latest answers are shared, including resets. Notes, timer and grades stay local. Avoid simultaneous tabs and shared profiles. The password grants access to the whole pilot. No account recovery, guaranteed background delivery or full offline reconciliation is provided.
