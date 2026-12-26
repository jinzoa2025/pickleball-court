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
2. For a new database of your own: `npx wrangler d1 create picklehub`, paste the `database_id` it prints into `wrangler.toml`, then make the tables with `npx wrangler d1 migrations apply picklehub --remote`. Run the same command after an update that adds a file to `migrations/`.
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

## Player accounts

Players can also make their own account with a username and password, at **Me** (`/me`). One account works in every club. A player can add:

- a profile photo, which the phone shrinks to a small square before upload
- their area, like a city, and their level
- their gender: Male, Female, LGBT or Prefer not to say. Matchmaking uses Male and Female for mixed and men's or women's games. LGBT and Prefer not to say play in open games.

Only clubs a player joins or asks to join see their area and gender. Passwords are stored as PBKDF2 hashes. Photos are kept in the same D1 database, so no extra storage is needed. To stop abuse, the API allows 5 new accounts per address each day, locks a username for 15 minutes after 8 wrong passwords, and allows 10 join requests per player each day. The limits are in `MEMBER_LIMITS` in `src/server/members.ts`.

## Club search and joining

In Settings, an admin can turn on **Show in club search** and add the club's area and a short about text. Players find the club at **Find clubs** (`/find`) by name or area, see its upcoming games, and ask to join. The admin says yes or no on the Players page, or sets the club to let anyone join right away. Each club has a page at `/c/your-club`, and the live board moved to `/c/your-club/board`.

The main page also shows games from clubs in club search: what is live now, with court scores, and upcoming scheduled games by day. Player names stay off the main page. A **Watch** button opens the club's live board when the club has turned its public board on. Clubs that are not in club search never show there.

## QR check-in

While a session runs, a scorer taps **Check-in QR** on the Play page and shows the code at the courts. A player scans it with the phone camera, signs in once, and goes straight into the queue. Scanning also joins the club, so walk-ins can play. Each session has its own code, and **New code** stops an old one from working. Players who checked in themselves can rest or leave the queue from their phone.

## Scheduled games

Admins put games on the calendar with a date, start time, length, place and number of spots. Players see them in club search and on their profile, and tap **I'm going**. On the day, an admin taps **Start now** and the game becomes the live session.

## Tournaments

Admins make a tournament at **Tournaments** (side menu on big screens, and a card on the Play page on phones) with a list of teams in seed order. Five ways to run it: round robin, groups then single elimination, groups then double elimination, single elimination, or double elimination. PickleHub makes the groups (snake order), the round robin games, and the bracket, with byes for the top seeds when the number of teams is not a power of two. Double elimination can play a second final when the losers bracket team wins the first.

Group tables rank by wins, then the game between two teams level on wins, then point difference, then points scored. When every group game is in, an admin taps **Start the bracket**: group winners are seeded first, then runners-up, and teams from the same group are kept apart in the first round where possible. Scorers tap a match to enter or fix its score, and can mark it as playing now on a court. A score can change until the next match has a score.

**Live link for players** gives a link and a QR code. Anyone with it can follow the groups, bracket and scores on their phone without signing in; it checks for changes every 5 seconds.

The draw lives in one JSON document per tournament (`tournaments` table, migration `0005_tournaments.sql`). The rules are in `src/domain/tournament.ts`. Run `npx wrangler d1 migrations apply picklehub --remote` once after updating; until then the app shows no tournaments and says tournaments are not set up.

## Installing the app

- **Android and desktop Chrome or Edge:** use the Install button in Settings, or the install icon in the address bar.
- **iPhone and iPad:** open the site in Safari, tap Share, then Add to Home Screen.

A new version shows an "Update ready" prompt instead of changing under you mid-game.
