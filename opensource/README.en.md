# laolv CMS · 1.2.0

[Chinese](README.md) · **English** · [English docs](docs-en/index.html)

Four Chinese-language site programs that install separately and share one core and one admin panel:

| Package | What it is | What the admin panel does |
|---|---|---|
| **laolv-blog** | Blog / content site | Posts, categories, pages, comments, subscriptions, media, themes, import/export |
| **laolv-forum** | Forum / community | Boards, topics, replies, reports, bans, moderation, moderators, DMs, SSO |
| **laolv-stat** | Web analytics | PV/UV, referrers with AI-source attribution, events, funnels, retention, realtime |
| **laolv-corp** | Company site | Home, products, cases, pages, contact forms, careers, shop, five layouts |

Install the one you need. Add another later with one click in the admin panel — no reinstall, existing data untouched.

- **MIT.** Commercial use and modification allowed.
- **Zero runtime dependencies.** Node built-ins only; there is no npm install step.
- **One file per channel.** Each channel is a single SQLite database; backup is a file copy.
- **One account system.** All channels share one user center.
- **Secure defaults.** Read-only app directory, non-root containers, all capabilities dropped, ports bound to `127.0.0.1`.

## Install one channel

```bash
tar xzf laolv-blog-1.2.0.tgz && cd laolv-blog-1.2.0
./laolvctl init          # writes .env from the template: random keys + install dir, mode 600
docker compose up -d
```

`init` creates `.env` itself — no `cp` needed. If you want to change ports or domains first,
you can `cp .env.example .env`, edit it, then run `./laolvctl init`: it only fills the keys
that are still blank and never overwrites lines you changed.

Open `http://127.0.0.1:8082/`; the first run creates the administrator account.
Everything else is managed from that single admin panel.

- No Node on the host is fine: `laolvctl` falls back to the Node inside the app image, so Docker is the only requirement.
- Public hosting: set your domain in `.env`, then `./laolvctl proxy on` to run Caddy with automatic certificates (it layers `compose.proxy.yml`).

## Add another channel

Admin → Modules → uninstalled channel → **Install**.

It downloads the official channel package, verifies sha256, unpacks to `channels/<key>/`, starts the containers and enables the menu. Removing the containers keeps the data.

This feature is opt-in because it needs the Docker socket:

```bash
./laolvctl web-install on     # start the installer (internal network only, no public port)
./laolvctl web-install off    # stop it and remove the container
```

Or stay on the command line:

```bash
./laolvctl channel list
./laolvctl channel add forum
./laolvctl channel remove forum
```

## Commands

```bash
./laolvctl status
./laolvctl backup --all
./laolvctl backup --all --gzip --keep 7
./laolvctl channel list
docker compose logs -f app-blog
```

## Ports

| Service | Default | Note |
|---|---|---|
| Account center | 8081 | shared by all channels |
| Blog / Company | 8082 / 8086 | front end and admin in one process |
| Forum (public) | 8083 | what visitors see |
| Forum (admin) | 8084 | the unified admin panel |
| Analytics | 8085 | collection and reports |
| Analytics admin | 8087 | unified admin panel |

All bound to `127.0.0.1`; public access goes through a reverse proxy.

## Upgrade

```bash
./laolvctl backup --all
docker compose down
# replace everything except data/ and .env with the new package
docker compose up -d --build
```

`data/` and `.env` are never touched.

## Layout

```
laolv-blog-1.2.0/
├── compose.yml           # services for this channel
├── compose.install.yml   # installer for one-click channel installs (off by default)
├── compose.tools.yml     # runs laolvctl in the image when the host has no Node
├── .env.example
├── laolvctl
├── laolvctl.js
├── src/                  # this channel plus the core
├── shells/blog/          # module list for this channel
├── channels/catalog.json # installable channels
└── Dockerfile
```

## License

MIT. See LICENSE.
