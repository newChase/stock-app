// 本机发布资金流：拉取最新概念/行业资金流 → 提交推送 site/fundflow.json → 触发线上部署。
// GitHub Actions 运行环境无法访问东方财富 push2 接口（连接被重置），因此由本机定时任务执行。
// 用法: node scripts/publish-fundflow.mjs [--no-dispatch]
import path from 'node:path';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'newChase/stock-app';
const PROXY = 'http://127.0.0.1:7897';
const log = (...a) => console.log(new Date().toISOString(), ...a);

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: opts.inherit ? 'inherit' : 'pipe', ...opts });
}
function proxyUp() {
  return new Promise(resolve => {
    const s = net.connect({ host: '127.0.0.1', port: 7897 });
    const done = ok => { s.destroy(); resolve(ok); };
    s.setTimeout(800, () => done(false));
    s.on('connect', () => done(true));
    s.on('error', () => done(false));
  });
}
const bjDate = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

try {
  log('拉取资金流…');
  run(process.execPath, [path.join(ROOT, 'scripts', 'fundflow.mjs')], { inherit: true });
} catch (e) {
  log('fundflow.mjs 失败，保留旧数据：', e.message);
  process.exit(1);
}

const changed = run('git', ['status', '--porcelain', '--', 'site/fundflow.json']).trim();
if (!changed) { log('site/fundflow.json 无变化，跳过提交与部署'); process.exit(0); }

const useProxy = await proxyUp();
log(useProxy ? '检测到本机代理 7897' : '未检测到代理，直连 GitHub');
const env = { ...process.env };
if (useProxy) { env.HTTPS_PROXY = PROXY; env.HTTP_PROXY = PROXY; env.https_proxy = PROXY; env.http_proxy = PROXY; }

run('git', ['add', 'site/fundflow.json'], { env });
run('git', ['commit', '-m', `资金流数据更新 ${bjDate()}`], { env, inherit: true });

let pushed = false;
for (let attempt = 1; attempt <= 3 && !pushed; attempt++) {
  const useProxyNow = useProxy && attempt < 3;   // 第 3 次失败后直连再试一次
  const e = { ...process.env };
  if (useProxyNow) { e.HTTPS_PROXY = PROXY; e.HTTP_PROXY = PROXY; e.https_proxy = PROXY; e.http_proxy = PROXY; }
  try {
    run('git', ['-c', 'http.version=HTTP/1.1', 'pull', '--rebase', 'origin', 'main'], { env: e });
    run('git', ['-c', 'http.version=HTTP/1.1', 'push', 'origin', 'main'], { env: e, inherit: true });
    pushed = true;
  } catch (err) {
    log(`第 ${attempt} 次同步/推送失败：`, String(err.message || err).split('\n')[0]);
    try { run('git', ['rebase', '--abort'], { env: e }); } catch { /* 没有进行中的 rebase */ }
    await new Promise(r => setTimeout(r, 3000 * attempt));
  }
}
if (!pushed) { log('推送失败（fundflow.json 已在本地更新，局域网访问已可用）'); process.exit(1); }

if (process.argv.includes('--no-dispatch')) { log('已跳过触发部署'); process.exit(0); }
try {
  const cred = run('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n' });
  const token = cred.split('\n').find(l => l.startsWith('password=')).slice(9);
  const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/deploy.yml/dispatches`, {
    method: 'POST',
    headers: { 'User-Agent': 'stock-app-publish', 'Accept': 'application/vnd.github+json', 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: 'main' }),
  });
  log('触发部署:', res.status, res.status === 204 ? '已排队' : (await res.text()).slice(0, 200));
  if (res.status !== 204) process.exit(1);
} catch (e) {
  log('触发部署失败（稍后定时任务或手动触发会带上最新数据）：', e.message);
  process.exit(1);
}
