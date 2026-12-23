#!/usr/bin/env node
// Pins that the request-form 4-device matrix (.github/workflows/request-form-e2e.yml) cannot go
// blind to the bot commits that edit request.html every day, nor skip itself on an error, nor lose
// a form path or a device profile.
//
// Proves itself on fixtures first (pre-fix shape fails, fixed shape passes) and exits
// NAMED STOP [SELF_TEST_BLIND] if the check itself is broken.
// usage: node scripts/validators/validate_form_matrix_ci.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REQUIRED_PATHS = [
  { glob: 'functions/**', diff: 'functions/' },
  { glob: 'request.html', diff: 'request.html' },
  { glob: 'migrations/**', diff: 'migrations/' },
  { glob: 'data/offers/**', diff: 'data/offers/' },
  { glob: 'data/rentals/**', diff: 'data/rentals/' },
  { glob: 'wrangler.toml', diff: 'wrangler.toml' },
  { glob: 'scripts/assemble_pages_output.js', diff: 'scripts/assemble_pages_output.js' },
  { glob: 'scripts/validators/validate_request_form_e2e.mjs', diff: 'scripts/validators/validate_request_form_e2e.mjs' },
  { glob: 'package-lock.json', diff: 'package-lock.json' },
  { glob: '.github/workflows/request-form-e2e.yml', diff: '.github/workflows/request-form-e2e.yml' },
];

const EXPECTED_DEVICE_IDS = ['iphone-safari', 'android-chrome', 'desktop-chrome', 'desktop-firefox'];

function stripYamlComments(text) {
  return text
    .split('\n')
    .map((line) => {
      let inSingle = false;
      let inDouble = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === "'" && !inDouble) inSingle = !inSingle;
        else if (ch === '"' && !inSingle && line[i - 1] !== '\\') inDouble = !inDouble;
        else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join('\n');
}

function unquote(s) {
  const t = String(s || '').trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function extractIndentedBlock(text, headerRe) {
  const lines = text.split('\n');
  const startIdx = lines.findIndex((l) => headerRe.test(l));
  if (startIdx < 0) return null;
  const baseIndent = lines[startIdx].match(/^(\s*)/)[1].length;
  const out = [lines[startIdx]];
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '') {
      out.push(line);
      continue;
    }
    const indent = line.match(/^(\s*)/)[1].length;
    if (indent <= baseIndent) break;
    out.push(line);
  }
  return out.join('\n');
}

function parseYamlList(block, keyName) {
  if (!block) return [];
  const keyBlock = extractIndentedBlock(block, new RegExp(`^\\s*${keyName}:\\s*(.*)$`));
  if (!keyBlock) return [];
  const lines = keyBlock.split('\n');
  const firstVal = lines[0].replace(new RegExp(`^\\s*${keyName}:\\s*`), '').trim();
  const rest = lines.slice(1).join('\n').trim();
  const combined = [firstVal, rest].filter(Boolean).join('\n').trim();
  // Flow style: ["A", "B"]
  const flow = combined.match(/^\[([\s\S]*)\]$/);
  if (flow) {
    return flow[1]
      .split(',')
      .map((item) => unquote(item))
      .filter(Boolean);
  }
  // Block style: - "A"
  return lines
    .slice(1)
    .map((l) => l.match(/^\s*-\s+(.+)$/))
    .filter(Boolean)
    .map((m) => unquote(m[1]));
}

