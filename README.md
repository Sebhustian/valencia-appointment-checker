# Valencia TIE appointment checker

This repository contains a scheduled Playwright workflow for the Spanish ICP+ portal. It checks the Valencia police fingerprinting/initial TIE procedure every 15 minutes, using the no-Cl@ve path. If it sees a recognizable available slot, it selects the earliest visible date/time and tries to continue the reservation. It stops rather than guessing if the portal shows a CAPTCHA, a terms acceptance, or an unexpected booking screen.

The source code contains no personal values. At run time, GitHub Actions provides these repository secrets to the workflow:

- `ICP_NIE`
- `ICP_FULL_NAME`
- `ICP_NATIONALITY` (use `EEUU`)
- `ICP_PHONE`
- `ICP_EMAIL`
- `GMAIL_APP_PASSWORD` (optional Gmail app password for the extra confirmation email)

To configure them, open the repository's **Settings → Secrets and variables → Actions → New repository secret**. Set each value directly in GitHub; do not put values in the source files or commit history. The workflow sends the appointment date/time/office summary to `ICP_EMAIL` after it detects a confirmation. Gmail SMTP requires an app password in `GMAIL_APP_PASSWORD`; the booking flow itself can still complete without it, but the extra email cannot be sent.

For setup from the Mac that already has `gh` authenticated, run `bash scripts/publish-and-configure.sh` from this folder. It creates the public repository `valencia-appointment-checker` if needed, pushes only the generic workflow files, and asks for each secret with terminal echo disabled before sending it directly to GitHub Actions Secrets. An optional Gmail app password is needed only for the extra email from the workflow. Do not paste these values into chat or a command line argument. You can pass a different repository name as the script's first argument.

The schedule runs at minutes 5, 20, 35, and 50 each hour to reduce GitHub's documented top-of-hour queue delays. GitHub-hosted standard runners for a public repository are free. The public repository exposes only this generic source code. Repository secrets are not public, but the workflow runner can read them while a job runs.

This automation does not solve or bypass CAPTCHAs. It also stops if the portal changes the booking flow in a way the script cannot identify safely. The available-slot and confirmation path has not yet been observed in a live session, so unattended booking is not verified; inspect the first run in the Actions tab before relying on it.
