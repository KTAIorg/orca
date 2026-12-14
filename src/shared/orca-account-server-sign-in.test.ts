import { describe, expect, it } from 'vitest'
import { isOrcaCloudSignInPage } from './orca-account-server-sign-in'

describe('KT confirmation links', () => {
  it('allows only the configured bot and its start parameter', () => {
    expect(isOrcaCloudSignInPage('https://t.me/kt_official_service_bot?start=login_test')).toBe(
      true
    )
    expect(
      isOrcaCloudSignInPage('https://t.me/approved_bot?start=login_test', null, 'approved_bot')
    ).toBe(true)
  })

  it.each([
    'https://t.me/unrelated_bot?start=login_test',
    'https://t.me/kt_official_service_bot',
    'https://t.me/kt_official_service_bot?start=login_test&next=elsewhere',
    'https://t.me/kt_official_service_bot?start=',
    'https://t.me/kt_official_service_bot/?start=login_test',
    'http://t.me/kt_official_service_bot?start=login_test',
    'https://t.me.evil.example/kt_official_service_bot?start=login_test',
    'https://user@t.me/kt_official_service_bot?start=login_test'
  ])('rejects %s', (url) => {
    expect(isOrcaCloudSignInPage(url)).toBe(false)
  })

  it('still permits the KT bot beside a configured KT Identity origin', () => {
    expect(
      isOrcaCloudSignInPage(
        'https://t.me/kt_official_service_bot?start=login_test',
        'https://login.ktyun.cc'
      )
    ).toBe(true)
  })
})

describe('official Orca sign-in pages', () => {
  it('keeps the configured-origin restriction', () => {
    expect(isOrcaCloudSignInPage('https://login.onorca.dev/v1/desktop/auth/authorize')).toBe(true)
    expect(
      isOrcaCloudSignInPage(
        'https://staging.example.test/authorize',
        'https://staging.example.test'
      )
    ).toBe(true)
    expect(
      isOrcaCloudSignInPage('https://login.onorca.dev/authorize', 'https://staging.example.test')
    ).toBe(false)
  })
})