export function findCommittingWorkflows(workflowFiles) {
  const out = [];
  for (const wf of workflowFiles) {
    if (path.basename(wf.path) === 'request-form-e2e.yml') continue;
    const clean = stripYamlComments(wf.text);
    const hasContentsWrite = /(?:^|\n)\s*contents:\s*write\b/.test(clean) || /(?:^|\n)\s*permissions:\s*write-all\b/.test(clean);
    if (!hasContentsWrite) continue;
    const hasGitPush = /(?:^|\n)\s*(?:run:\s*|[-&|;({!]\s*|\b(?:then|do|if|else|until|while)\s+)?[^\n#]*\bgit\s+push\b/.test(clean);
    const hasReusableWorkflow = /(?:^|\n)\s*uses:\s*[^\s]+\/\.github\/workflows\/[^\s]+/.test(clean);
    if (!hasGitPush && !hasReusableWorkflow) continue;
    const nameMatch = clean.match(/(?:^|\n)name:\s*(.+)/);
    const name = nameMatch ? unquote(nameMatch[1]) : path.basename(wf.path);
    out.push({ path: wf.path, name });
  }
  return out;
}

function extractRunBlock(jobBlock, stepId) {
  if (!jobBlock) return null;
  const lines = jobBlock.split('\n');
  let stepStart = -1;
  if (stepId) {
    const idIdx = lines.findIndex((l) => new RegExp(`^\\s*(?:-\\s+)?id:\\s*${stepId}\\b`).test(l));
    if (idIdx >= 0) {
      for (let i = idIdx; i >= 0; i -= 1) {
        if (/^\s*-\s+/.test(lines[i])) {
          stepStart = i;
          break;
        }
      }
    }
  }
  if (stepStart < 0) return null;
  const stepIndent = lines[stepStart].match(/^(\s*)/)[1].length;
  const stepLines = [lines[stepStart]];
  for (let i = stepStart + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() !== '' && line.match(/^(\s*)/)[1].length <= stepIndent && /^\s*-/.test(line)) break;
    stepLines.push(line);
  }
  const runIdx = stepLines.findIndex((l) => /^\s*run:\s*\|/.test(l));
  if (runIdx < 0) return null;
  const runIndent = stepLines[runIdx].match(/^(\s*)/)[1].length;
  const body = [];
  let contentIndent = null;
  for (let i = runIdx + 1; i < stepLines.length; i += 1) {
    const line = stepLines[i];
    if (line.trim() === '') {
      body.push('');
      continue;
    }
    const ind = line.match(/^(\s*)/)[1].length;
    if (ind <= runIndent) break;
    if (contentIndent === null) contentIndent = ind;
    body.push(line.slice(Math.min(contentIndent, ind)));
  }
  return body.join('\n').trim();
}

export function parseRequestFormWorkflow(text) {
  const clean = stripYamlComments(text);
  const onBlock = extractIndentedBlock(clean, /^on:\s*$/);
  const prBlock = onBlock ? extractIndentedBlock(onBlock, /^\s*pull_request:\s*/) : null;
  const pushBlock = onBlock ? extractIndentedBlock(onBlock, /^\s*push:\s*/) : null;
  const workflowRunBlock = onBlock ? extractIndentedBlock(onBlock, /^\s*workflow_run:\s*/) : null;
  const hasWorkflowDispatch = Boolean(onBlock && /^\s*workflow_dispatch:\s*$/m.test(onBlock));

  const permsBlock = extractIndentedBlock(clean, /^permissions:\s*/);
  const hasActionsRead = Boolean(permsBlock && /^\s*actions:\s*(read|write)\b/m.test(permsBlock));

  const jobsBlock = extractIndentedBlock(clean, /^jobs:\s*$/);
  const changedBlock = jobsBlock ? extractIndentedBlock(jobsBlock, /^  changed:\s*$/) : null;
  const e2eBlock = jobsBlock ? extractIndentedBlock(jobsBlock, /^  e2e:\s*$/) : null;

  const changedOutputsBlock = changedBlock ? extractIndentedBlock(changedBlock, /^\s*outputs:\s*$/) : null;
  const hasRunOutput = Boolean(changedOutputsBlock && /^\s*run:\s*\$\{\{/.test(changedOutputsBlock.split('\n').slice(1).join('\n')));
  const decideScript = extractRunBlock(changedBlock, 'decide');

  const e2eNeedsLine = e2eBlock ? (e2eBlock.match(/^\s*needs:\s*(.+)$/m) || [])[1] || '' : '';
  const e2eNeedsList = e2eBlock ? parseYamlList(e2eBlock, 'needs') : [];
  const e2eNeedsChanged = unquote(e2eNeedsLine) === 'changed' || e2eNeedsList.includes('changed');
  const e2eIfLine = e2eBlock ? (e2eBlock.match(/^\s*if:\s*(.+)$/m) || [])[1] || '' : '';

  const usesXvfbHeaded = Boolean(
    e2eBlock &&
      /xvfb-run\b[^\n]*validate_request_form_e2e\.mjs[^\n]*--headed/.test(e2eBlock)
  );

  // The e2e job runs one leg per device: which devices have a leg, and does the run use it.
  const matrixDevices = e2eBlock
    ? [...e2eBlock.matchAll(/^\s*-\s*\{?\s*device:\s*([\w-]+)/gm)].map((m) => m[1])
    : [];
  const passesMatrixDevice = Boolean(
    e2eBlock && /validate_request_form_e2e\.mjs[^\n]*--device\s+\$\{\{\s*matrix\.device\s*\}\}/.test(e2eBlock)
  );

  return {
    matrixDevices,
    passesMatrixDevice,
    hasPullRequest: Boolean(prBlock),
    prPaths: parseYamlList(prBlock, 'paths'),
    hasPush: Boolean(pushBlock),
    pushBranches: parseYamlList(pushBlock, 'branches'),
    pushPaths: parseYamlList(pushBlock, 'paths'),
    hasWorkflowDispatch,
    hasWorkflowRun: Boolean(workflowRunBlock),
    workflowRunWorkflows: parseYamlList(workflowRunBlock, 'workflows'),
    workflowRunBranches: parseYamlList(workflowRunBlock, 'branches'),
    workflowRunTypes: parseYamlList(workflowRunBlock, 'types'),
    hasActionsRead,
    hasChangedJob: Boolean(changedBlock),
    hasRunOutput,
    decideScript,
    hasE2eJob: Boolean(e2eBlock),
    e2eNeedsChanged,
    e2eIfLine: e2eIfLine.trim(),
    usesXvfbHeaded,
  };
}

export function testChangedScriptBehavior(scriptBody) {
  const errors = [];
  if (!scriptBody) return ['changed job has no decide step run script'];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pnp-form-matrix-ci-'));
  try {
    const repoDir = path.join(tmp, 'repo');
    const binDir = path.join(tmp, 'bin');
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(binDir, { recursive: true });

    const git = (...args) =>
      execFileSync('git', args, {
        cwd: repoDir,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Test',
          GIT_AUTHOR_EMAIL: 'test@example.com',
          GIT_COMMITTER_NAME: 'Test',
          GIT_COMMITTER_EMAIL: 'test@example.com',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();

    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'v1\n');
    fs.writeFileSync(path.join(repoDir, 'request.html'), '<form action="/request"></form>\n');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    const shaBase = git('rev-parse', 'HEAD');

    fs.writeFileSync(path.join(repoDir, 'request.html'), '<form action="/request"><!-- changed --></form>\n');
    git('add', 'request.html');
    git('commit', '-q', '-m', 'touch form');
    const shaForm = git('rev-parse', 'HEAD');

    fs.writeFileSync(path.join(repoDir, 'README.md'), 'v2\n');
    git('add', 'README.md');
    git('commit', '-q', '-m', 'touch readme only');

    // Fake `gh` controlled by FAKE_GH_MODE env var.
    const ghStub = path.join(binDir, 'gh');
    fs.writeFileSync(
      ghStub,
      `#!/usr/bin/env bash
case "\${FAKE_GH_MODE:-}" in
  error) exit 1 ;;
  empty) printf '' ;;
  sha) printf '%s\\n' "\${FAKE_GH_SHA:-}" ;;
  *) exit 1 ;;
esac
`,
      { mode: 0o755 }
    );

    const runCase = (label, envExtra) => {
      const outFile = path.join(tmp, `out-${label}.txt`);
      fs.writeFileSync(outFile, '');
      try {
        execFileSync('bash', ['-e', '-c', scriptBody], {
          cwd: repoDir,
          encoding: 'utf8',
          env: {
            ...process.env,
            PATH: `${binDir}:${process.env.PATH || ''}`,
            GITHUB_OUTPUT: outFile,
            REPO: 'seq23/p-n-p',
            GH_TOKEN: 'test-token',
            ...envExtra,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (e) {
        return { exitError: String(e.message || e), out: fs.readFileSync(outFile, 'utf8') };
      }
      const out = fs.readFileSync(outFile, 'utf8');
      const m = out.match(/^run=(.+)$/m);
      return { exitError: null, runVal: m ? m[1].trim() : null, out };
    };

    const cases = [
      {
        label: 'pr',
        env: { EVENT_NAME: 'pull_request', FAKE_GH_MODE: 'error' },
        expect: 'true',
        msg: 'changed job must output run=true on pull_request',
      },
      {
        label: 'api-error',
        env: { EVENT_NAME: 'workflow_run', FAKE_GH_MODE: 'error' },
        expect: 'true',
        msg: 'changed job is not fail-open when gh api fails (must run matrix)',
      },
      {
        label: 'no-prior-success',
        env: { EVENT_NAME: 'workflow_run', FAKE_GH_MODE: 'empty' },
        expect: 'true',
        msg: 'changed job is not fail-open when no prior green run exists (must run matrix)',
      },
      {
        label: 'unknown-sha',
        env: { EVENT_NAME: 'workflow_run', FAKE_GH_MODE: 'sha', FAKE_GH_SHA: '0000000000000000000000000000000000000000' },
        expect: 'true',
        msg: 'changed job is not fail-open when prior green commit is missing in clone (must run matrix)',
      },
      {
        label: 'form-changed',
        env: { EVENT_NAME: 'workflow_run', FAKE_GH_MODE: 'sha', FAKE_GH_SHA: shaBase },
        expect: 'true',
        msg: 'changed job did not output run=true when request.html changed since last green run',
      },
      {
        label: 'non-form-only',
        env: { EVENT_NAME: 'workflow_run', FAKE_GH_MODE: 'sha', FAKE_GH_SHA: shaForm },
        expect: 'false',
        msg: 'changed job did not output run=false when only README.md changed since last green run',
      },
    ];

    for (const c of cases) {
      const res = runCase(c.label, c.env);
      if (res.exitError) {
        errors.push(`${c.msg} (script exited non-zero: ${res.exitError.slice(0, 160)})`);
      } else if (res.runVal !== c.expect) {
        errors.push(`${c.msg} (got run=${JSON.stringify(res.runVal)}, expected ${JSON.stringify(c.expect)})`);
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return errors;
}

export function parseDeviceIds(e2eScriptText) {
  const allMatch = e2eScriptText.match(/const\s+ALL_DEVICE_IDS\s*=\s*\[([^\]]*)\]/);
  const allDeviceIds = allMatch
    ? [...allMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1])
    : [];
  const devicesBlock = e2eScriptText.match(/const\s+DEVICES\s*=\s*\[([\s\S]*?)\]\.filter/);
  const declaredDevices = devicesBlock
    ? [...devicesBlock[1].matchAll(/id:\s*['"]([^'"]+)['"]/g)].map((m) => m[1])
    : [];
  return { allDeviceIds, declaredDevices };
}

export function checkAll({ workflowFiles, e2eWorkflowText, e2eScriptText, scheduleText }) {
  const errors = [];
  const wf = parseRequestFormWorkflow(e2eWorkflowText);

  if (!wf.hasPullRequest) errors.push('request-form-e2e.yml is missing pull_request trigger');
  if (!wf.hasPush || !wf.pushBranches.includes('main')) {
    errors.push('request-form-e2e.yml is missing push trigger on branches: [main]');
  }
  if (!wf.hasWorkflowDispatch) errors.push('request-form-e2e.yml is missing workflow_dispatch trigger');
  if (!wf.hasWorkflowRun || !wf.workflowRunWorkflows.length) {
    errors.push('the device matrix does not run on the bot commits that change the form page (missing workflow_run trigger)');
  } else {
    if (!wf.workflowRunBranches.includes('main')) {
      errors.push('request-form-e2e.yml workflow_run trigger must target branches: [main]');
    }
    if (!wf.workflowRunTypes.includes('completed')) {
      errors.push('request-form-e2e.yml workflow_run trigger must include types: [completed]');
    }
  }
  if (!wf.hasActionsRead) {
    errors.push('request-form-e2e.yml needs permissions: actions: read to query the last green run');
  }

  const committingWorkflows = findCommittingWorkflows(workflowFiles);
  if (!committingWorkflows.length) {
    errors.push('derived zero committing workflows from .github/workflows/ (check parser)');
  }
  for (const cw of committingWorkflows) {
    if (!wf.workflowRunWorkflows.includes(cw.name)) {
      errors.push(`committing workflow "${cw.name}" (${cw.path}) is missing from request-form-e2e.yml workflow_run.workflows`);
    }
  }

  for (const req of REQUIRED_PATHS) {
    if (!wf.prPaths.includes(req.glob)) {
      errors.push(`pull_request.paths in request-form-e2e.yml is missing "${req.glob}"`);
    }
    if (!wf.pushPaths.includes(req.glob)) {
      errors.push(`push.paths in request-form-e2e.yml is missing "${req.glob}"`);
    }
    if (!wf.decideScript || !new RegExp(`(^|[\\s'"\\\\])${req.diff.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([\\s'"\\\\]|$)`).test(wf.decideScript)) {
      errors.push(`changed job git diff in request-form-e2e.yml is missing "${req.diff}"`);
    }
  }

  if (!wf.hasChangedJob || !wf.hasRunOutput) {
    errors.push('request-form-e2e.yml is missing the changed gate job with outputs.run');
  }
  if (!wf.hasE2eJob || !wf.e2eNeedsChanged) {
    errors.push('e2e job in request-form-e2e.yml must declare needs: changed');
  }
  if (!/needs\.changed\.outputs\.run\s*!=\s*['"]false['"]/.test(wf.e2eIfLine)) {
    errors.push(`e2e job if condition must be fail-open (needs.changed.outputs.run != 'false'); got "${wf.e2eIfLine}"`);
  }
  if (!wf.usesXvfbHeaded) {
    errors.push('request-form-e2e.yml must run scripts/validators/validate_request_form_e2e.mjs headed under xvfb-run');
  }

  if (wf.decideScript) {
    errors.push(...testChangedScriptBehavior(wf.decideScript));
  } else {
    errors.push('changed job in request-form-e2e.yml has no decide step run script');
  }

  if (!wf.passesMatrixDevice) {
    errors.push('e2e job in request-form-e2e.yml must pass --device ${{ matrix.device }} to the form script');
  }
  const { allDeviceIds, declaredDevices } = parseDeviceIds(e2eScriptText);
  for (const id of EXPECTED_DEVICE_IDS) {
    if (!wf.matrixDevices.includes(id)) {
      errors.push(`the e2e job matrix in request-form-e2e.yml has no leg for device "${id}"`);
    }
    if (!allDeviceIds.includes(id)) {
      errors.push(`validate_request_form_e2e.mjs ALL_DEVICE_IDS is missing device "${id}"`);
    }
    if (!declaredDevices.includes(id)) {
      errors.push(`validate_request_form_e2e.mjs DEVICES is missing device "${id}"`);
    }
  }

  if (!/request-form-e2e\.yml/.test(scheduleText) || !/(workflow_run|bot[- ]commit|committing workflow)/i.test(scheduleText)) {
    errors.push('docs/SCHEDULE.md must document request-form-e2e.yml and its bot-commit workflow_run trigger');
  }

  return { errors, committingWorkflows, deviceIds: allDeviceIds };
}

export function selfTest() {
  const goodWorkflow = `name: request-form-e2e
on:
  pull_request:
    paths:
      - "functions/**"
      - "request.html"
      - "migrations/**"
      - "data/offers/**"
      - "data/rentals/**"
      - "wrangler.toml"
      - "scripts/assemble_pages_output.js"
      - "scripts/validators/validate_request_form_e2e.mjs"
      - "package-lock.json"
      - ".github/workflows/request-form-e2e.yml"
  push:
    branches: [main]
    paths:
      - "functions/**"
      - "request.html"
      - "migrations/**"
      - "data/offers/**"
      - "data/rentals/**"
      - "wrangler.toml"
      - "scripts/assemble_pages_output.js"
      - "scripts/validators/validate_request_form_e2e.mjs"
      - "package-lock.json"
      - ".github/workflows/request-form-e2e.yml"
  workflow_dispatch:
  workflow_run:
    workflows: ["Daily Authority Cycle", "Search Loop"]
    branches: [main]
    types: [completed]
permissions:
  contents: read
  actions: read
jobs:
  changed:
    runs-on: ubuntu-latest
    outputs:
      run: \${{ steps.decide.outputs.run }}
    steps:
      - id: decide
        run: |
          if [ "$EVENT_NAME" != "workflow_run" ]; then
            echo "run=true" >> "$GITHUB_OUTPUT"
            exit 0
          fi
          set +e
          LAST_OK=$(gh api "repos/\${REPO}/actions/workflows/request-form-e2e.yml/runs?branch=main&status=success&per_page=1" --jq '.workflow_runs[0].head_sha // ""' 2>/dev/null)
          API_RC=$?
          if [ "$API_RC" -ne 0 ] || [ -z "$LAST_OK" ] || ! git cat-file -e "\${LAST_OK}^{commit}" 2>/dev/null; then
            echo "run=true" >> "$GITHUB_OUTPUT"
            exit 0
          fi
          CHANGED=$(git diff --name-only "$LAST_OK" HEAD -- functions/ request.html migrations/ data/offers/ data/rentals/ wrangler.toml scripts/assemble_pages_output.js scripts/validators/validate_request_form_e2e.mjs package-lock.json .github/workflows/request-form-e2e.yml 2>/dev/null)
          DIFF_RC=$?
          if [ "$DIFF_RC" -ne 0 ] || [ -n "$CHANGED" ]; then
            echo "run=true" >> "$GITHUB_OUTPUT"
          else
            echo "run=false" >> "$GITHUB_OUTPUT"
          fi
  e2e:
    needs: changed
    if: needs.changed.outputs.run != 'false'
    runs-on: ubuntu-26.04
    strategy:
      matrix:
        include:
          - { device: iphone-safari, engine: webkit }
          - { device: android-chrome, engine: chromium }
          - { device: desktop-chrome, engine: chromium }
          - { device: desktop-firefox, engine: firefox }
    steps:
      - run: xvfb-run -a node scripts/validators/validate_request_form_e2e.mjs --headed --device \${{ matrix.device }} --db "$DB"
`;

  const fixtureWorkflows = [
    { path: '.github/workflows/authority-daily.yml', text: 'name: Daily Authority Cycle\npermissions:\n  contents: write\njobs:\n  run:\n    steps:\n      - run: git push origin main\n' },
    { path: '.github/workflows/search-loop.yml', text: 'name: Search Loop\npermissions:\n  contents: write\njobs:\n  loop:\n    uses: seq23/search-loop/.github/workflows/search-loop.yml@v1.22.0\n' },
    // Comment mentioning contents: write must NOT be treated as a committing workflow.
    { path: '.github/workflows/deploy-distribution.yml', text: 'name: Deploy Distribution\n# authority-daily has contents: write\npermissions:\n  contents: read\njobs:\n  d:\n    steps:\n      - run: echo ok\n' },
  ];

  const goodE2eScript = `
const DEVICES = [
  { id: 'iphone-safari' },
  { id: 'android-chrome' },
  { id: 'desktop-chrome' },
  { id: 'desktop-firefox' },
].filter(Boolean);
const ALL_DEVICE_IDS = ['iphone-safari', 'android-chrome', 'desktop-chrome', 'desktop-firefox'];
`;
  const goodSchedule = '| Request form device matrix | `request-form-e2e.yml` | `workflow_run` on committing workflows |';

  const base = {
    workflowFiles: fixtureWorkflows,
    e2eWorkflowText: goodWorkflow,
    e2eScriptText: goodE2eScript,
    scheduleText: goodSchedule,
  };

  // 1. Good fixture passes.
  if (checkAll(base).errors.length !== 0) return false;
  // 2. Pre-fix (no workflow_run) fails with the exact explanation.
  const noWfRun = checkAll({
    ...base,
    e2eWorkflowText: goodWorkflow.replace(/  workflow_run:[\s\S]*?types: \[completed\]\n/, ''),
  });
  if (!noWfRun.errors.some((e) => /the device matrix does not run on the bot commits that change the form page/.test(e))) return false;
  // 3. Dropping Search Loop from workflow_run list fails.
  const noSearchLoop = checkAll({
    ...base,
    e2eWorkflowText: goodWorkflow.replace(', "Search Loop"', ''),
  });
  if (!noSearchLoop.errors.some((e) => /Search Loop/.test(e))) return false;
  // 4. Dropping request.html from a path list fails.
  const noReqHtml = checkAll({
    ...base,
    e2eWorkflowText: goodWorkflow.replace('      - "request.html"\n', ''),
  });
  if (!noReqHtml.errors.some((e) => /request\.html/.test(e))) return false;
  // 5. Making changed job fail-closed (skip when it cannot read prior green run) fails.
  const failClosed = checkAll({
    ...base,
    e2eWorkflowText: goodWorkflow.replace(
      'if [ "$API_RC" -ne 0 ] || [ -z "$LAST_OK" ] || ! git cat-file -e "${LAST_OK}^{commit}" 2>/dev/null; then\n            echo "run=true"',
      'if [ "$API_RC" -ne 0 ] || [ -z "$LAST_OK" ] || ! git cat-file -e "${LAST_OK}^{commit}" 2>/dev/null; then\n            echo "run=false"'
    ),
  });
  if (!failClosed.errors.some((e) => /fail-open/.test(e))) return false;
  // 6. Dropping a device id fails.
  const noFirefox = checkAll({
    ...base,
    e2eScriptText: goodE2eScript.replace(", 'desktop-firefox'", ''),
  });
  if (!noFirefox.errors.some((e) => /desktop-firefox/.test(e))) return false;
  // 7. Missing SCHEDULE.md documentation fails.
  const noSchedule = checkAll({
    ...base,
    scheduleText: '# Schedule\nNothing here.\n',
  });
  if (!noSchedule.errors.some((e) => /SCHEDULE\.md/.test(e))) return false;

  // 8. A device with no leg in the job matrix fails.
  const noLeg = checkAll({
    ...base,
    e2eWorkflowText: goodWorkflow.replace('          - { device: desktop-firefox, engine: firefox }\n', ''),
  });
  if (!noLeg.errors.some((e) => /no leg for device "desktop-firefox"/.test(e))) return false;
  // 9. Legs that all run the whole script (no --device) fail.
  const noDeviceFlag = checkAll({
    ...base,
    e2eWorkflowText: goodWorkflow.replace(' --device ${{ matrix.device }}', ''),
  });
  if (!noDeviceFlag.errors.some((e) => /must pass --device/.test(e))) return false;

  return true;
}

function collectRepo(root) {
  const wfDir = path.join(root, '.github/workflows');
  const workflowFiles = fs.existsSync(wfDir)
    ? fs
        .readdirSync(wfDir)
        .filter((f) => /\.ya?ml$/.test(f))
        .sort()
        .map((f) => ({ path: path.join('.github/workflows', f), text: fs.readFileSync(path.join(wfDir, f), 'utf8') }))
    : [];
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  return {
    workflowFiles,
    e2eWorkflowText: read('.github/workflows/request-form-e2e.yml'),
    e2eScriptText: read('scripts/validators/validate_request_form_e2e.mjs'),
    scheduleText: read('docs/SCHEDULE.md'),
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  if (!selfTest()) {
    console.error('VALIDATION_FINDING check=form-matrix-ci summary=self-test-blind');
    console.error('NAMED STOP [SELF_TEST_BLIND] validate_form_matrix_ci missed a broken fixture or flagged a valid one');
    process.exit(1);
  }
  const root = process.cwd();
  const res = checkAll(collectRepo(root));
  if (res.errors.length) {
    console.error('VALIDATION_FINDING check=form-matrix-ci summary=matrix-ci-gap');
    for (const err of res.errors) console.error(`FAIL: ${err}`);
    console.error(`NAMED STOP [FORM_MATRIX_CI] ${res.errors.length} gap(s) in request-form-e2e CI coverage`);
    process.exit(1);
  }
  console.log(
    `validate:form-matrix-ci OK — ${res.committingWorkflows.length} committing workflows covered, ${REQUIRED_PATHS.length} paths pinned, fail-open changed gate proven, ${res.deviceIds.length} devices headed (self-test passed)`
  );
}
