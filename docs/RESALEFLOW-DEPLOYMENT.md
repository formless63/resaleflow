# Run ResaleFlow

Use Node 26 and Bun 1.4.5 for development. The production Dockerfile builds a Node 26 application and a separately restartable deterministic worker. PostgreSQL 18 stores organization records and pg-boss state. Store uploaded bytes in a private S3-compatible bucket. Core startup does not depend on eBay, Loxep, AI, paid search or optional tools.

## Local workbench with synthetic data

Use a private loopback environment. Mailpit captures test messages, including working sign-in links. Keep it local and use an address under `example.test`.

Install the locked packages, create a private environment file, and start the PostgreSQL and Mailpit dependencies.

```bash
bun install --frozen-lockfile
cp .env.example .env.local
chmod 600 .env.local
docker compose up -d --wait postgres
bun run email:dev:mailpit
bun run storage:dev:rustfs
```

Set these values in `.env.local`. Generate a distinct secret with `openssl rand -hex 32` and use it for `BETTER_AUTH_SECRET`. The shown storage values are the included RustFS development defaults.

```dotenv
APP_BASE_URL=http://127.0.0.1:3000
MAGIC_LINK_ENABLED=true
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
SMTP_SECURITY=opportunistic
EMAIL_FROM_ADDRESS=resaleflow@example.test
EMAIL_FROM_NAME=ResaleFlow

STORAGE_BUCKET=starter-storage
STORAGE_REGION=us-east-1
STORAGE_ENDPOINT=http://127.0.0.1:9000
STORAGE_ACCESS_KEY_ID=starter-storage-dev
STORAGE_SECRET_ACCESS_KEY=local-storage-only-not-for-production
STORAGE_FORCE_PATH_STYLE=true
```

Run both migration jobs, check storage, and start Vite. Use the same URL in the browser and app configuration. Bun loads `.env.local` and passes the environment to child commands.

```bash
bun run db:migrate
bun run jobs:migrate
bun run jobs:doctor
bun run storage:check
bun run dev
```

Open [ResaleFlow](http://127.0.0.1:3000), request a link for a test address and open it from [Mailpit](http://127.0.0.1:8025). Create or select an organization before working with scoped content. Start `bun run jobs:worker` in a separate terminal when testing background operations.

If ports are occupied, set explicit loopback ports for the dependencies and adjust the corresponding URLs in `.env.local`. Vite accepts an override via `bun run dev --port 3100 --strictPort`. Use explicit Compose project names for separate fixtures and preserve their volume identity across restarts. The starter storage helper starts only RustFS and explicitly creates its configured development bucket. Image and inbox data survive according to the storage and Mailpit configuration.

### LAN fixture access

For a synthetic workbench shared on a trusted LAN, set `APP_BASE_URL` to `http://<host-lan-ip>:3130` in the private environment and run `bun run dev --host 0.0.0.0 --port 3130 --strictPort`. Use that exact LAN address when opening the sign-in page and its link. Keep PostgreSQL, S3 and SMTP on their private or loopback interfaces. The test mail inbox contains usable links, so share it only with people who have access to the fixture.

For optional image rendering, install the locked toolbox with `uv sync --locked --project tools/resaleflow-tools` and set `RESALEFLOW_IMAGE_TOOLBOX` to the trusted launcher’s absolute path. Restart the app to apply the setting. The [photography guide](RESALEFLOW-PHOTOGRAPHY.md) describes limits and the shared CLI recipe. Enabled model files are private CLI tooling.

## Self-hosted Compose

The checked-in `compose.yaml` includes the app, PostgreSQL, the worker, and one-shot migrations. The database and application host bindings default to loopback. Run behind a private HTTPS reverse proxy or use HTTPS access controlled by your organization. Production Better Auth cookies require HTTPS. Set `APP_BASE_URL` to the exact external origin.

1. Start from `.env.example` in a private deployment directory. Set strong `POSTGRES_PASSWORD` and `BETTER_AUTH_SECRET` values. Hex passwords avoid URL-encoding differences in the starter's Compose connection strings. Configure a trusted OIDC/GitHub identity provider or SMTP magic links behind your access boundary.
2. Provide an existing private bucket and scoped storage credentials. Set region and the S3 endpoint for the provider. For AWS, use the deployment's supported server credential chain if preferred. Set `STORAGE_FORCE_PATH_STYLE=true` where the S3 server requires it. Keep the bucket private and enable appropriate backups/versioning. Use a container-reachable endpoint in Compose. Any optional reference UI that issues browser-side signed uploads also requires a browser-reachable endpoint and origin-specific CORS.
3. Point the Compose build context at the checkout or supply an explicitly built application image. Build and migrate before serving traffic.

```bash
docker compose config --quiet
docker compose build app
docker compose up -d --wait postgres
docker compose run --rm migrate
docker compose run --rm jobs-migrate
docker compose run --rm worker node .output/jobs-doctor.mjs
docker compose up -d worker
docker compose up -d --wait app
```

For a containerized fixture with local storage, merge `compose.storage.yaml` into the selected Compose project with both `-f` flags and select `--profile rustfs`. Start RustFS, bootstrap the fixture bucket using the loopback published endpoint, and set the app endpoint to `http://rustfs:9000`. The storage helper and the merged stack use separate storage instances unless configured under the same Compose project. Avoid starting both on the same ports.

Probe `/api/health` for database/application readiness. Probe bucket access separately with the matching server environment using `bun run storage:check`. The CLI/operator toolchain has its own diagnostics. Record app revision, database dump and matching object recovery point before upgrades. Test restores in an isolated project before relying on backups. A regular `docker compose down` retains the named PostgreSQL volume.
