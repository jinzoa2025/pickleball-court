# PickleHub

PickleHub is a mobile-first pickleball club manager for scoring, rotating players and tracking competitive Elo. Open the demo to try two live courts, a sample roster and historical results. Demo edits stay on that device.

## Run locally

Serve the `site/` folder with a static HTTP server. For example, run `python3 -m http.server 3000 --directory site` and open `http://localhost:3000`. This runs the demo. Shared club mode uses the Cloudflare Pages Function and a D1 database.

## Play a session

1. Add players and set their attendance in **Players**.
2. In **Settings**, choose court count, match format, draw mode and scoring. Rally scoring awards a point on every rally. Side-out scoring awards points to the serving team and tracks first and second serves.
3. In **Play**, review the automatic **Up next** lineup or shuffle for another draw. Assign the lineup once a court is open. Use a court’s **Details** to review the draw and adjust its players before scoring. An adjustment requires a reason, which is recorded with the match.
4. Tap the rally winner, use **Undo** to correct a rally, and save the result when the target and winning margin are met. The players rejoin the queue and the result appears in **History**.
5. Open **Rankings** to see lifetime Elo and select a player for match format, teammate, streak and rating history.

Changing the court count takes effect immediately. Matches from closed courts retain their scores in the paused list and their players rejoin the queue. Resume a paused match when an enabled court and all four players are available.

For a roster you have permission to copy from Reclub, choose **Players → Import roster** and paste one name per line. Optionally add `M` or `F` as a comma-separated second column. Review the entries before adding them. Import uses the pasted text, and live sync requires access through Reclub’s Developer Partner Program.

Mixed doubles requires one male and one female per team. The gender-separated format fills courts with men’s or women’s matches. Open doubles has no gender constraint. Smart and competitive draws sample eligible lineups, score them against the configured rules and select randomly among near-best samples. Ranked wins apply a team-average Elo calculation with K=32 to each player. The first 10 ranked matches are provisional.

## Publish from GitHub with Cloudflare Pages

1. In Cloudflare **Workers & Pages**, create a **Pages** project with **Connect to Git**. Select this repository, set the production branch to `main`, leave the framework preset and build command empty, and use `site` as the build output directory. Keep the repository root as the project root so Pages discovers `functions/`.
2. Create a D1 database named `picklehub-club`. Run the statement in [database/schema.sql](database/schema.sql) in its Cloudflare D1 console.
3. In the Pages project’s production settings, add the D1 binding `CLUB_DB`. Add an encrypted secret named `CLUB_KEY` with a unique password-manager-generated value of at least 24 characters. Redeploy the production build to apply the binding and secret.
4. Open the deployed URL, select **Connect club**, and enter the organizer key on each authorized device. The shared club starts with an empty roster. The sample club stays separate.

The connected Pages project deploys changes pushed to `main`. Use a separate database and organizer key if you turn on preview environments. The organizer key gives full club access and belongs only in Cloudflare’s encrypted secrets and your password manager.

## Data and offline use

D1 stores the single club’s versioned data, including roster, current courts, match histories, scoring events, rating movements and overrides. This first version uses a versioned JSON snapshot for small clubs. Cloud saves use compare-and-set to prevent one device silently replacing another device’s changes. Scorers can keep working offline on an already-connected device. A conflicting save retains its pending copy for export and shows the recovery action in **Settings**. Export a periodic backup from Settings.

Install from **Settings → Install app**, or use the browser’s Add to Home Screen action. The service worker caches the application shell and skips club API responses. Demo data is stored locally, and shared changes sync while the application is open.

## Development roadmap

- **Core and competitive open play** — roster, attendance, courts, fair draws, ranked/casual scoring, match logs and analytics.
- **Club access** — individual organizer and scorer accounts, QR check-in and a read-only spectator view.
- **Competition formats** — court ladders, rotating-partner round robins, tournaments and seasonal standings.
- **Integrations** — authorized live roster and external rating integrations.
