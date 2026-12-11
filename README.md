# PickleHub

A pickleball open-play manager for clubs: check players in, draw fair teams, keep score on each court, and track ratings, rankings and history. It installs on a phone or computer like an app (PWA) and keeps working when the signal drops.

- **Front end:** React, Vite and Tailwind, built to `dist/`.
- **API:** one Cloudflare Pages Function at `functions/api/[[path]].ts`.
- **Database:** Cloudflare D1 (SQLite). Tables are in `migrations/0001_init.sql`.
- **Demo:** the "Try the demo" button runs the same API in the browser on sql.js, saved on that device only. No server needed.

## Run it on your computer

```bash
npm install
npm run dev            # front end only, demo mode works
npm test               # 41 unit tests (domain rules, API, demo seed)
```

To run the real API and a local D1 together:

```bash
cp .dev.vars.example .dev.vars      # optional
npx wrangler d1 migrations apply picklehub --local
npm run dev:api                     # builds, then serves on http://localhost:8788
```

## Put it on Cloudflare (free tier)

1. Sign in: `npx wrangler login`
2. For a new database of your own: `npx wrangler d1 create picklehub`, paste the `database_id` it prints into `wrangler.toml`, then make the tables with `npx wrangler d1 migrations apply picklehub --remote`.
3. Run `npm install` once.
4. Make the Pages project and upload: `npm run deploy`
5. Open the site, choose **New club**, and save the owner code it shows. It is shown once.

If the site is connected to GitHub instead, set the build command to `npm run build`. `wrangler.toml` sets the output folder and the `DB` database link.

## Anyone can start a club

**New club** is open to everyone. Each club gets its own owner code, and its data is kept apart from other clubs. To stop abuse, the API:

- allows 3 new clubs per address each day, and 30 new clubs across everyone each hour
- turns away club links that are taken or that the app uses itself, like `admin`, `api` or `settings`
- turns away forms that fill in a hidden field only bots see

The address is stored only as a hash, and signup records are removed after 7 days. The limits are in `SIGNUP_LIMITS` in `src/server/api.ts`.

`SETUP_KEY` is optional. If you set one (at least 24 characters) as a secret, a request that sends it skips the limits, which helps when you make many clubs yourself. Leave it unset and everyone follows the same limits.

## Moving from the first version

The first version of this repo served the `site/` folder with no build step and kept one club as a JSON snapshot in the `picklehub-club` database. This version is a new app with its own database, `picklehub`, whose tables are already made.

`wrangler.toml` now sets the build output folder (`dist`) and the database link (`DB`), and Cloudflare Pages reads both from the file on each deploy. Two settings stay in the Pages dashboard:

- **Build command:** `npm run build` (Settings, then Build)
- **Secret (optional):** `SETUP_KEY`, only if you want to skip the signup limits yourself. The old `CLUB_KEY` and `CLUB_DB` are no longer used.

If a build says the `name` in `wrangler.toml` must match the project, change it to your Pages project's name.

The old `picklehub-club` database is left untouched, so its roster and history stay where they are. They do not move into the new app by themselves.

## Sign in and roles

Everyone signs in with an access code like `PH-XXXX-XXXX-XXXX-XXXX`. Codes are stored only as hashes. The owner makes codes for others in Settings:

| Role | Can do |
|---|---|
| Player | See courts, queue, rankings and history |
| Scorer | Keep score and save results |
| Admin | Run sessions, check players in, draw teams, edit players |
| Owner | Everything, plus club settings and access codes |

## Installing the app

- **Android and desktop Chrome or Edge:** use the Install button in Settings, or the install icon in the address bar.
- **iPhone and iPad:** open the site in Safari, tap Share, then Add to Home Screen.

A new version shows an "Update ready" prompt instead of changing under you mid-game.
