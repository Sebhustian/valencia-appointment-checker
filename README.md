# Valencia TIE appointment checker

This public repository contains generic code for a scheduled Playwright check of Spain's ICP+ portal. It checks Valencia's police fingerprinting / initial TIE procedure through “Presentación sin Cl@ve” every 15 minutes. It attempts the earliest visible appointment slot when the page presents a recognizable booking flow. It stops on CAPTCHA, a terms checkbox, or an unexpected page.

The workflow reads personal values only from GitHub Actions repository secrets at run time. The five required secrets are already configured in this repository:

- `ICP_NIE`
- `ICP_FULL_NAME`
- `ICP_NATIONALITY` (use `EEUU`)
- `ICP_PHONE`
- `ICP_EMAIL`

The workflow does not send email or post to another ChatGPT account. GitHub Actions run logs show whether a check found no slots or stopped with an error. This conversation’s local Codex task can report results here while it runs.

The schedule is at minutes 5, 20, 35, and 50 each hour (UTC), offset from the top of the hour. The repository source has no personal data. GitHub Actions can use repository secrets while a job runs; repository administrators can change workflow code and secrets.

The no-Cl@ve route was reached in a live check and reported no available appointments. The available-slot booking flow has not been verified. This automation does not solve or bypass CAPTCHAs and stops if the portal changes unexpectedly.
