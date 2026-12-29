# Workspace

A private website for homelab services, project and game design notes, kanban boards, and a chat with Claude that runs on your Claude subscription.

## Run it

Needs Node 24 or newer.

1. Get a subscription token (opens your browser to approve):

   ```
   npx @anthropic-ai/claude-code setup-token
   ```

2. Copy `.env.example` to `.env`, then set `WORKSPACE_PASSWORD` and `CLAUDE_CODE_OAUTH_TOKEN`.
3. `npm install`, `npm run build`, `npm start`, then open http://localhost:3000.

For development, run `npm run dev` and `npm run dev:web` in two terminals and open the Vite address.

## Homelab (Podman and Portainer)

1. On this PC, pack the project without secrets or data, and copy it to the server:

   ```
   tar -czf workspace.tar.gz --exclude=node_modules --exclude=dist --exclude=data --exclude=.env --exclude=.git --exclude=workspace.tar.gz .
   scp workspace.tar.gz <user>@<server>:
   ```

2. On the server, build the image. Use the same Podman that Portainer is connected to: if Portainer uses the rootful socket (`/run/podman/podman.sock`), put `sudo` before `podman`.

   ```
   mkdir -p workspace && tar -xzf workspace.tar.gz -C workspace
   podman build -t localhost/personal-workspace:latest workspace
   ```

3. In Portainer: **Stacks > Add stack > Web editor**, paste `compose.yaml`, then add these under **Environment variables**:

   - `WORKSPACE_PASSWORD`
   - `CLAUDE_CODE_OAUTH_TOKEN`
   - `PORT` (only if 3000 is taken)

   Deploy, then open `http://<server>:3000`.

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

To update, repeat steps 1 and 2, then in Portainer recreate the container with **Re-pull image** turned off.

Plain HTTP sends your password unencrypted, so use it over Tailscale or behind an HTTPS reverse proxy (then set `COOKIE_SECURE=on`). Do not expose it to the internet.

Status checks run from inside the container, so `localhost` in a service URL means the container. For services on the same machine, use `host.containers.internal`.

## Staying on your subscription

- The server passes Claude only your subscription token. `ANTHROPIC_API_KEY` and cloud provider settings are never forwarded.
- Keep extra usage turned off in your claude.ai settings, or use beyond your plan limit can be billed.
- Chat shares the same limits as your other Claude use.
- This is for you alone. Anthropic does not allow offering your plan to other people.
- The token lasts one year. Run `setup-token` again when it expires.

## What Claude can do

Read, create and edit pages, boards and service entries, and search and read the web. No shell, no file access, no deleting. Page edits are kept in History; card and service edits are not.

A web page Claude reads could try to trick it into changing or leaking your content. Set `CLAUDE_WEB_ACCESS=off` to remove web access.

## Backup

All data is in `data/` (on the server: the volume ending in `workspace-data`, see **Volumes** in Portainer). Stop the server before copying it.

## Tests

```
npm test
npm run typecheck
```
