const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { setTimeout: pause } = require('node:timers/promises')
const { test } = require('node:test')
const { createPiReviewJobs } = require('../vps/piReviewJobs')

const exec = promisify(execFile)

async function fixture(t) {
  const temp = fs.mkdtempSync(path.join(tmpdir(), 'nimbus-pi-test-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  const repoDir = path.join(temp, 'repo')
  fs.mkdirSync(repoDir)
  await exec('git', ['init', '-q'], { cwd: repoDir })
  fs.writeFileSync(path.join(repoDir, 'sample.txt'), 'committed')
  await exec('git', ['add', 'sample.txt'], { cwd: repoDir })
  await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'fixture'], { cwd: repoDir })
  fs.writeFileSync(path.join(repoDir, 'sample.txt'), 'dirty')
  fs.writeFileSync(path.join(repoDir, '.env'), 'untracked')
  return {
    repoDir, stateDir: path.join(temp, 'state'), image: 'pi-review:test',
    model: 'test/model', apiKey: 'test-key',
    redactText: (text) => text.replaceAll('test-key', '[redacted]'),
  }
}

async function resultFor(jobs, id) {
  for (let i = 0; i < 350; i++) {
    const item = jobs.read(id)
    if (item.status !== 'running') return item
    await pause(10)
  }
  assert.fail('Pi job did not finish')
}

test('Pi review returns immediately, deduplicates by request, and saves a redacted report', async (t) => {
  const config = await fixture(t)
  let invocations = 0
  let snapshot
  const options = {
    ...config, run: async (file, args, runOptions) => {
      if (file !== 'docker') return exec(file, args, runOptions)
      if (args[0] === 'run') {
        invocations++
        const mount = args[args.indexOf('--mount') + 1]
        snapshot = mount.split(',')[1].slice('source='.length)
        assert.equal(fs.readFileSync(path.join(snapshot, 'sample.txt'), 'utf8'), 'committed')
        assert.equal(fs.existsSync(path.join(snapshot, '.env')), false)
        assert.equal(args[args.indexOf('--tools') + 1], 'read,grep,find,ls')
        assert.ok(args.includes('--read-only'))
        assert.equal(runOptions.env.OPENROUTER_API_KEY, 'test-key')
        return { stdout: 'sample.txt:1 test-key' }
      }
      return { stdout: '' }
    },
  }
  const jobs = createPiReviewJobs(options)
  assert.equal(jobs.start('', 'invalid').code, 400)
  const accepted = jobs.start('Review sample.txt', 'request-a')
  assert.equal(accepted.code, 202)
  assert.equal(accepted.body.status, 'running')
  assert.equal(jobs.start('Review sample.txt', 'request-a').body.id, accepted.body.id)
  assert.equal(jobs.start('Review sample.txt', 'request-b').code, 409)
  const done = await resultFor(jobs, accepted.body.id)
  assert.equal(done.status, 'done')
  assert.match(done.commit, /^[0-9a-f]{40}$/)
  assert.equal(done.report, 'sample.txt:1 [redacted]')
  assert.equal(invocations, 1)
  assert.equal(fs.existsSync(snapshot), false)
  assert.deepEqual(createPiReviewJobs(options).read(done.id), done)
})

test('Pi review reports timeouts without returning raw process errors', async (t) => {
  const config = await fixture(t)
  const jobs = createPiReviewJobs({
    ...config, run: async (file, args, options) => {
      if (file !== 'docker') return exec(file, args, options)
      if (args[0] === 'run') throw Object.assign(new Error('private task and credentials'), { killed: true })
      return {}
    },
  })
  const { body } = jobs.start('Check the repository', 'timeout')
  const result = await resultFor(jobs, body.id)
  assert.equal(result.status, 'timed_out')
  assert.doesNotMatch(JSON.stringify(result), /private task|test-key/)
  assert.equal(createPiReviewJobs({ ...config, apiKey: '' }), null)
})
