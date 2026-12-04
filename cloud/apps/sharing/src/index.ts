import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { openCloudDatabase } from '@orca-cloud/cloud-database/cloud-database'
import { readSharingConfig } from './config.js'
import { sharingSchemaStatements } from './schema.js'
import { createSharingServer } from './server.js'

const config = readSharingConfig()
const database = await openCloudDatabase({
  service: 'sharing',
  databaseUrl: config.databaseUrl,
  dataDir: config.dataDir,
  schemaStatements: sharingSchemaStatements(Boolean(config.databaseUrl)),
  ...(config.databaseUrl
    ? {
        migrationOwner: {
          beforeSchema: async (transaction) => {
            await transaction.query('CREATE SCHEMA IF NOT EXISTS orca_share')
            await transaction.query('SET search_path TO orca_share')
          }
        }
      }
    : {})
})
const { app, metricsText } = createSharingServer({ database, config })
const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port })
const metricsServer = config.metricsPort
  ? serve({
      fetch: new Hono().get('/metrics', (context) =>
        context.body(metricsText(), 200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' })
      ).fetch,
      hostname: config.host,
      port: config.metricsPort
    })
  : null

async function shutdown(): Promise<void> {
  const closings = [server, metricsServer].filter((value) => value !== null).map(
    (value) =>
      new Promise<void>((resolve) => {
        value.close(() => resolve())
      })
  )
  await Promise.all(closings)
  await database.close()
}

process.once('SIGINT', () => void shutdown().then(() => process.exit(0)))
process.once('SIGTERM', () => void shutdown().then(() => process.exit(0)))
