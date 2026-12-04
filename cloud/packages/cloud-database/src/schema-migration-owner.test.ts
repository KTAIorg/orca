import { describe, expect, it } from 'vitest'
import type { CloudDatabase } from './cloud-database.js'
import { applyOwnedPostgresSchema } from './schema-migration-owner.js'

describe('owned PostgreSQL schema migration', () => {
  it('initializes the service schema before creating the migration ledger', async () => {
    const events: string[] = []
    const session = {
      query: async (sql: string) => {
        if (sql.includes('CREATE TABLE IF NOT EXISTS orca_schema_data_changes')) {
          events.push('ledger')
        }
        return []
      }
    } as CloudDatabase

    await applyOwnedPostgresSchema({
      session,
      transaction: async <T>(operation: (transaction: CloudDatabase) => Promise<T>): Promise<T> =>
        operation(session),
      service: 'sharing-test',
      schemaStatements: [],
      lockTimeoutMs: 1_000,
      beforeSchema: async () => {
        events.push('beforeSchema')
      }
    })

    expect(events).toEqual(['beforeSchema', 'ledger'])
  })
})
