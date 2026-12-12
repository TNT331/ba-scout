#!/usr/bin/env node
/*
 * Writes update.json for a release (the file the BA Scout updater reads). Node only, no packages needed.
 *
 * RELEASE CHECKLIST (manual upload to https://github.com/TNT331/ba-scout-releases)
 *  1. Build with the new version in package.json: build-portable.bat (or Actions > Build Windows; unzip
 *     the downloaded artifact once). You get dist\BA-Scout-Portable-<version>.zip.
 *  2. Save the current update.json as previous.json (skip for the very first release):
 *     https://github.com/TNT331/ba-scout-releases/releases/latest/download/update.json
 *     Write the notes: notes-en.txt and notes-ja.txt, one short line per line, saved as UTF-8.
 *  3. node scripts\make-update-json.js dist\BA-Scout-Portable-<version>.zip minor notes-en.txt notes-ja.txt previous.json
 *     ("major" instead of "minor" = red update). It writes dist\update.json next to the zip.
 *  4. On ba-scout-releases: Releases > Draft a new release. Tag: v<version> (exactly, new tag). Title:
 *     BA Scout <version>. Drag in BOTH files: the zip and update.json. Wait until both finish uploading.
 *  5. Publish release ("Set as the latest release" ticked). Open the update.json link from step 2: it
 *     must show the new version. Never edit or re-upload the zip of a published release (its sha256 is
 *     in update.json); fix things with a new version instead.
 */
'use strict'
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const USAGE = `Writes update.json for a BA Scout release.

Usage:
  node scripts/make-update-json.js <zip> <major|minor> <notes-en.txt> <notes-ja.txt> [previous update.json] [options]

  <zip>             the built BA-Scout-Portable-<version>.zip (version must match package.json)
  major|minor       major = red update for everyone; minor = yellow (red for anyone older than lastMajor)
  <notes-en.txt>    release notes in English, one short line per line
  <notes-ja.txt>    the same in Japanese (UTF-8)
  previous          update.json of the current latest release; carries over lastMajor, minVersion and
                    history. Needed for a minor release.

Options:
  --min-version x.y.z   older installs can't update by themselves ("Download manually").
                        Default: the previous release's minVersion; first release: this version.
  --out <file>          where to write (default: update.json next to the zip)
`

const VER = /^\d+\.\d+\.\d+$/
const ZIP_NAME = /^BA-Scout-Portable-[0-9.]+\.zip$/

function die(msg) {
  console.error('Error: ' + msg)
  process.exit(1)
}

/** -1, 0 or 1, number by number */
function cmp(a, b) {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1
  return 0
}

/** One note per non-empty line; a leading "- " or "* " is dropped */
function readNotes(file, label) {
  if (!fs.existsSync(file)) die(`${label} notes file not found: ${file}`)
  const lines = fs
    .readFileSync(file, 'utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-*]\s+/, '').trim())
    .filter(Boolean)
  if (!lines.length) die(`${label} notes file is empty: ${file}`)
  if (lines.some((l) => l.includes('\uFFFD'))) die(`${label} notes file isn't UTF-8: ${file} (save it as UTF-8)`)
  return lines
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256')
    fs.createReadStream(file)
      .on('data', (d) => h.update(d))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')))
  })
}

async function main() {
  const args = process.argv.slice(2)
  if (!args.length || args.includes('-h') || args.includes('--help')) {
    console.log(USAGE)
    process.exit(args.length ? 0 : 1)
  }
  const opts = {}
  const pos = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--min-version' || args[i] === '--out') {
      if (i + 1 >= args.length) die(`${args[i]} needs a value`)
      opts[args[i].slice(2)] = args[++i]
    } else if (args[i].startsWith('--')) die(`unknown option ${args[i]}\n\n${USAGE}`)
    else pos.push(args[i])
  }
  if (pos.length < 4 || pos.length > 5) die(`expected 4 or 5 arguments, got ${pos.length}\n\n${USAGE}`)
  const [zipPath, level, enFile, jaFile, prevFile] = pos

  if (level !== 'major' && level !== 'minor') die(`level must be major or minor, not "${level}"`)
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'))
  const version = String(pkg.version)
  if (!VER.test(version)) die(`package.json version "${version}" isn't x.y.z`)

  if (!fs.existsSync(zipPath) || !fs.statSync(zipPath).isFile()) die(`zip not found: ${zipPath}`)
  const zipName = path.basename(zipPath)
  if (!ZIP_NAME.test(zipName)) die(`zip name must look like BA-Scout-Portable-<version>.zip, not "${zipName}"`)
  if (zipName !== `BA-Scout-Portable-${version}.zip`) die(`zip is "${zipName}" but package.json says ${version}: rebuild or fix the version`)

  const notes = readNotes(enFile, 'English')
  const notesJa = readNotes(jaFile, 'Japanese')

  let prev = null
  if (prevFile) {
    if (!fs.existsSync(prevFile)) die(`previous update.json not found: ${prevFile}`)
    try {
      prev = JSON.parse(fs.readFileSync(prevFile, 'utf8').replace(/^\uFEFF/, ''))
    } catch {
      die(`previous update.json isn't valid JSON: ${prevFile}`)
    }
    if (!prev || !VER.test(String(prev.version))) die(`previous update.json has no valid version: ${prevFile}`)
    if (cmp(version, prev.version) <= 0) die(`version ${version} must be newer than the previous release ${prev.version}: bump package.json`)
  }
  if (level === 'minor' && !prev) die('a minor release needs the previous update.json (for lastMajor). For the very first release use major.')

  const lastMajor = level === 'major' ? version : String(prev.lastMajor || '')
  if (!VER.test(lastMajor)) die('previous update.json has no valid lastMajor')

  const minVersion = opts['min-version'] || (prev && prev.minVersion) || version
  if (!VER.test(String(minVersion))) die(`minVersion "${minVersion}" isn't x.y.z`)
  if (cmp(minVersion, version) > 0) die(`minVersion ${minVersion} can't be newer than this version ${version}`)

  // Up to 5 previous releases, newest first
  const history = []
  if (prev) {
    const entry = (r) => ({ version: String(r.version), level: r.level === 'major' ? 'major' : 'minor', date: r.date || null, notes: Array.isArray(r.notes) ? r.notes : [], notesJa: Array.isArray(r.notesJa) ? r.notesJa : [] })
    for (const r of [prev, ...(Array.isArray(prev.history) ? prev.history : [])]) {
      if (!r || !VER.test(String(r.version)) || cmp(String(r.version), version) >= 0) continue
      if (history.some((h) => h.version === String(r.version))) continue
      history.push(entry(r))
    }
    history.sort((a, b) => cmp(b.version, a.version))
    history.splice(5)
  }

  const size = fs.statSync(zipPath).size
  const sha256 = await sha256File(zipPath)
  const out = {
    format: 1,
    version,
    level,
    lastMajor,
    minVersion,
    date: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    notes,
    notesJa,
    history,
    zip: { name: zipName, size, sha256 }
  }
  const outFile = opts.out || path.join(path.dirname(zipPath), 'update.json')
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2) + '\n')
  console.log(`Wrote ${outFile}`)
  console.log(`  version ${version} (${level}), lastMajor ${lastMajor}, minVersion ${minVersion}, ${history.length} older releases in history`)
  console.log(`  zip ${zipName}, ${size} bytes, sha256 ${sha256}`)
  console.log(`Upload both to a new release tagged v${version} on TNT331/ba-scout-releases.`)
}

main().catch((e) => die(e.message))
