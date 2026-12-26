"""Read-only Nimbus inventory for Linux. No service changes, network fetches or report files."""
import os
import re
import subprocess
from collections import Counter
from pathlib import Path

ROOTS = tuple(map(Path, ('/home/Nimbus-Chat', '/home/ubuntu/nimbus-api',
                         '/opt/nimbus-codex', '/var/lib/nimbus-codex')))
LABELS = ('仓库', 'API', 'Studio', 'Studio数据')
ENV = dict(os.environ, LC_ALL='C', GIT_OPTIONAL_LOCKS='0', GIT_PAGER='cat',
           SYSTEMD_PAGER='cat', GIT_NO_LAZY_FETCH='1')
UNKNOWN = '未核实'


def run(*args):
    try:
        p = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, env=ENV, timeout=6)
        if not p.returncode:
            return p.stdout.decode(errors='replace').strip()
    except (OSError, subprocess.TimeoutExpired):
        pass
    return None


def read(path):
    try:
        with path.open('rb') as f:
            return f.read(262144).decode(errors='replace')
    except OSError:
        return ''


def refs(text):
    return [label for path, label in zip(ROOTS, LABELS)
            if re.search(re.escape(str(path)) + r'(?=/|[\s"\x27;:]|$)', text)]


def size(path):
    result = run('du', '-shx', '--', str(path))
    return result.split()[0] if result else UNKNOWN


def git_summary(root):
    if not (root / '.git').exists():
        return '未发现 .git'

    def git(*args):
        return run('git', '--no-pager', '-c', 'safe.directory=' + str(root),
                   '-c', 'core.fsmonitor=false', '-C', str(root), *args)

    head = git('rev-parse', '--short=12', 'HEAD')
    if not head:
        return 'Git ' + UNKNOWN
    branch = git('branch', '--show-current')
    diff = git('rev-list', '--left-right', '--count', 'HEAD...origin/main')
    counts = '/'.join(diff.split()) if diff else UNKNOWN
    state = git('status', '--porcelain=v1', '-z', '--untracked-files=normal')
    summary = '工作区' + UNKNOWN
    if state is not None:
        rows = [r for r in state.split('\0') if r]
        extra = [r[3:] for r in rows if r.startswith('?? ')]
        known = {'changelog.md', 'fishing.py', 'vps/package-lock.json', 'wechat-prompt.md'}
        names = ', '.join(sorted(known.intersection(extra)))
        summary = ('有已跟踪改动' if len(rows) > len(extra) else '无已跟踪改动')
        summary += f'，未跟踪项 {len(extra)}' + (f'（含 {names}）' if names else '')
    return f'{"main" if branch == "main" else "非main或分离"} {head}，领先/落后 {counts}，{summary}'


def local_sources():
    repo, api = ROOTS[:2]
    if not api.is_dir():
        return
    counts = Counter()
    for folder, dirs, files in os.walk(api):
        dirs[:] = [d for d in dirs if d not in ('.git', 'node_modules', 'dist', 'background-chat')]
        for name in files:
            src = Path(folder) / name
            if src.suffix not in ('.js', '.mjs', '.cjs', '.ts', '.py', '.sh') or src.is_symlink():
                continue
            other = repo / 'vps' / src.relative_to(api)
            try:
                if not other.is_file():
                    counts['无同路径文件'] += 1
                elif other.is_symlink() or max(src.stat().st_size, other.stat().st_size) > 2097152:
                    counts[UNKNOWN] += 1
                else:
                    key = '相同' if src.read_bytes() == other.read_bytes() else '不同'
                    counts[key] += 1
            except OSError:
                counts[UNKNOWN] += 1
    print('API 与仓库 vps 目录脚本对比：', dict(counts) or UNKNOWN)


