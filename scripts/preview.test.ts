import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

function yaml(path: string) {
  return JSON.parse(execFileSync('bun', ['-e', 'process.stdout.write(JSON.stringify(Bun.YAML.parse(await Bun.file(process.argv[1]).text())))', path], { encoding: 'utf8' }))
}

const compose = yaml('compose.preview.yaml') as any
const workflow = yaml('.github/workflows/ci.yml') as any
const catalog = JSON.parse(readFileSync('capabilities/catalog.json', 'utf8'))

test('preview uses one published image for app, worker and explicit migrations', () => {
  for (const service of ['app', 'worker', 'migrate']) {
    expect(compose.services[service].image).toBe(compose.services.app.image)
    expect(compose.services[service].build).toBeUndefined()
    expect(compose.services[service].environment.DATABASE_URL).toContain('PREVIEW_DB_PASSWORD:?')
  }
  for (const service of ['app', 'worker']) {
    expect(compose.services[service].depends_on.migrate.condition).toBe('service_completed_successfully')
  }
  expect(compose.services.migrate.command.join(' ')).toContain('&&')
  expect(compose.services.postgres.volumes).toContain('postgres-data:/var/lib/postgresql')
  expect(compose.services.postgres.ports).toBeUndefined()
  for (const service of ['app', 'mailpit']) expect(compose.services[service].ports[0]).toContain('PREVIEW_BIND:-127.0.0.1')
  expect(compose.services.mailpit.ports).toHaveLength(1)
  const auth = compose.services.app.environment.BETTER_AUTH_SECRET ?? compose.services.app.environment.NUXT_AUTH_SECRET
  expect(auth).toContain('PREVIEW_AUTH_SECRET:?')
  expect(compose.services.app.environment.SMTP_HOST).toBe('mailpit')
  expect(catalog.capabilities).toHaveLength(29)
  expect(catalog.referenceApplication.enabledCapabilities.length).toBe(29)
  expect(catalog.capabilities.every((entry: any) => entry.status === 'done' && entry.defaultInstalled === false)).toBe(true)
})

test('GHCR publishing requires a manual run on reference main and waits for every existing acceptance job', () => {
  const job = workflow.jobs['publish-preview']
  expect(workflow.on).toHaveProperty('workflow_dispatch')
  expect(job.if).toBe("github.event_name == 'workflow_dispatch' && github.repository == 'formless63/demo-starter-tanstack' && github.ref == 'refs/heads/main'")
  expect(job.needs).toEqual(workflow.jobs.verify ? ['verify', 'custom-add-ons'] : ['check', 'package-test'])
  expect(job.permissions).toEqual({ contents: 'read', packages: 'write' })
  const build = job.steps.find((step: any) => step.uses?.startsWith('docker/build-push-action@'))
  expect(build.with.platforms).toBe('linux/amd64')
  expect(build.with.push).toBe(true)
  expect(build.with.tags).toContain(':sha-${{ github.sha }}')
  expect(build.with.labels).toContain('org.opencontainers.image.source=')
  const verify = workflow.jobs.verify ?? workflow.jobs.check
  expect(verify.steps.some((step: any) => step.run === 'node scripts/preview-smoke.mjs')).toBe(true)
  for (const step of job.steps.filter((step: any) => step.uses?.startsWith('docker/'))) expect(step.uses).toMatch(/@[a-f0-9]{40}$/)
})
