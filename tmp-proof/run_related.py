import json, re, subprocess, pathlib
W = pathlib.Path.cwd()
scripts = json.loads((W / 'package.json').read_text())['scripts']


def files_of(name, seen):
    if name in seen:
        return []
    seen.add(name)
    cmd = scripts.get(name, '')
    out = re.findall(r'scripts/[\w./-]+\.mjs', cmd)
    for sub in re.findall(r'npm run ([\w:.-]+)', cmd):
        out += files_of(sub, seen)
    return out


files = list(dict.fromkeys(files_of('validate:release', set())))
pick = [f for f in files if re.search(r'admin|money|ledger|invoice|pearl|help|cancel|owner|words|dead|button|phone|calm|year|tax|pdf|watch|missed|auth|login', f)]
bad = []
for f in pick:
    r = subprocess.run(['node', '--no-warnings', f], cwd=W, capture_output=True, text=True, timeout=500)
    if r.returncode:
        bad.append(f)
        print('FAIL', f, (r.stdout + r.stderr).strip()[-600:], flush=True)
print(len(pick), 'run,', len(bad), 'failed of', len(files), 'in release')
if not pick:
    raise SystemExit(2)
raise SystemExit(1 if bad else 0)
