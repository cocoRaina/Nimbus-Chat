const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')

const run = promisify(execFile)
const TTL = 10 * 60_000
const EXPECTED_REPO = 'cocoRaina/Nimbus-Chat'
const SAFE_PATH = /^(src|tests|docs)\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(tsx?|m?js|cjs|css|md|json)$/

function createGitHubDrafts(env) {
  if (!env.GITHUB_TOKEN || env.GITHUB_REPO !== EXPECTED_REPO) return null
  const previews = new Map()

  async function github(path, { method = 'GET', body } = {}) {
    const response = await fetch('https://api.github.com/repos/' + EXPECTED_REPO + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: {
        Authorization: 'Bearer ' + env.GITHUB_TOKEN,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'Nimbus-Studio',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const result = await response.json().catch(() => null)
    if (!response.ok) throw new Error('GitHub 请求失败（HTTP ' + response.status + '）。')
    return result
  }

  async function preview(patch) {
    if (typeof patch !== 'string' || !patch.trim() || Buffer.byteLength(patch) > 48_000) {
      throw new Error('请输入不超过 48 KB 的 Git 补丁。')
    }
    for (const [id, draft] of previews) if (!draft.busy && draft.expiresAt < Date.now()) previews.delete(id)
    if (previews.size >= 12 || [...previews.values()].some((draft) => draft.busy)) throw new Error('待确认改动过多，请稍后再预览。')
    const id = randomUUID()
    const entry = { expiresAt: Date.now() + TTL, busy: true }
    previews.set(id, entry)
    let dir
    try {
      dir = await mkdtemp(join(tmpdir(), 'nimbus-github-'))
      const workspace = join(dir, 'repo')
      const patchFile = join(dir, 'change.patch')
      const gitEnv = {
        PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
      }
      const git = async (args, cwd = dir) => (await run('git', args, {
        cwd, env: gitEnv, timeout: 45_000, maxBuffer: 2 * 1024 * 1024,
      })).stdout
      await git(['clone', '--quiet', '--depth=1', '--no-tags', '--branch', 'main',
        'https://github.com/' + EXPECTED_REPO + '.git', workspace])
      await writeFile(patchFile, patch.endsWith('\n') ? patch : patch + '\n', { mode: 0o600 })
      try { await git(['apply', '--index', '--whitespace=error', patchFile], workspace) }
      catch { throw new Error('补丁无法应用到当前 main，请用最新版本重新生成。') }
      const changes = (await git(['diff', '--cached', '--name-status', '-z', '--no-renames'], workspace))
        .split('\0').filter(Boolean)
      if (!changes.length || changes.length > 16 || changes.length % 2) throw new Error('每次请提交 1 至 8 个文件。')
      const files = []
      for (let index = 0; index < changes.length; index += 2) {
        const [status, path] = changes.slice(index, index + 2)
        if (!['A', 'M'].includes(status) || !SAFE_PATH.test(path)) {
          throw new Error('工作台仅接受 src、tests 或 docs 下的文本文件新增和修改。')
        }
        const mode = await git(['ls-files', '--stage', '--', path], workspace)
        if (!mode.startsWith('100644 ')) throw new Error('工作台只接受普通文本文件。')
        const bytes = await readFile(join(workspace, path))
        if (bytes.length > 512_000 || bytes.includes(0)) throw new Error('改动中的文件不是受支持的文本文件。')
        files.push({ path, bytes })
      }
      const base = (await git(['rev-parse', 'HEAD'], workspace)).trim()
      const diff = await git(['diff', '--cached', '--no-ext-diff', '--no-color', '--no-renames'], workspace)
      if (Buffer.byteLength(diff) > 64_000) throw new Error('改动预览超过 64 KB，请拆成多次提交。')
      Object.assign(entry, { base, files, diff, busy: false })
      return { id, base, diff, paths: files.map(({ path }) => path) }
    } catch (error) {
      previews.delete(id)
      if (error.cmd) throw new Error('暂时无法读取 GitHub 仓库。')
      throw error
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }

  async function publish(id) {
    const draft = previews.get(id)
    if (!draft || draft.expiresAt < Date.now()) throw new Error('改动预览已过期，请重新预览。')
    if (draft.busy) throw new Error('改动正在提交，请稍后查看。')
    if (draft.result) return draft.result
    draft.busy = true
    try {
      const branch = 'codex/studio-' + id
      if (!draft.commit) {
        const head = await github('/git/ref/heads/main')
        if (head.object?.sha !== draft.base) throw new Error('main 已更新，请重新预览改动。')
        const parent = await github('/git/commits/' + draft.base)
        const tree = []
        for (const file of draft.files) {
          const blob = await github('/git/blobs', { method: 'POST', body: {
            encoding: 'base64', content: file.bytes.toString('base64'),
          } })
          tree.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha })
        }
        const created = await github('/git/trees', { method: 'POST', body: { base_tree: parent.tree.sha, tree } })
        const commit = await github('/git/commits', { method: 'POST', body: {
          message: 'Apply reviewed Nimbus Studio changes', tree: created.sha, parents: [draft.base],
        } })
        draft.commit = commit.sha
      }
      if (!draft.branchReady) {
        try {
          await github('/git/refs', { method: 'POST', body: { ref: 'refs/heads/' + branch, sha: draft.commit } })
        } catch (error) {
          const existing = await github('/git/ref/heads/' + branch).catch(() => null)
          if (existing?.object?.sha !== draft.commit) throw error
        }
        draft.branchReady = true
      }
      const query = new URLSearchParams({ state: 'open', head: 'cocoRaina:' + branch, base: 'main' })
      const [existing] = await github('/pulls?' + query)
      const pr = existing ?? await github('/pulls', { method: 'POST', body: {
        title: 'Nimbus Studio 工作台改动', head: branch, base: 'main', draft: true,
        body: '由 Nimbus Studio 用户审阅补丁后提交。',
      } })
      draft.result = { url: pr.html_url, branch }
      draft.files = []
      return draft.result
    } finally { draft.busy = false }
  }

  return { preview, publish }
}

module.exports = { createGitHubDrafts }
