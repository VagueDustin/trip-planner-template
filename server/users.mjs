// Manage who can sign in. Run it where the server's DATA folder is (inside the container, with Docker):
//   node server/users.mjs list
//   node server/users.mjs add <name> <owner|viewer>   asks for the password (typed twice, not shown)
//   node server/users.mjs passwd <name>               new password; signs that person out everywhere
//   node server/users.mjs remove <name>               they can't sign in or load anything any more
//   node server/users.mjs assistant-key               the assistant's Anthropic API key (not shown), into DATA/secrets.json
//   node server/users.mjs assistant-key --remove      turns the assistant off (unless ANTHROPIC_API_KEY is set)
// Piped input (echo pw | node server/users.mjs add ...) is read as the password, for scripts and tests.
import { mkdir, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hashPassword, NAME, readJson, ROLES, writeJson } from './util.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const file = join(process.env.DATA ?? join(here, '..', '.data'), 'users.json')
const [cmd, rawName, role] = process.argv.slice(2)
const name = (rawName ?? '').toLowerCase()
const die = (msg) => { console.error(msg); process.exit(1) }

let piped
async function ask(question) {
  const { stdin, stdout } = process
  if (!stdin.isTTY) {
    piped ??= (async () => { let s = ''; for await (const c of stdin) s += c; return s.split(/\r?\n/) })()
    return (await piped).shift() ?? ''
  }
  stdout.write(question)
  stdin.setRawMode(true)
  stdin.setEncoding('utf8')
  stdin.resume()
  return new Promise((done) => {
    let s = ''
    const on = (chunk) => {
      for (const ch of chunk) {
        const code = ch.charCodeAt(0)
        if (code === 13 || code === 10) { stdin.off('data', on); stdin.setRawMode(false); stdin.pause(); stdout.write('\n'); return done(s) }
        if (code === 3) { stdout.write('\n'); process.exit(130) } // Ctrl+C
        if (code === 127 || code === 8) s = s.slice(0, -1)
        else if (code >= 32) s += ch
      }
    }
    stdin.on('data', on)
  })
}

async function newPassword() {
  const pw = await ask('Password (8+ characters): ')
  if (pw.length < 8) die('Too short: use at least 8 characters.')
  if (process.stdin.isTTY && (await ask('Same again: ')) !== pw) die("Those didn't match. Nothing changed.")
  return hashPassword(pw)
}

await mkdir(dirname(file), { recursive: true })
const users = await readJson(file, {})
const known = () => Object.hasOwn(users, name) || die(`No user "${name}". Try: node server/users.mjs list`)

switch (cmd) {
  case 'list':
    for (const [n, u] of Object.entries(users)) console.log(`${n.padEnd(16)} ${u.role.padEnd(7)} since ${u.since}`)
    if (!Object.keys(users).length) console.log('No users yet. Add one: node server/users.mjs add <name> owner')
    break
  case 'add':
    if (!NAME.test(name)) die('Names are 1-32 lowercase letters, digits, dots, dashes or underscores.')
    if (!ROLES.includes(role)) die('Role must be owner (can change the plan) or viewer (read-only).')
    if (Object.hasOwn(users, name)) die(`"${name}" already exists. Use passwd to change the password.`)
    users[name] = { role, hash: await newPassword(), since: new Date().toISOString() }
    await writeJson(file, users)
    console.log(`Added ${name} (${role}).`)
    break
  case 'passwd':
    known()
    users[name] = { ...users[name], hash: await newPassword(), since: new Date().toISOString() }
    await writeJson(file, users)
    console.log(`Changed ${name}'s password; their other devices are signed out.`)
    break
  case 'remove':
    known()
    delete users[name]
    await writeJson(file, users)
    console.log(`Removed ${name}.`)
    break
  case 'assistant-key': {
    // The server reads it on the next question, so no restart. writeJson makes it mode 600.
    const secrets = join(dirname(file), 'secrets.json')
    if (rawName === '--remove') {
      await rm(secrets, { force: true })
      console.log('Removed the assistant key.')
    } else {
      const key = (await ask('Anthropic API key (not shown): ')).trim()
      if (!/^sk-ant-\S{20,}$/.test(key)) die("That doesn't look like an Anthropic API key (sk-ant-...). Nothing changed.")
      await writeJson(secrets, { anthropicApiKey: key }) // written fresh: it holds nothing else, and a damaged copy must not block the fix
      console.log('Saved the assistant key. It is used from the next question on.')
    }
    if (process.env.ANTHROPIC_API_KEY) console.log('Note: ANTHROPIC_API_KEY is set for the server, and it wins over the saved key.')
    break
  }
  default:
    die('Usage: node server/users.mjs list | add <name> <owner|viewer> | passwd <name> | remove <name> | assistant-key [--remove]')
}
