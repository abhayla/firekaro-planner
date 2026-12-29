# Goal: offer the free tools on the sign-in screen

Approved by Abhay on 2026-12-29 (step A of the feature plan).

**Why:** a signed-out visitor to firekaro.com lands on a sign-in screen with no way to the tools that need no account.

**Done when:**
- The sign-in screen links to `/quick` and the three question pages, from one list (`FREE_TOOLS`).
- Each click is counted as `signin_tool_clicked` with the tool's page name, and the funnel report shows it.
- The privacy page says these clicks are counted.
- A signed-out browser test at phone width opens all four without a redirect.

**Not included:** making the home address searchable.

**Release note:** run `npm run prisma:migrate:deploy` before restarting the API (adds one enum value).
