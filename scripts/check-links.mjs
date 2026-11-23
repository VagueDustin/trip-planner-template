#!/usr/bin/env node
// Checks every url, booking_url and source in the trip's research/*.json and reports dead and
// redirected links. Report only: it never edits the data. Exits 1 when a link is dead.
// Usage: npm run check-links [-- trip/research/one-file.json ...]
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TRIP_DIR } from '../trip-dir.mjs'

const DIR = join(TRIP_DIR, 'research')
const CONCURRENCY = 6
const TIMEOUT_MS = 20000
const HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9,ja;q=0.8,ko;q=0.7',
}

async function probe(url, method) {
  const res = await fetch(url, { method, headers: HEADERS, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) })
  res.body?.cancel().catch(() => {}) // status is enough; don't download pages
  return { status: res.status, final: res.url }
}

/** HEAD first; many sites refuse or mishandle HEAD, so fall back to GET on any error status. */
async function check(url) {
  let r
  try { r = await probe(url, 'HEAD') } catch { r = null }
  if (!r || r.status >= 400) {
    try { r = await probe(url, 'GET') } catch (e) {
      const code = e.name === 'TimeoutError' ? 'timed out' : (e.cause?.code ?? e.message)
      // Node lacks the missing intermediate certificates that browsers fetch for themselves.
      if (/UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT/.test(code)) return { kind: 'blocked', detail: `${code} (incomplete certificate chain)` }
      return { kind: 'dead', detail: code }
    }
  }
  // 401/403/429 and Cloudflare-style 503s are usually bot walls, not missing pages.
  if ([401, 403, 429, 503].includes(r.status)) return { kind: 'blocked', detail: `HTTP ${r.status}` }
  if (r.status >= 400) return { kind: 'dead', detail: `HTTP ${r.status}` }
  const same = (a, b) => a.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') === b.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
  return same(url, r.final) ? { kind: 'ok' } : { kind: 'redirected', detail: r.final }
}

async function main(args) {
  const files = (args.length ? args.map((f) => resolve(f)) : readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => join(DIR, f)))
  const uses = new Map() // url -> ["file: id (field)"]
  for (const path of files) {
    for (const it of JSON.parse(readFileSync(path, 'utf8'))) {
      const add = (u, field) => { if (typeof u === 'string' && u) uses.set(u, [...(uses.get(u) ?? []), `${basename(path)}: ${it.id} (${field})`]) }
      add(it.url, 'url'); add(it.booking_url, 'booking_url'); for (const s of it.sources ?? []) add(s, 'source')
    }
  }
  const urls = [...uses.keys()], results = new Map()
  let next = 0, done = 0
  const worker = async () => {
    while (next < urls.length) {
      const u = urls[next++]
      results.set(u, await check(u))
      if (process.stderr.isTTY) process.stderr.write(`\r${++done}/${urls.length} checked`)
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  if (process.stderr.isTTY) process.stderr.write('\n')

  const by = (k) => urls.filter((u) => results.get(u).kind === k)
  const section = (title, list, showDetail = true) => {
    if (!list.length) return
    console.log(`\n${title} (${list.length})`)
    for (const u of list) {
      console.log(`  ${u}${showDetail ? `\n    -> ${results.get(u).detail}` : ''}`)
      for (const use of uses.get(u)) console.log(`       ${use}`)
    }
  }
  const dead = by('dead'), blocked = by('blocked'), moved = by('redirected')
  section('Dead', dead)
  section('Unsure (bot protection, login or certificate chain; check in a browser)', blocked)
  section('Redirected', moved)
  console.log(`\n${urls.length} links in ${files.length} file${files.length > 1 ? 's' : ''}: ${by('ok').length} ok, ${moved.length} redirected, ${blocked.length} unsure, ${dead.length} dead`)
  process.exitCode = dead.length ? 1 : 0
}

main(process.argv.slice(2))
