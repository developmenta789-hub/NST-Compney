import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyCommand as c, parsePropose, redactSecrets, leaseActive, activeLeases, leaseFor, cleanHours, terminalMax, terminalOff } from '../src/terminalPolicy.js';

const color = (t) => c(t).color;

test('HARA: sirf padhne wale commands', () => {
  for (const t of ['ls', 'ls -la src', 'cat app/build.gradle', 'head -20 README.md', 'tail -n 50 log.txt', 'grep -rn "login" src', 'wc -l a.txt', 'pwd', 'git status', 'git diff', 'git log --oneline -5', 'java -version', 'gradle --version', 'echo hello']) {
    assert.equal(color(t), 'green', t);
  }
});

test('PEELA: project me badlav', () => {
  for (const t of ['gradle assembleDebug', 'gradle test', 'gradle assembleDebug --stacktrace --no-daemon', 'git add .', 'git commit -m "login screen"', 'git commit -am "fix"', 'mkdir -p src/ui', 'touch a.txt', 'cp a.txt b.txt', 'mv a.txt b.txt']) {
    assert.equal(color(t), 'yellow', t);
  }
  assert.equal(c('gradle assembleDebug').long, true);
  assert.equal(c('git add .').long, undefined);
});

test('LAAL: khatarnak ya anjaan', () => {
  for (const t of ['rm a.txt', 'rm -rf build', 'git push', 'git push origin main', 'git reset --hard', 'git clean -fd', 'git checkout .', 'pkg install git', 'npm install', 'pip install x', 'curl https://x.com', 'wget https://x.com', 'chmod 777 a.sh', 'python3 app.py', 'node a.js', 'gradle clean', 'gradle build', './gradlew assembleDebug', 'tail -f log.txt', 'git diff --output=x.txt', 'git commit --amend -m "x"', 'foo bar', 'mkdir']) {
    assert.equal(color(t), 'red', t);
  }
});

test('BLOCK: kabhi nahi', () => {
  for (const t of [
    '', '   ', 'x'.repeat(501),
    'env', 'printenv', 'su', 'sudo ls', 'sh -c ls', 'bash a.sh', 'eval ls', 'ssh host', 'termux-sms-list', 'termux-camera-photo a.jpg', 'termux-setup-storage',
    'cat .env', 'cat .env.local', 'cat ~/.ssh/id_rsa', 'cat .ssh/id_rsa', 'cat .git-credentials', 'ls .termux', 'cat key.json', 'cat serviceAccount.json', 'cat app.keystore', 'cat x.pem',
    'ls /', 'ls /sdcard', 'cat /etc/passwd', 'ls ~', 'ls ..', 'cat ../x', 'cat a/../../b', 'cd /',
    'ls; rm -rf x', 'ls && rm x', 'ls | wc', 'echo hi > a.txt', 'cat < a.txt', 'echo $HOME', 'echo `id`', 'ls $(pwd)', 'ls\nrm x',
    'gradle -I init.gradle assembleDebug', 'gradle --init-script x assembleDebug', 'gradle -Dfoo=bar assembleDebug', 'git -c core.sshCommand=x status', 'cat "unclosed'
  ]) {
    const r = c(t);
    assert.equal(r.color, 'block', JSON.stringify(t));
    assert.equal(r.ok, false);
    assert.ok(r.reason.length > 3);
  }
});

test('quote ke andar ka text path nahi maana jata, par shell chinh har jagah block', () => {
  assert.equal(color('git commit -m "feat: login screen"'), 'yellow');
  assert.equal(color('grep "a b" src/x.txt'), 'green');
  assert.equal(color('git commit -m "cost $5"'), 'block');
});

test('ok aur argv field', () => {
  assert.deepEqual(c('git commit -m "a b"').argv, ['git', 'commit', '-m', 'a b']);
  assert.equal(c('ls').ok, true);
  assert.equal(c('rm x').ok, true);
  assert.equal(c(undefined).color, 'block');
});

test('parsePropose: sahi aur galat', () => {
  assert.deepEqual(parsePropose(' grant_terminal build_deploy 12: gradle chahiye'), { ok: true, type: 'grant_terminal', reason: 'gradle chahiye', payload: { agentId: 'build_deploy', hours: 12 } });
  assert.equal(parsePropose(' grant_terminal build_deploy: x').payload.hours, 24);
  assert.equal(parsePropose(' grant_terminal build_deploy 48h: x').payload.hours, 48);
  assert.deepEqual(parsePropose(' revoke_terminal backend: kaam khatam').payload, { agentId: 'backend' });
  assert.equal(parsePropose(' disable_agent researcher: zarurat nahi').type, 'disable_agent');
  for (const bad of ['', ' grant_terminal x', ' grant_terminal x 99: w', ' grant_terminal x 0: w', ' create_agent x: w', ' delete_agent x: w', ' revoke_terminal x 5: w', ' grant_terminal ../x: w', 'grant_terminal x: w']) {
    assert.equal(parsePropose(bad).ok, false, bad);
  }
});

test('lease: active, expire, gine jate hain', () => {
  const now = 1000000;
  const a = { id: 'a', terminal: { until: now + 5 } };
  const b = { id: 'b', terminal: { until: now } };
  const d = { id: 'd', terminal: 'junk' };
  assert.equal(leaseActive(a, now), true);
  assert.equal(leaseActive(b, now), false);
  assert.equal(leaseActive(d, now), false);
  assert.equal(leaseActive({ id: 'x' }, now), false);
  assert.equal(leaseActive(a, undefined), false);
  assert.deepEqual(activeLeases([a, b, d, { id: 'x' }], now), ['a']);
  assert.deepEqual(leaseFor(24, now), { until: now + 86400000, grantedAt: now, hours: 24 });
  assert.deepEqual([cleanHours(undefined), cleanHours(5), cleanHours('72'), cleanHours(73), cleanHours(0), cleanHours(1.5), cleanHours('abc')], [24, 5, 72, null, null, null, null]);
  assert.deepEqual([terminalMax(null), terminalMax({ terminalMax: 1 }), terminalMax({ terminalMax: 9 }), terminalMax({ terminalMax: -3 }), terminalMax({ terminalMax: 'x' })], [2, 1, 2, 0, 2]);
  assert.deepEqual([terminalOff({ terminalOff: true }), terminalOff({ terminalOff: 'true' }), terminalOff(null)], [true, false, false]);
});

test('redactSecrets: key/token hat jate hain, normal text nahi', () => {
  const t = 'k=AIzaSyA1234567890123456789012345 t=ghp_abcdefghijklmnopqrstuvwxyz0123 p=github_pat_abcdefghijklmnopqrstuv_12345 Authorization: Bearer abcdefghijklmnopqrstuvwxyz {"private_key": "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----\n"} ok';
  const r = redactSecrets(t);
  for (const bad of ['AIzaSy', 'ghp_abc', 'github_pat_', 'abcdefghijklmnopqrstuvwxyz', 'BEGIN PRIVATE', 'ABC']) assert.ok(!r.includes(bad), bad);
  assert.ok(r.endsWith('ok'));
  assert.equal(redactSecrets('gradle assembleDebug chala, BUILD SUCCESSFUL'), 'gradle assembleDebug chala, BUILD SUCCESSFUL');
  assert.equal(redactSecrets(undefined), '');
});
