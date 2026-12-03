# Barner user guide

You need Docker with the Compose plugin, a browser, and enough free disk for
your media. Keep the Barner folder and its `.env` file private.

## Linux

1. Install Docker Engine and the Compose plugin for your distribution. Confirm
   that `docker version` and `docker compose version` both work. On a system
   that requires administrator privileges for Docker, prefix the Docker
   commands in this guide with `sudo`.
   [Docker Engine installation](https://docs.docker.com/engine/install/)
2. Download or clone the Barner repository and open a terminal in its folder.
3. Run `cp .env.example .env` and follow the configuration and startup steps below.

## Windows

1. Install Docker Desktop, select the WSL 2 backend, and wait for Docker Desktop
   to report that the engine is running. Confirm `docker compose version` in
   PowerShell. [Docker Desktop for Windows](https://docs.docker.com/desktop/setup/install/windows-install/)
2. Download or clone the repository. Open PowerShell in its folder and run
   `Copy-Item .env.example .env`.
3. Use the default named volume for better disk performance. If the WSL 2 VM
   needs more memory, edit `%UserProfile%\.wslconfig` and add a `[wsl2]` section
   with a value such as `memory=8GB`, sized to leave enough RAM for Windows.
   Quit Docker Desktop, run `wsl --shutdown`, and reopen Docker Desktop.
   [WSL configuration reference](https://learn.microsoft.com/windows/wsl/wsl-config)
4. Follow the configuration and startup steps below.

## Configure and start

1. Open `.env` in a text editor. Enter your own `BARNER_EMAIL`, set a unique
   `BARNER_PASSCODE` of at least eight characters, and choose a
   `STORAGE_LIMIT` of at least `10GB`. Compose accepts single quotes for a
   literal value containing dollar signs.
2. Keep the default `PORT=8080` or choose an unused port. To place the data on
   a separate Linux disk, add `BARNER_DATA=/mnt/bigdisk/barner` to `.env`.
   Create the directory first and assign it to the container user with
   `sudo chown 1000:1000 /mnt/bigdisk/barner`.
3. Run `docker compose up -d`. The first run may build the image. When the
   container has started, open `http://localhost:8080/` and sign in. For a
   remote install, replace `localhost` with the server's address and use your
   configured port.

After you edit `.env`, run `docker compose up -d` again so Compose applies
the new environment. Changing the email or passcode ends existing sessions.

## Operate and upgrade

- Check status with `docker compose ps` and follow logs with
  `docker compose logs -f barner`. Press Ctrl+C to exit the log viewer.
- Stop with `docker compose stop` and resume with `docker compose up -d`.
- Back up first, then upgrade a published installation with
  `docker compose pull && docker compose up -d`. For a source installation,
  update the checked-out source and run `docker compose up -d --build`.
- To add a font, run `docker compose cp MyFont.ttf barner:/data/fonts/` with
  your TTF or OTF file, then run `docker compose restart barner`.

## Back up and restore

Run these commands from the Compose folder. Keep the backup archives and any
separate copy of `.env` in private storage.

1. Stop Barner with `docker compose stop barner`.
2. Run `docker compose run --rm --no-deps -T --user 0 barner tar -C /data -czf - . > barner-data.tar.gz`.
   On Windows use WSL or Command Prompt for binary redirection.
3. Restart with `docker compose up -d`.
4. To restore, stop Barner and point it at empty storage. For a named volume,
   set `COMPOSE_PROJECT_NAME=barner-restored` in `.env` to create a new volume.
   For a bind mount, choose a new empty `BARNER_DATA` directory. Run
   `docker compose run --rm --no-deps -T --user 0 barner tar -C /data -xzf - < barner-data.tar.gz`
   from Bash or Command Prompt, then run `docker compose up -d`.

## Troubleshoot

- For startup errors, check the logs for the named `.env` variables.
- If the page will not open, check the port in `.env`, container status, and
  the server firewall. If the logs show a data permissions error, check the
  ownership of your bind mount.
- If Sinhala shaping is unavailable, inspect `/api/health` on your Barner
  origin and check that you are using the supplied image with its bundled fonts.
- If sign-in is locked, wait for the displayed time. Behind your own proxy,
  clients share the proxy's IP for lockout purposes.

## Network access

Plain HTTP sends the passcode unencrypted. For remote access, use a VPN or
terminate HTTPS at your own reverse proxy and restrict direct access to
Barner's HTTP port. Check your VPS provider's acceptable-use policy before
using BitTorrent. Some providers forbid it.
