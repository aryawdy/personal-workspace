# Workspace

A private website for homelab services, project and game design notes, kanban boards, and a chat with Claude that runs on your Claude subscription.

## Run it

Needs Node 24 or newer.

1. Get a subscription token (opens your browser to approve):

   ```
   npx @anthropic-ai/claude-code setup-token
   ```

2. Copy `.env.example` to `.env`, then set `WORKSPACE_PASSWORD`, `CLAUDE_CODE_OAUTH_TOKEN` and `DATABASE_URL` (see PostgreSQL below).
3. `npm install`, `npm run build`, `npm start`, then open http://localhost:3000.

For development, run `npm run dev` and `npm run dev:web` in two terminals and open the Vite address.

## PostgreSQL

The website keeps its data in a PostgreSQL database of its own and creates the tables itself. On the PostgreSQL server:

1. Create a user and a database. The first command asks for a password for the new user:

   ```
   sudo -u postgres createuser --pwprompt workspace
   sudo -u postgres createdb --owner=workspace workspace
   ```

2. Allow the machine that runs the website to connect. Find the two files:

   ```
   sudo -u postgres psql -c 'SHOW config_file' -c 'SHOW hba_file'
   ```

   In `postgresql.conf`, make sure `listen_addresses` includes the server's LAN address (or is `'*'`). In `pg_hba.conf`, add this line with the website machine's address:

   ```
   host  workspace  workspace  <website-machine-ip>/32  scram-sha-256
   ```

3. Restart PostgreSQL: `sudo systemctl restart postgresql`

Then set `DATABASE_URL`:

```
postgres://workspace:<password>@<postgresql-ip>:5432/workspace
```

Characters such as `@ : / # ? %` in the password must be URL-encoded (`@` becomes `%40`). To use an existing user instead, make it the owner of the database so it can create tables.

If the database is unreachable at startup, the website keeps trying and says why in its log.

## Homelab (Podman and Portainer)

Every push to `main` runs the tests, builds the image, publishes it to `ghcr.io/aryawdy/personal-workspace` and then updates `compose.yaml` on the `deploy` branch with the new version. Portainer watches that branch. If the tests or the build fail, nothing is deployed.

1. Push to `main` and wait for **Test and deploy** to finish under **Actions** on GitHub.
2. Once only: on GitHub, open **your profile > Packages > personal-workspace > Package settings > Change visibility** and make it public, so the server can pull it without signing in.
3. In Portainer: **Stacks > Add stack > Git repository**.

   - Repository: `https://github.com/aryawdy/personal-workspace`
   - Reference: `refs/heads/deploy`
   - Compose path: `compose.yaml`
   - GitOps updates: on, **Polling**, every `5m`

   Under **Environment variables** add:

   - `WORKSPACE_PASSWORD`
   - `DATABASE_URL`
   - `CLAUDE_CODE_OAUTH_TOKEN`
   - `PORT` (optional, 3000 if not set)

   Deploy, then open `http://<server>:<PORT>`. When replacing an older stack, remove it first without removing its volumes, and give the new one the same name so it keeps the `workspace-data` volume.

4. So the container starts again after a reboot, run once on the server.

   Rootful Podman:

   ```
   sudo systemctl enable podman-restart.service
   ```

   Rootless Podman:

   ```
   systemctl --user enable podman-restart.service
   loginctl enable-linger $USER
   ```

To update, push to `main`. To go back to an older version, revert the change on `main` and push. The image is for x86-64 servers.

Plain HTTP sends your password unencrypted, so use it over Tailscale or behind an HTTPS reverse proxy (then set `COOKIE_SECURE=on`). Do not expose it to the internet.

Status checks run from inside the container, so `localhost` in a service URL means the container. For services on the same machine, use `host.containers.internal`.

## Staying on your subscription

- The server passes Claude only your subscription token. `ANTHROPIC_API_KEY` and cloud provider settings are never forwarded.
- Keep extra usage turned off in your claude.ai settings, or use beyond your plan limit can be billed.
- Chat shares the same limits as your other Claude use.
- This is for you alone. Anthropic does not allow offering your plan to other people.
- The token lasts one year. Run `setup-token` again when it expires.

## Agents

The first page shows every run: one reply by Claude, from your message to its end. Where a figure stands is what it is working on: the shelf is pages, the wall board is boards, the window is the web, the rack is the homelab, the desk is thinking. An agent that needs your approval comes to the yellow mat. The lights on the rack are your services. Each chat keeps its own figure.

Open a run to see its steps, how long each took, the model and the tokens. Several chats can work at the same time, all within your plan's limits.

Runs belong to the server: closing the tab does not stop them. Use **Stop** in the chat. Restarting the website does stop them, and they are then marked as cut off. Deleting a chat deletes its runs.

## What Claude can do

In a normal chat: read, create and edit pages, boards and service entries, and search and read the web. No shell, no file access, no deleting. Server mode (below) is separate. Page edits are kept in History; card and service edits are not.

A web page Claude reads could try to trick it into changing or leaking your content. Set `CLAUDE_WEB_ACCESS=off` to remove web access.

## Server mode

Lets a chat run commands on your homelab server. Claude gets no shell inside the container: it can only ask to run a command over SSH, and nothing runs until you press **Approve**. These chats have no web access.

A command you approve can delete data for good, and anyone with your website password can approve commands. Use it over Tailscale only, with a long password and backups.

1. On the server, create a user with no `sudo`:

   ```
   sudo useradd -m -s /bin/bash claude
   ```

2. Set `SSH_HOST=host.containers.internal` and `SSH_USER=claude` in the Portainer stack and redeploy.
3. In the website, choose **New chat**, tick **Server mode** and open **Commands run on …**. It shows three commands that let the website in; run them on the server once.

The user cannot see rootful Podman containers. To let it list them without being able to change them, run `sudo visudo -f /etc/sudoers.d/claude` and add (check the path with `command -v podman`):

```
claude ALL=(root) NOPASSWD: /usr/bin/podman ps *
```

To bring your projects into the workspace, start a Server mode chat and ask: "List the projects and containers on my server and add each to the homelab services, with a page for each project."

Once Server mode is set up, the website also lists containers every minute by itself, without approval (`sudo -n podman ps -a`, nothing else). A service named exactly like a container takes its dot from that, so it works without a URL: green is running, amber is running but failing its health check, red is stopped.

**Show previews** on the Homelab page embeds each running service's page, loaded by your browser. If a container's URL is an IP address your browser cannot open, the address you opened the workspace with is tried instead. Previews show the signed-out page in Chrome and Edge. Sites that forbid embedding (Portainer, OpenWA) show a note instead, and an `https` workspace cannot show `http` services.

Commands are kept in the chat history and in the container log. A command is stopped after 2 minutes, and a request left unanswered for 10 minutes is dropped.

## Backup

Pages, boards, services, chats and runs are in PostgreSQL. On the PostgreSQL server:

```
sudo -u postgres pg_dump -Fc workspace > workspace.dump
```

The `workspace-data` volume (`data/` when run without a container) holds Claude's session files and the SSH key for Server mode. Without it, Claude forgets the context of old chats and you add a new key to the server.

## Tests

```
npm test
npm run typecheck
```

Tests use an embedded PostgreSQL. To run them on a real server, set `TEST_DATABASE_URL`; they work in temporary schemas and remove them afterwards.
