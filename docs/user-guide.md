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

## Managing files

Open **Files** to browse the library. Use **Videos**, **Subtitles**, **Outputs**,
or **Previews** to filter by type and **Search files** to find a filename.
Selecting a video name opens its source page.

The **Storage** meter shows used, reserved, and available space. The effective
limit uses the smaller of `STORAGE_LIMIT` and the disk capacity available to
Barner after leaving 2 GiB free. Active operations reserve space before writing.
If a reservation will not fit, Barner reports the amount needed and the space
available. Existing files stay in the library until you delete them or their
retention period ends.

Unpinned videos, subtitles, and outputs are eligible for automatic deletion
`RETENTION_DAYS` days after creation. Set `RETENTION_DAYS=0` to keep those files
indefinitely. Unpinned previews are eligible after 24 hours. Barner checks at
startup and hourly. Choose **Pin** to keep a file, or **Unpin** to restore its
countdown from the original creation date. Active jobs protect the files they use.

Use **Delete** for one file or select several and choose **Delete selected**.
The confirmation shows how much space the deletion will free. If you see **Used
by an active job**, **View job** opens its job link. A **Missing** file can still
be removed from the library with **Delete**.

**Download** saves the file. **Copy link** copies its full URL for sharing or
for use in a download manager that supports resume. Anyone with the link can
download the file without signing in. In **Link settings**, use **Expires at**
and **Save expiry** to set a deadline, **Clear expiry** to remove it, **Revoke**
to disable a link, or **Regenerate** to replace the URL. Deleting a file also
disables its links.

## Jobs

**Jobs** shows running and waiting work under **Active**, upcoming work under
**Queue**, and finished work under **History**. **Recent jobs** on Home links to
up to five of the newest jobs.

- **Queued** jobs show their position for that kind of work. Previews have a
  separate slot and can start while burns are running.
- **Waiting** means a job needs more storage. The row shows the required and
  available space. Free space from **Files** and the job starts automatically
  when enough space and a slot are available.
- **Running** jobs show live progress, phase, speed when available, and estimated
  time remaining. Choose **Cancel** to stop a job and remove its temporary data.
  Confirm with **Cancel job** for a running job.
- **Completed** jobs show the elapsed time and the size of available outputs.
  Use **Download**, **Copy link**, or **Open video** from the row menu when available.
- **Failed** and **Cancelled** jobs can be started again with **Retry**. This creates
  a new attempt with the same options. A resumable transfer that failed can reuse
  its partial data for up to 24 hours. Select **Details** and **Copy log** to get
  the diagnostic output from a failed job.

On restart, queued jobs stay in the queue. Interrupted running jobs return to
the queue with the note **Interrupted by restart**. Resumable transfers can
continue from partial data. Other jobs start over.

Finished records are kept for 30 days. **Clear history** removes the records
immediately. Their output files remain in **Files** and follow normal retention.

## Adding videos

- **Upload from your computer.** Drop one or more files on the Home input or
  choose **Upload file**. Each file has its own progress row on Home and Jobs.
  If the connection drops, the upload retries automatically. After a reload, choose
  the same file in the same browser to resume from the server's confirmed offset.
  An unfinished upload expires after 24 hours without activity.
- **Download from a link.** Paste a direct HTTP or HTTPS download URL and press
  Enter. Share pages return HTML and show “This link opens a web page, not a file.
  Use the direct download link.” Private network addresses are disabled unless
  you set `ALLOW_PRIVATE_LINKS=true` in your deployment configuration.
- **Download a torrent.** Paste a magnet link, drop a `.torrent` file, or choose
  **Torrent file**. For a pack, check the files you want in **Choose torrent files**
  and select **Download** when they fit. Barner stops the torrent when the selected
  files finish and does not seed. Check your VPS provider's BitTorrent policy
  before using torrents.
- **Extract an archive.** Upload or download ZIP, RAR, or 7z archives. Keep all
  parts of a multi-volume RAR together in the torrent selection. Barner stores the
  videos and subtitles it finds and skips nested archives. Password-protected
  archives show “This archive is password-protected, which is not supported”.
  To upload a separate subtitle, the upload message directs you to its video's page.

## Understanding the video page

After ingest, Barner analyzes the video automatically. Select **Open** when
the “is ready” notification appears, select the video name in **Files**, or use
**Open video** on the job row in **Jobs**. If the page says **Analyzing video**,
leave it open. It updates as soon as the analysis finishes.

The header shows the filename, size, duration, and resolution. Use **Download**
to save the source or **Delete** to remove it. **Source** shows the container,
codec, frame rate, aspect ratios, bit depth, SDR or HDR format, and other video
properties. **Interlaced (will be deinterlaced)** describes how Barner will
handle an interlaced source during a burn.

**Audio tracks** lists the languages, codecs, channel counts, and layouts.
**Subtitle tracks** shows embedded subtitles with **Text** or **Image** labels.
**Default** and **Forced** show the original track flags. Separate subtitle files
associated with the video appear under **Subtitles**.

“The end of this file looks damaged or incomplete. A burn may stop early.” means
Barner kept the source after the end failed a decode check. If Barner cannot open
the file, find a video stream, or determine the duration, it removes the source
and records “This file is not a playable video” in **Jobs**.

## Adding subtitles

Open a video and find **Subtitles**. Select a companion file or an embedded
track under **Subtitle source**, or use **Choose subtitle files**. You can also
drop files onto the card. A successful upload becomes the selected source.
Choose both the matching `.idx` and `.sub` files together for VobSub.

Text formats include SRT, WebVTT, ASS, SSA, MicroDVD, SubViewer, SBV, SAMI,
and TTML/DFXP. Barner detects the text encoding and shows the first five cues
and their times. If the text looks wrong, change **Encoding** to re-read the
original file. Unicode UTF-8 is a good choice when saving subtitles yourself.
PGS (`.sup`), VobSub, and embedded bitmap tracks are shown as **Image subtitles**.

Open **Advanced** to choose **Font**, **Size**, **Text colour**, **Outline colour**,
**Outline width**, **Shadow**, **Background box**, **Box opacity (%)**, **Bold**,
**Position**, and **Vertical margin (%)**. The browser remembers style options
for new videos. ASS and SSA retain their own styling and positioning until you
enable **Override file styles**. Image subtitles support **Timing shift (ms)**.
A negative shift moves cues earlier and a positive shift moves them later.
For example, enter `-1500` if the subtitles are 1.5 seconds late. Each new video
starts with a shift of zero.

To add a font, place its `.ttf` or `.otf` file in the `fonts` folder of your
Barner data volume (`/data/fonts` inside the container). Restart Barner and
reopen **Advanced** to find its family in **Font**.
