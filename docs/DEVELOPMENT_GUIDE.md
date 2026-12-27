# Development guide

Parts 1 to 9 set up Batch ID on a Windows 10 or 11 computer. You do not need any technical knowledge. Do the steps in order, and check the "You should see" line before moving on.

Developers can skip to the [reference](#reference-for-developers).

- [Before you start](#before-you-start)
- [Part 1: Install two programs](#part-1-install-two-programs)
- [Part 2: Open a command window in the project folder](#part-2-open-a-command-window-in-the-project-folder)
- [Part 3: Create the databases](#part-3-create-the-databases)
- [Part 4: Set up sign-in with Supabase](#part-4-set-up-sign-in-with-supabase)
- [Part 5: Fill in the settings file](#part-5-fill-in-the-settings-file)
- [Part 6: Prepare the project](#part-6-prepare-the-project)
- [Part 7: Start the application](#part-7-start-the-application)
- [Part 8: Try it out](#part-8-try-it-out)
- [Part 9: Stop it, and start it another day](#part-9-stop-it-and-start-it-another-day)
- [If something goes wrong](#if-something-goes-wrong)

## Before you start

**What you will have at the end:** Batch ID running on your own computer, opened in your browser. Only you can reach it. It is not on the internet.

**What it costs:** nothing. All the programs are free, and so is the Supabase plan used here.

**What you need:**

- An internet connection and permission to install programs on the computer.
- An email address you can open on this computer.
- The project folder, for example `D:\Projects\batch-id`. It is the folder that contains `package.json` and `README.md`.

**What the pieces do:**

| Piece | What it does |
|---|---|
| Node.js | Runs the website and the part that answers it (the "API") |
| PostgreSQL | The database: remembers accounts, plans and batches |
| Supabase | An online service that handles sign-in and passwords |

**Two passwords and a key.** You will choose two database passwords and copy one secret key. Keep them somewhere safe, such as a password manager. Never send them to anyone or put them in a screenshot.

## Part 1: Install two programs

Newer versions of these programs exist, and their websites may offer those first. Use the versions below, because the project is built for them.

### Check what you already have

1. Press the **Windows** key, type `cmd` and press **Enter**. A black window opens. This is the **Command Prompt**: you type a command, press **Enter**, and it answers.
2. Type the command below and press **Enter**.

| Type this | Already installed if you see |
|---|---|
| `node --version` | A version starting with `v24.`, from `v24.15` up |

For PostgreSQL, press the **Windows** key and type `SQL Shell`. If **SQL Shell (psql)** appears, it is installed. Version 17 or 18 is fine.

Skip the steps below for anything you already have.

### Node.js 24

1. Download [Node.js 24 for Windows](https://nodejs.org/dist/v24.24.0/node-v24.24.0-x64.msi).
2. Open the downloaded file.
3. Click **Next** on each screen without changing anything, then **Install**, then **Finish**. If Windows asks for permission, click **Yes**.

### PostgreSQL 18

1. Open the [PostgreSQL download page](https://www.enterprisedb.com/downloads/postgres-postgresql-downloads).
2. Find the row that starts with **18** and click the download button in the **Windows x86-64** column.
3. Open the downloaded file. Click **Next** and keep every suggestion, except for these screens:
   - **Password:** choose a password and write it down as **"PostgreSQL main password"**. You need it in Part 3, and it is hard to recover.
   - **Port:** leave it at `5432`.
4. On the last screen, untick **Stack Builder** and click **Finish**.

PostgreSQL now starts by itself whenever the computer starts.

### Check again

Close the Command Prompt and open a new one, because an open window does not notice new programs. Repeat the command from the start of this part.

**You should see** a `v24.` version.

## Part 2: Open a command window in the project folder

Commands work only in the right folder. You will do this several times, so here is the easy way:

1. Open the project folder in File Explorer. You should see `package.json` in the list.
2. Click an empty spot in the address bar at the top, where the folder's name is. The text turns blue.
3. Type `cmd` and press **Enter**.

**You should see** a black window whose last line starts with your folder, for example `D:\Projects\batch-id>`.

From now on, this guide calls it a **project window**. Tips:

- To paste into it, **right-click** inside it.
- A command has finished when the line ending in `>` appears again. Wait for that before typing the next one.

Keep this window open.

## Part 3: Create the databases

You will create a database user called `batchid` and two empty databases: one for the application and one for automatic tests.

1. **Choose a second password**, this time for the application. Use only letters and numbers, at least 12 of them, because symbols such as `@` or `#` cause problems later. Write it down as **"batchid password"**.
2. Press the **Windows** key, type `SQL Shell` and open **SQL Shell (psql)**.
3. It asks four questions: Server, Database, Port and Username. Press **Enter** at each one to accept the suggestion.
4. It asks for a password. Type your **PostgreSQL main password** and press **Enter**. Nothing appears while you type. That is normal.

   **You should see** a line starting with `postgres=#`. A warning about "code page" is harmless.
5. Copy the line below into Notepad and replace `YOUR-BATCHID-PASSWORD` with your **batchid password**. Keep the quote marks and the semicolon. Then copy it, right-click in SQL Shell to paste, and press **Enter**.

   ```sql
   CREATE ROLE batchid LOGIN PASSWORD 'YOUR-BATCHID-PASSWORD';
   ```

   **You should see** `CREATE ROLE`.
6. Paste these two lines one at a time, pressing **Enter** after each:

   ```sql
   CREATE DATABASE batchid_dev OWNER batchid;
   ```

   ```sql
   CREATE DATABASE batchid_test OWNER batchid;
   ```

   **You should see** `CREATE DATABASE` each time.
7. Type `\q` and press **Enter**. Close the window if it stays open.

## Part 4: Set up sign-in with Supabase

Supabase changes its website from time to time, so a button may have a slightly different name. The links below open the right page. If Supabase asks which project you mean, choose the one you create here.

### Create a project

1. Go to [supabase.com](https://supabase.com) and create a free account. **Use the email address you will also use in Batch ID.** On the free setup, Supabase sends emails only to addresses that belong to your Supabase account.
2. Create a new project. If it asks you to create an organization first, choose the **Free** plan.
3. Give the project a name, such as `batch-id`, and choose a region near you.
4. It asks for a database password. Let it generate one. Batch ID does not use that password.
5. Create the project and wait until it is ready.

### Copy two values

Open Notepad and keep these two values there until Part 5.

1. **Project URL:** open the [Connect window](https://supabase.com/dashboard/project/_?showConnect=true) and copy the address that looks like `https://abcdefgh.supabase.co`. Stop at `.co`, with nothing after it, not even a `/`.
2. **Secret key:** open [Settings > API Keys](https://supabase.com/dashboard/project/_/settings/api-keys/). Find the **secret key** that starts with `sb_secret_`, show it if it is hidden, and copy all of it. If there is none, create one on this page.

Do not use the **publishable** key, or the old keys called `anon` and `service_role`. They will not work.

### Change the settings

1. **Addresses:** open [URL Configuration](https://supabase.com/dashboard/project/_/auth/url-configuration).
   - Set the **Site URL** to `http://localhost:5173`.
   - Add these three **redirect URLs**, then save:

     ```
     http://localhost:5173/auth/confirm
     ```

     ```
     http://localhost:5173/auth/reset
     ```

     ```
     http://localhost:5173/auth/google
     ```

2. **Email sign-in:** open the [Email settings](https://supabase.com/dashboard/project/_/auth/providers?provider=Email).
   - Make sure **Confirm email** is on.
   - Set the **minimum password length** to `8`, then save.
3. **Signing keys:** open [JWT signing keys](https://supabase.com/dashboard/project/_/settings/jwt). The current key should be of the type **ECC (P-256)**, also called **ES256**. New projects normally have this already, so there is nothing to do. If the current key is a "legacy" or "shared secret" (HS256) key, click **Migrate JWT secret** and then **Rotate keys**.
4. **Data API:** open the [Data API page](https://supabase.com/dashboard/project/_/integrations/data_api/overview) and turn **Enable Data API** off. Batch ID does not use it, and off is safer.

### Turn on signing in with Google

You can skip this and create your first account by email instead, as Part 5 explains. The **Continue with Google** button then shows an error page. For real users this step is needed. It is free, but you need a Google account.

1. Open the [Google settings in Supabase](https://supabase.com/dashboard/project/_/auth/providers?provider=Google) and copy the **callback URL**. It looks like `https://abcdefgh.supabase.co/auth/v1/callback`. Leave this page open.
2. In another tab, open the [Google Auth Platform](https://console.cloud.google.com/auth/overview). If it asks for a project, create one, for example `batch-id`. If it says that it is not configured yet, click **Get started** and enter:
   - **App name:** `Batch ID`. People see this name when they sign in.
   - **User support email** and **contact information:** your own address.
   - **Audience:** **External**.
3. Open [Clients](https://console.cloud.google.com/auth/clients) and create a client:
   - **Application type:** **Web application**.
   - **Authorized JavaScript origins:** `http://localhost:5173`
   - **Authorized redirect URIs:** the callback URL from step 1.
4. Google shows a **Client ID** and a **Client secret**. Copy both into the Supabase page from step 1, turn **Google** on there and save. Treat the secret like a password.

**Once the website is online,** finish the page that Google shows to users:

1. Open [Branding](https://console.cloud.google.com/auth/branding). Enter the website address as **Application home page**, the same address followed by `/privacy` as **Application privacy policy link**, and the website's domain under **Authorized domains**. The terms of service link can stay empty if Google accepts that.
2. Open [Audience](https://console.cloud.google.com/auth/audience) and click **Publish app**. The button cannot be clicked before these fields are filled in. Batch ID asks only for the name, email address and profile. For these, Google also lets people sign in while the status is still **Testing**.

## Part 5: Fill in the settings file

The application reads your passwords and key from a file called `.env` in the project folder. The name starts with a dot and has nothing after `env`.

1. In your project window, type this and press **Enter**. It makes the file from a ready-made example. If it asks whether to overwrite an existing file, you already have one: type `N`, press **Enter** and continue.

   ```
   copy .env.example .env
   ```

2. Open the file in Notepad:

   ```
   notepad .env
   ```

3. Change only these lines:

   | Line that starts with | What to change |
   |---|---|
   | `DATABASE_URL=` | Replace `change-me` with your **batchid password** |
   | `TEST_DATABASE_URL=` | Replace `change-me` with the same password |
   | `SUPABASE_URL=` | Replace everything after `=` with your **Project URL** |
   | `SUPABASE_SECRET_KEY=` | Replace everything after `=` with your **secret key** |
   | `EMAIL_ENABLED=` | Replace `off` with `on` if you want to create your account by email |

   The first four then look like this, with your own values:

   ```
   DATABASE_URL=postgresql://batchid:YOUR-PASSWORD@localhost:5432/batchid_dev
   TEST_DATABASE_URL=postgresql://batchid:YOUR-PASSWORD@localhost:5432/batchid_test
   SUPABASE_URL=https://abcdefgh.supabase.co
   SUPABASE_SECRET_KEY=sb_secret_xxxxxxxxxxxxxxxx
   ```

   Do not add spaces or quote marks, and keep the `:` before the password and the `@` after it.
4. Press **Ctrl+S** to save, then close Notepad.

This file holds your secrets. Never send it to anyone. The project is set up so that Git, the tool that shares code, leaves it out.

## Part 6: Prepare the project

You do this only once. Type each command in your project window and wait until it finishes.

1. Download the building blocks of the website and the API. This can take several minutes.

   ```
   npm install
   ```

   **You should see** `added … packages`. Lines starting with `npm warn` are harmless.
2. Create the tables in the database. A lot of text scrolls past.

   ```
   npm run db:migrate
   ```

   **You should see** `Migrations complete!` at the end.

## Part 7: Start the application

Batch ID has two parts that run at the same time, each in its own window. Open **two** project windows, as in Part 2.

| Window | Type this | Ready when you see |
|---|---|---|
| 1. API | `npm run dev:api` | `Ready on http://127.0.0.1:3001` |
| 2. Website | `npm run dev:web` | `Local: http://localhost:5173/` |

The first start of window 2 downloads the face and background models (about 225 MB).

**Leave both windows open while you use Batch ID.** They look as if nothing is happening, but they are working. Closing one stops that part. Window 1 may suggest installing something called `cf`. Ignore that.

Now open your browser and go to **http://localhost:5173**.

**You should see** the headline "Every face on the same line." and a **Create an account** button.

## Part 8: Try it out

### Create your account

If you turned on Google sign-in, click **Create an account**, then **Continue with Google**. Otherwise create it by email, which needs `EMAIL_ENABLED=on` in `.env`:

1. Click **Create an account**.
2. Enter the email address of your Supabase account and a new password of at least 8 characters, then click **Create account**.
3. Open the email from Supabase and click the link. **Use the same browser** in which you signed up. If the email is not there, look in the spam folder.

**You should see** the **Dashboard**, with "50 left" under "Photos this month".

### Process some photos

New accounts have the Free plan: 10 photos per batch and 50 a month, deleted automatically after 1 day.

1. On the Dashboard, click **Add photos**.
2. Click **Choose photos or ZIP files** and pick one or more photos of a person facing the camera. JPEG, PNG and WebP work.
3. Choose a **Photo size** and click **Prepare … photos**. Keep the tab open until the loading screen is gone. Each photo then says **Ready**, or **Check:** with the reason.
4. Adjust photos right in the list: drag one to move it, or use **Tilt** and **Zoom** below it. **Looks good** marks a photo as checked, and the crossed-out circle leaves it out. For the large view, click the photo, then **Done** or **Done, check next**.
5. Back in the batch, click **Save … photos**. Until then, your work exists only in this tab.
6. Click **Download JPEG** below a photo, or download all of them as a ZIP file.
7. To delete the batch, click **Delete now** and confirm.

**You should see** "This batch was deleted" after a short wait. If all of this worked, your setup is complete.

### Optional: give yourself a bigger plan

The plans are `free`, `basic` and `pro`. In a spare project window, type this with your own email address:

```
npm run admin:set-plan -- you@example.com pro
```

**You should see** `Plan set to pro.` Reload the page in your browser.

### Optional: open the admin page

The admin page shows all users and how much they use, and changes their plans. **Add a user** there creates an account for someone without a Google account, and shows a password to send them. In a spare project window, type this with your own email address:

```
npm run admin:grant -- you@example.com
```

**You should see** `This user is now an administrator.` Reload the page in your browser and click **Admin** at the top. To take the right away again, use `admin:revoke` in place of `admin:grant`.

## Part 9: Stop it, and start it another day

**To stop:** in each window, press **Ctrl+C**. If it asks `Terminate batch job (Y/N)?`, type `Y` and press **Enter**. Then close the window.

**To start again:** repeat [Part 7](#part-7-start-the-application). You do not need to repeat the other parts.

Photos are deleted automatically only while window 1 is running. If it was stopped when a batch expired, its photos are deleted after you start it again.

**After you receive a newer version of the project:** stop everything, run the commands of [Part 6](#part-6-prepare-the-project) again, then start. Your accounts and batches are kept.

## If something goes wrong

Find the message you see. After changing `.env`, always stop and restart window 1.

### In a black window

| What you see | What to do |
|---|---|
| `'node' is not recognized` or `'npm' is not recognized` | Close all black windows and open a new one. If it still happens, install Node.js again (Part 1) |
| `running scripts is disabled on this system` | You are in PowerShell. Open the window as described in Part 2 |
| `Could not read package.json` or `Missing script` | The window is in the wrong folder. Open a new one as described in Part 2 |
| `password authentication failed for user "postgres"` in SQL Shell | The PostgreSQL main password is wrong. Open SQL Shell again and retry |
| `role "batchid" already exists` | It was created earlier. To set a new password for it, use the line from Part 3 with `ALTER` instead of `CREATE`. Existing databases are fine too: continue |
| `password authentication failed for user "batchid"` | The password in `.env` differs from the one in Part 3. Correct both database lines in `.env` |
| `ECONNREFUSED` with `5432` | PostgreSQL is not running. Restart the computer. If that does not help, press the **Windows** key, open **Services**, right-click the line starting with `postgresql` and click **Start** |
| `database "batchid_dev" does not exist` | Repeat step 6 of Part 3 |
| `Create .env first` or `.env not found` | Do Part 5. If you did, the file may be called `.env.txt`. In a project window, type `ren .env.txt .env` |
| `Invalid environment configuration` | The next line names the wrong setting. `SUPABASE_SECRET_KEY` must start with `sb_secret_`. `SUPABASE_URL` must end with `.co` |
| `Port 5173 is already in use`, `Found another Vite dev process` or `Address already in use` | That part is already running in another window. Use that one, or stop it first |

### In the browser

| What you see | What to do |
|---|---|
| "This site can't be reached" | Window 2 is not running |
| "The service sent an unexpected response." | Window 1 is not running, or shows an error |
| "Sign-in is temporarily unavailable." | Check your internet connection, and `SUPABASE_URL` and `SUPABASE_SECRET_KEY` in `.env`. Also check on [supabase.com](https://supabase.com/dashboard) that the project is not paused: free projects pause after about a week with little use. If it is, click **Resume project** |
| "Unsupported provider" or another error on a page of Supabase or Google | Check [Turn on signing in with Google](#turn-on-signing-in-with-google). `redirect_uri_mismatch` means that the callback URL at Google differs from the one in Supabase |
| After Google, you arrive at the start page and are not signed in | Add the redirect URL that ends in `/auth/google` in Part 4 |
| No confirmation email arrives | Look in the spam folder. The address must belong to your Supabase account, and Supabase sends only 2 emails an hour on the free setup. Wait an hour and try again |
| "Open this link in the browser where you requested it." | Your email address is usually confirmed already. Click **Try signing in** |
| "This link has expired or was already used." | Try signing in. If that does not work, sign up again to get a new email |
| Signing in seems to work, but you are asked to sign in again | Check the signing keys in Part 4: the current key must be ECC (P-256) |
| "This browser is too old to prepare photos." | Update the browser. Safari must be 16.4 or later |
| "The face finder could not be started." | Check your internet connection and try again |
| "This photo is not in the batch" after a reload | It was not saved. Add it again |

**Still stuck?** Copy the last 20 lines of the window that shows the problem and send them to a developer. First check that they contain no password and no key.

**Please avoid:** deleting or reinstalling PostgreSQL to fix a problem. Other programs on the computer may keep their data in it.

---

# Reference for developers

## Notes

- **Database passwords:** percent-encode special characters in the URLs. The local Workers runtime rejects a URL without a password.
- **Storage:** needs no setup. `npm run dev:api` simulates the private bucket, and keeps its files in `apps/api/.wrangler`.
- **Signing keys:** the API rejects tokens signed with Supabase's legacy shared secret.
- **Rate limits:** with several users, turn on **Enable IP address forwarding** under [Authentication > Rate Limits](https://supabase.com/dashboard/project/_/auth/rate-limits). Without it, all users share one limit.
- **Email:** creating accounts by email and resetting passwords need an email (SMTP) provider, because Supabase's built-in emails go only to members of your organization. Once it is connected in Supabase, set `EMAIL_ENABLED=on` and restart. Nothing else has to change.
- **Contact:** while email is off, the sign-in page shows `CONTACT_URL` to people without a Google account. It can start with `https://`, `mailto:` or `tel:`.
- **Free allowance:** Free accounts used in the same browser share one monthly allowance. To test with a new one, use a private window. Accounts from **Add a user** and accounts on other plans have their own.
- **Installing and offline use:** the service worker exists only in the built app. Run `npm run build`, set `WEB_ORIGIN=http://localhost:3001` in `.env`, start the API and open that address.

## Deploy

The live site is https://batchid.pages.dev. Cloudflare Pages serves the web app and passes `/api` to the Worker `batch-id-api`, which has no public address. Hyperdrive connects the Worker to the Supabase database, as the role `batchid_api` with limited rights.

Settings are in `.env.production`, which is never committed. Log in once with `npx wrangler login`.

1. If there are new migrations, run `npm run db:production`. The site that is online keeps running meanwhile, so migrations must also work with the old code.
2. Run `npm run deploy`. It uploads the settings, the API and the website.

The R2 bucket `batch-id-photos` deletes any file after 35 days, in case cleanup missed one. The longest plan keeps photos for 30 days.

## Backups

Windows runs `npm run db:backup` every day at 13:00, or soon after the computer is next on. Set this up once per computer with `powershell -File scripts/schedule-backup.ps1`. PostgreSQL must be installed, and `.env.production` filled in.

- **Where:** `Documents\Batch ID backups`, one folder per backup, named by date and time in UTC. Only this Windows user and administrators can open them.
- **What:** `app.sql` has the application's tables, and `accounts.sql` the sign-in accounts. Photos, their names and checksums are left out, so what a user deletes does not live on here.
- **How long:** 30 days, which the privacy policy states. Older ones are removed after a new one succeeds.
- **Problems:** each run adds a line to `backup.log`. It tries three times, and shows a message once the newest backup is 3 days old.

To restore into a new, empty Supabase project, with `psql` from the PostgreSQL folder and the new connection string:

1. `psql --single-transaction -v ON_ERROR_STOP=1 -f accounts.sql "<connection string>"`
2. `psql --single-transaction -v ON_ERROR_STOP=1 -f app.sql "<connection string>"`
3. Put the new project's values into `.env.production`, then run `npm run db:production`. Point Hyperdrive at the new database, set up Google sign-in in the new project, and run `npm run deploy`.

Batches come back without their photos. Restoring into a plain PostgreSQL 18 with copies of Supabase's sign-in tables was tested on 2026-12-27, and all rows matched. A new Supabase project was not tested.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev:api` | API in the local Workers runtime, port 3001 |
| `npm run dev:web` | Web app, port 5173, forwarding `/api` to the API |
| `npm run typecheck` / `npm run lint` | Static checks |
| `npm run build` | Type-check, then bundle the API and web app without deploying |
| `npm test` | Unit tests |
| `npm run test:integration` | Tests against `TEST_DATABASE_URL` |
| `npm run test:e2e` | End-to-end tests of the built application in Chrome or Edge |
| `node scripts/make-icons.mjs` | Draw the app icons again after changing `icon.svg` |
| `npm run db:new -- <name>` | Create an SQL migration |
| `npm run db:migrate` | Apply migrations to `DATABASE_URL` |
| `npm run db:rollback` | Undo the last migration. This deletes its tables and their data. Refused for a migration that has no way back |
| `npm run db:production` | Migrate the live database and set up the login of the API |
| `npm run deploy` | Put the current code online |
| `npm run admin:set-plan -- <email> <plan>` | Assign a plan to a user who has signed in at least once |
| `npm run admin:grant -- <email>` / `npm run admin:revoke -- <email>` | Give or take away access to the admin page |
| `npm run dataset:download` | Download the test photos for `test:processing` and `test:e2e` (about 40 MB) |
| `npm run test:processing` | Test photo processing in a browser, and measure its accuracy. See [TESTING.md](TESTING.md#photo-processing-in-the-browser) |

## Conventions

- **Files:** `kebab-case.ts`, `PascalCase.tsx` for components.
- **API features** live in `apps/api/src/modules/<feature>`, web features in `apps/web/src/features/<feature>`.
- **Input:** parse everything untrusted with `parseInput` and use only its return value.
- **Errors:** throw `AppError` for anything the client should see. Everything else becomes a generic 500.
- **Logging:** use the logger, never `console`. Never log image content, landmarks, file names, email addresses or tokens.
- **Dependencies:** pin exact versions and record new ones in `DEPENDENCY_LICENSES.md`.
- **API code** must not hold connections or request data in module scope.
