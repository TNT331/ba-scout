// The version this build reports: package.json's, plus the build number on nightly test builds
// (3.33.0.14 = nightly 14 of 3.33.0). The number is set when GitHub builds a nightly (BA_BUILD).
import { app } from 'electron'

declare const __BA_BUILD__: string | undefined

const build = typeof __BA_BUILD__ === 'string' && /^\d{1,6}$/.test(__BA_BUILD__) ? __BA_BUILD__ : ''

const base = app.getVersion()
// Nightly builds carry the 4-number version in package.json; older nightlies only had the build number baked in
export const APP_VERSION = base.split('.').length > 3 || !build ? base : base + '.' + build
export const IS_NIGHTLY = APP_VERSION.split('.').length > 3