def processes():
    found = Counter()
    for proc in Path('/proc').glob('[0-9]*'):
        try:
            cwd = os.readlink(proc / 'cwd')
        except OSError:
            continue
        kind = read(proc / 'comm').strip()
        if not kind.startswith(('node', 'PM2', 'python', 'nginx', 'bun', 'deno', 'nimbus')):
            continue
        # PM2 sets the script path in the child environment. Never emit raw fields.
        info = {}
        for pair in read(proc / 'environ').split('\0'):
            k, _, v = pair.partition('=')
            if k in ('pm_exec_path', 'pm_id', 'name'):
                info[k] = v
        script = info.get('pm_exec_path', '')
        pm = 'pm_id' in info
        name = 'nimbus-api' if pm and info.get('name') == 'nimbus-api' else ''
        paths = refs(script) or refs(cwd)
        if not paths and not name:
            continue
        if not pm and not re.fullmatch(r'node(js)?|python[0-9.]*|nginx|bun|deno', kind):
            continue
        entry = next((str(root / suffix) for root in ROOTS
                      for suffix in ('index.js', 'vps/index.js') if script == str(root / suffix)), '')
        found[('PM2 ' + name if pm else kind, entry or ','.join(paths) or UNKNOWN)] += 1
    return '，'.join(f'{k.strip()} ×{n} → {p}' for (k, p), n in found.most_common(8)) or '未发现匹配进程'


def config_summary(directory, pattern='*'):
    hits = Counter()
    ports = set()
    for path in Path(directory).glob(pattern):
        if not path.is_file():
            continue
        body = '\n'.join(line.split('#')[0] for line in read(path).splitlines())
        hits.update(refs(body))
        if 'nimbus' in (path.name + body).lower():
            hits['Nimbus相关'] += 1
            ports.update(re.findall(r'proxy_pass\s+https?://(?:127\.0\.0\.1|localhost):(\d{1,5})', body))
    result = '，'.join(f'{key} {n}' for key, n in hits.items()) or '未发现或不可读'
    return result + ('，本机代理端口 ' + ','.join(sorted(ports)[:8]) if ports else '')


def docker_summary():
    # Query only an already running local daemon, never a remote Docker context.
    if run('systemctl', 'is-active', 'docker.service') != 'active':
        return UNKNOWN
    data = run('docker', '--host', 'unix:///var/run/docker.sock', 'ps', '-a',
               '--format', '{{.State}} {{.Names}} {{.Mounts}}')
    if data is None:
        return UNKNOWN
    rows = data.splitlines()
    matches = [line for line in rows if 'nimbus' in line.lower() or refs(line)]
    return f'容器 {len(rows)}，名称或挂载匹配 {len(matches)}，其中运行中 {sum(x.startswith("running ") for x in matches)}'


def main():
    print('Nimbus 只读盘点｜Git 差异相对本机缓存的 origin/main')
    if os.geteuid() != 0:
        print('当前账号可能看不到其他用户的进程及配置')
    print('进程线索：', processes())
    print('Docker：', docker_summary())
    for unit in ('nimbus-studio-maintenance.service', 'nimbus-studio-source.timer'):
        status = run('systemctl', 'show', unit, '-p', 'LoadState', '-p', 'ActiveState', '--value')
        print(unit, '/'.join(status.split()) if status else UNKNOWN)
    for directory, pattern in [('/etc/systemd/system', '*'), ('/etc', 'crontab'),
                               ('/etc/cron.d', '*'), ('/var/spool/cron/crontabs', '*'),
                               ('/etc/nginx/sites-enabled', '*'), ('/etc/nginx/conf.d', '*.conf'),
                               ('/etc/nginx/snippets', '*nimbus*')]:
        print(directory + '/' + pattern, config_summary(directory, pattern))
    for root, label in zip(ROOTS, LABELS):
        if not root.is_dir():
            print(label, root, '未发现或不可读')
            continue
        print(label, root, size(root), git_summary(root))
    local_sources()
    studio = ROOTS[2]
    if studio.is_dir():
        for label, pattern in [('部署临时目录', r'.*-(stage|smoke|test)-[\w-]+'),
                               ('发布和回滚', r'(.*-)?(release|rollback)-[\w-]+'),
                               ('压缩包', r'.*\.zip')]:
            items = [p for p in studio.glob('*') if re.fullmatch(pattern, p.name)]
            if items:
                total = run('du', '-schx', '--', *map(str, items))
                print('待确认', label, len(items), total.splitlines()[-1].split()[0] if total else UNKNOWN)
    for p in [studio / 'node_modules', Path('/root/vps-junk-20261212'),
              ROOTS[0] / 'vps/background-chat', ROOTS[0] / 'dist',
              *[Path(home) / '.pm2/logs' / ('nimbus-api-' + kind + '.log')
                for home in ('/root', '/home/ubuntu') for kind in ('out', 'error')]]:
        if p.exists():
            print(p, size(p))
    print('配置引用不等于实际使用。未匹配项、未跟踪文件和回滚副本均不能据此直接删除。')


if __name__ == '__main__':
    main()
