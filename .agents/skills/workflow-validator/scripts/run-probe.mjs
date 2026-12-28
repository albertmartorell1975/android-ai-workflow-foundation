#!/usr/bin/env node
/**
 * Deterministic Level 4 Runtime Probe Runner (Probe 4A & Probe 4B) for workflow-validator.
 * Project-agnostic, zero external dependencies, strictly read-only on the host repository.
 *
 * Usage:
 *   node run-probe.mjs [--device=emulator-5554] [--pkg=com.example.app] [--mode=4a|4b|both]
 *                      [--expect-text="Terms"] [--app-label="My App"]
 *                      [--home-wait-ms=1500] [--restore-wait-ms=2000]
 *   node run-probe.mjs --reset-only [--device=emulator-5554]
 */

import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);

function getArg(name, fallback = null) {
  const prefix = `--${name}=`;
  const found = args.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function getMultiArg(name) {
  const prefix = `--${name}=`;
  return args.filter((a) => a.startsWith(prefix)).map((a) => a.slice(prefix.length));
}

function hasFlag(name) {
  return args.includes(`--${name}`);
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function runCmd(bin, cmdArgs, { allowFail = false, timeoutMs = 15000 } = {}) {
  try {
    return execFileSync(bin, cmdArgs, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
    }).trim();
  } catch (err) {
    if (allowFail) {
      return (err.stdout || '').toString().trim();
    }
    const stderr = (err.stderr || err.message || '').toString().trim();
    throw new Error(`${bin} ${cmdArgs.join(' ')} failed: ${stderr}`);
  }
}

function adb(device, adbArgs, opts = {}) {
  return runCmd('adb', ['-s', device, ...adbArgs], opts);
}

function resolveEmulatorDevice(explicitDevice) {
  if (explicitDevice) return explicitDevice;
  const out = runCmd('adb', ['devices']);
  const lines = out.split(/\r?\n/).slice(1);
  const emulators = lines
    .map((l) => l.trim().split(/\s+/))
    .filter(([serial, state]) => serial && serial.startsWith('emulator-') && state === 'device')
    .map(([serial]) => serial);

  if (emulators.length === 0) {
    throw new Error(
      'No active emulator-* device found in `adb devices`. Physical USB devices are intentionally ignored unless --device is explicitly passed.'
    );
  }
  return emulators[0];
}

function getTopResumedActivity(device) {
  const dump = adb(device, ['shell', 'dumpsys', 'activity', 'activities'], { allowFail: true });
  const match =
    dump.match(/topResumedActivity=ActivityRecord\{[^\n]*?\s+([a-zA-Z0-9._]+\/[a-zA-Z0-9._$]+)/) ||
    dump.match(/mResumedActivity: ActivityRecord\{[^\n]*?\s+([a-zA-Z0-9._]+\/[a-zA-Z0-9._$]+)/);
  if (!match) return { component: '', pkg: '' };
  const component = match[1];
  const pkg = component.split('/')[0];
  return { component, pkg };
}

function getPid(device, pkg) {
  const raw = adb(device, ['shell', 'pidof', pkg], { allowFail: true });
  const first = raw.split(/\s+/).find((t) => /^\d+$/.test(t));
  return first || '';
}

function parseBounds(boundsStr) {
  const m = boundsStr && boundsStr.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!m) return null;
  const x1 = Number(m[1]);
  const y1 = Number(m[2]);
  const x2 = Number(m[3]);
  const y2 = Number(m[4]);
  return { x1, y1, x2, y2, cx: Math.round((x1 + x2) / 2), cy: Math.round((y1 + y2) / 2) };
}

function parseXmlNodes(xml) {
  const nodes = [];
  const tagRe = /<node\b([^>]+?)\/?>/g;
  let match;
  while ((match = tagRe.exec(xml)) !== null) {
    const attrs = {};
    const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
    let am;
    while ((am = attrRe.exec(match[1])) !== null) {
      attrs[am[1]] = am[2]
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#10;/g, ' ');
    }
    nodes.push(attrs);
  }
  return nodes;
}

function dumpUiXml(device) {
  const xml = adb(
    device,
    ['shell', 'uiautomator dump /sdcard/probe_ui.xml >/dev/null 2>&1 && cat /sdcard/probe_ui.xml && rm -f /sdcard/probe_ui.xml'],
    { allowFail: true, timeoutMs: 12000 }
  );
  return xml.includes('<hierarchy') ? xml : '';
}

function dumpAndroidLayout(device) {
  const layoutOut = runCmd('android', ['layout', `--device=${device}`], { allowFail: true, timeoutMs: 15000 });
  const jsonStart = layoutOut.indexOf('[');
  const jsonEnd = layoutOut.lastIndexOf(']');
  if (jsonStart === -1 || jsonEnd <= jsonStart) return null;
  try {
    return JSON.parse(layoutOut.slice(jsonStart, jsonEnd + 1));
  } catch {
    return null;
  }
}

function flattenLayoutNodes(windows, { applicationOnly = false } = {}) {
  const flat = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    flat.push(node);
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child);
    }
  };
  for (const win of windows) {
    if (applicationOnly && win.type && win.type !== 'APPLICATION') continue;
    if (Array.isArray(win.content)) {
      for (const item of win.content) visit(item);
    } else {
      visit(win);
    }
  }
  return flat;
}

function captureUiSummary(device) {
  // Prefer `android layout` first to avoid UiAutomationService conflicts with android-cli
  const windows = dumpAndroidLayout(device);
  if (windows) {
    const nodes = flattenLayoutNodes(windows, { applicationOnly: true });
    const items = [];
    const seen = new Set();
    for (const el of nodes) {
      if (el['off-screen']) continue;
      const label = (el.text || el['content-desc'] || el.contentDesc || '').trim();
      if (!label || seen.has(label)) continue;
      seen.add(label);
      const state = Array.isArray(el.state) && el.state.length ? ` [${el.state.join(',')}]` : '';
      items.push(`${label}${state}`);
      if (items.length >= 25) break;
    }
    return { source: 'android-layout', items };
  }

  // Fallback to uiautomator dump only when android-cli is unavailable
  const xml = dumpUiXml(device);
  if (xml) {
    const nodes = parseXmlNodes(xml);
    const items = [];
    const seen = new Set();
    for (const n of nodes) {
      const text = (n.text || '').trim();
      const desc = (n['content-desc'] || '').trim();
      const label = text || desc;
      if (!label || seen.has(label)) continue;
      seen.add(label);
      const flags = [];
      if (n.selected === 'true') flags.push('selected');
      if (n.checked === 'true') flags.push('checked');
      if (n.focused === 'true') flags.push('focused');
      items.push(flags.length ? `${label} [${flags.join(',')}]` : label);
      if (items.length >= 25) break;
    }
    return { source: 'uiautomator', items };
  }

  return { source: 'unavailable', items: [] };
}

function getScreenCenter(device) {
  const sizeOut = adb(device, ['shell', 'wm', 'size'], { allowFail: true });
  const m = sizeOut.match(/(\d+)x(\d+)/);
  if (!m) return { cx: 540, cy: 1200 };
  return { cx: Math.round(Number(m[1]) / 2), cy: Math.round(Number(m[2]) / 2) };
}

function restoreFromRecents(device, pkg, appLabel, restoreWaitMs) {
  adb(device, ['shell', 'input', 'keyevent', 'KEYCODE_APP_SWITCH']);
  sleep(1200);

  let target = null;
  let method = 'center-fallback';
  const screen = getScreenCenter(device);
  const minY = Math.round(screen.cy * 0.25);
  const maxY = Math.round(screen.cy * 1.75);

  const windows = dumpAndroidLayout(device);
  const nodes = windows
    ? flattenLayoutNodes(windows, { applicationOnly: false })
    : (() => {
        const xml = dumpUiXml(device);
        return xml ? parseXmlNodes(xml) : [];
      })();

  if (nodes.length > 0) {
    // 1. Match by explicit app label in Recents task card
    if (appLabel) {
      const needle = appLabel.toLowerCase();
      const matched = nodes.find((n) => {
        const desc = (n['content-desc'] || n.contentDesc || '').toLowerCase();
        const text = (n.text || '').toLowerCase();
        const b = parseBounds(n.bounds);
        return (desc.includes(needle) || text.includes(needle)) && b && b.cy > minY && b.cy < maxY;
      });
      if (matched) {
        target = parseBounds(matched.bounds);
        method = 'recents-label';
      }
    }

    // 2. Match most-recent task snapshot / task_view card in Pixel / AOSP Launcher
    if (!target) {
      const candidates = nodes
        .filter((n) => {
          const rid = (n['resource-id'] || n.resourceId || '').toLowerCase();
          return rid.includes('snapshot') || rid.includes('task_view') || rid.includes('task_thumbnail');
        })
        .map((n) => parseBounds(n.bounds))
        .filter((b) => b && (b.x2 - b.x1) > 200 && (b.y2 - b.y1) > 300);

      if (candidates.length > 0) {
        candidates.sort((a, b) => Math.abs(a.cx - screen.cx) - Math.abs(b.cx - screen.cx));
        target = candidates[0];
        method = 'recents-snapshot';
      }
    }
  }

  if (!target) {
    target = screen;
  }

  adb(device, ['shell', 'input', 'tap', String(target.cx), String(target.cy)]);

  // Poll until the target package becomes topResumedActivity (cold LMK restart can take 3-6s)
  const deadline = Date.now() + Math.max(restoreWaitMs, 6000);
  sleep(1200);
  let top = getTopResumedActivity(device);
  while (top.pkg !== pkg && Date.now() < deadline) {
    sleep(600);
    top = getTopResumedActivity(device);
  }

  return {
    restored: top.pkg === pkg,
    topActivity: top.component || top.pkg || 'unknown',
    tap: `${target.cx},${target.cy} (${method})`,
  };
}

function captureUiSummaryWithRetry(device, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let ui = captureUiSummary(device);
  while (ui.items.length === 0 && Date.now() < deadline) {
    sleep(700);
    ui = captureUiSummary(device);
  }
  return ui;
}

function getCrashLogs(device) {
  const raw = adb(device, ['logcat', '-d', 'AndroidRuntime:E', 'JavaBinder:E', '*:S'], { allowFail: true });
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('--------- beginning of'));
  return lines.slice(0, 15);
}

function getAnrLogs(device, pkg) {
  const raw = adb(device, ['logcat', '-d', 'ActivityManager:E', '*:S'], { allowFail: true });
  const lines = raw.split(/\r?\n/).map((l) => l.trim());
  const matches = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(`ANR in ${pkg}`)) {
      matches.push(lines[i]);
      for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
        if (/Reason:|PID:|Load:/i.test(lines[j])) matches.push(lines[j]);
      }
    }
  }
  return matches.slice(0, 12);
}

function getDropboxAnrTimestamps(device) {
  const raw = adb(device, ['shell', 'dumpsys', 'dropbox', 'data_app_anr'], { allowFail: true, timeoutMs: 10000 });
  const timestamps = [];
  const re = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) data_app_anr\b/gm;
  let m;
  while ((m = re.exec(raw)) !== null) {
    timestamps.push(m[1]);
  }
  return timestamps;
}

function inspectDropboxAnr(device, timestamp, pkg) {
  const raw = adb(device, ['shell', 'dumpsys', 'dropbox', '--print', timestamp], { allowFail: true, timeoutMs: 12000 });
  if (!raw || !raw.includes(`Process: ${pkg}`)) return null;
  const pidMatch = raw.match(/^PID:\s*(\d+)/m);
  const subjectMatch = raw.match(/^Subject:\s*(.+)$/m);
  const activityMatch = raw.match(/^Activity:\s*(.+)$/m);
  const mainIdx = raw.indexOf('"main" prio=');
  const frames = [];
  if (mainIdx !== -1) {
    const mainSlice = raw.slice(mainIdx, mainIdx + 3000).split(/\r?\n/);
    for (const line of mainSlice) {
      const trimmed = line.trim();
      if (trimmed.startsWith('at ')) {
        frames.push(trimmed);
        if (frames.length >= 4) break;
      } else if (frames.length > 0 && trimmed === '') {
        break;
      }
    }
  }
  const parts = [`DropBox data_app_anr @ ${timestamp}`];
  if (pidMatch) parts.push(`PID=${pidMatch[1]}`);
  if (activityMatch) parts.push(`Activity=${activityMatch[1].trim()}`);
  if (subjectMatch) parts.push(`Subject=${subjectMatch[1].trim()}`);
  if (frames.length > 0) parts.push(`MainFrames=[${frames.join(' ; ')}]`);
  return parts.join(' | ');
}

function collectNewAnrs(device, pkg, beforeTimestamps) {
  const results = [];
  const afterTimestamps = getDropboxAnrTimestamps(device);
  for (const ts of afterTimestamps) {
    if (!beforeTimestamps.has(ts)) {
      const summary = inspectDropboxAnr(device, ts, pkg);
      if (summary) results.push(summary);
    }
  }
  for (const line of getAnrLogs(device, pkg)) {
    results.push(`Logcat: ${line}`);
  }
  return results;
}

function checkExpectedTexts(uiItems, expectedTexts) {
  if (!expectedTexts.length) return [];
  const haystack = uiItems.join(' | ').toLowerCase();
  return expectedTexts.filter((exp) => !haystack.includes(exp.toLowerCase()));
}

function runProbe4A(device, pkg, appLabel, expectedTexts, homeWaitMs, restoreWaitMs) {
  const pidBefore = getPid(device, pkg);
  const uiBefore = captureUiSummary(device);
  if (!pidBefore) {
    return { status: 'FAIL', reason: `App ${pkg} is not running before Probe 4A`, pidBefore: '', pidAfter: '', crashes: [], anrs: [], uiBefore, uiAfter: { source: 'none', items: [] }, missingExpected: expectedTexts };
  }

  const anrBaseline = new Set(getDropboxAnrTimestamps(device));
  adb(device, ['logcat', '-c'], { allowFail: true });
  let restoreResult = { restored: false, topActivity: '', tap: '' };
  let crashes = [];
  let anrs = [];
  let pidAfter = '';
  let uiAfter = { source: 'none', items: [] };

  try {
    adb(device, ['shell', 'settings', 'put', 'global', 'always_finish_activities', '1']);
    adb(device, ['shell', 'input', 'keyevent', 'KEYCODE_HOME']);
    sleep(homeWaitMs);
    restoreResult = restoreFromRecents(device, pkg, appLabel, restoreWaitMs);
    pidAfter = getPid(device, pkg);
    crashes = getCrashLogs(device);
    anrs = collectNewAnrs(device, pkg, anrBaseline);
    uiAfter = captureUiSummaryWithRetry(device, 4000);
  } finally {
    adb(device, ['shell', 'settings', 'put', 'global', 'always_finish_activities', '0'], { allowFail: true });
  }

  const missingExpected = checkExpectedTexts(uiAfter.items, expectedTexts);
  const passed = restoreResult.restored && crashes.length === 0 && anrs.length === 0 && missingExpected.length === 0;
  let reason = 'OK';
  if (!restoreResult.restored) reason = `RESTORE_FAILED (top=${restoreResult.topActivity})`;
  else if (crashes.length > 0) reason = `CRASH_DETECTED (${crashes.length} lines)`;
  else if (anrs.length > 0) reason = `ANR_DETECTED (${anrs.length} entries)`;
  else if (missingExpected.length > 0) reason = `MISSING_EXPECTED_TEXT (${missingExpected.join(', ')})`;

  return { status: passed ? 'PASS' : 'FAIL', reason, pidBefore, pidAfter, restoreResult, crashes, anrs, uiBefore, uiAfter, missingExpected };
}

function runProbe4B(device, pkg, appLabel, expectedTexts, homeWaitMs, restoreWaitMs) {
  const pidBefore = getPid(device, pkg);
  const uiBefore = captureUiSummary(device);
  if (!pidBefore) {
    return { status: 'FAIL', reason: `App ${pkg} is not running before Probe 4B`, pidBefore: '', killed: false, pidAfter: '', crashes: [], anrs: [], uiBefore, uiAfter: { source: 'none', items: [] }, missingExpected: expectedTexts };
  }

  const anrBaseline = new Set(getDropboxAnrTimestamps(device));
  adb(device, ['logcat', '-c'], { allowFail: true });
  adb(device, ['shell', 'input', 'keyevent', 'KEYCODE_HOME']);
  sleep(homeWaitMs);

  // Clean OS LMK cached-process kill (NEVER am force-stop)
  adb(device, ['shell', 'am', 'kill', pkg], { allowFail: true });
  sleep(800);
  let pidAfterKill = getPid(device, pkg);
  if (pidAfterKill) {
    sleep(2000);
    adb(device, ['shell', 'am', 'kill', pkg], { allowFail: true });
    sleep(800);
    pidAfterKill = getPid(device, pkg);
  }

  const killed = pidAfterKill === '';
  if (!killed) {
    return {
      status: 'FAIL',
      reason: `PROCESS_NOT_KILLED (pid=${pidAfterKill} survived am kill)`,
      pidBefore,
      killed: false,
      pidAfter: pidAfterKill,
      restoreResult: { restored: false, topActivity: '', tap: '' },
      crashes: getCrashLogs(device),
      anrs: collectNewAnrs(device, pkg, anrBaseline),
      uiBefore,
      uiAfter: { source: 'none', items: [] },
      missingExpected: expectedTexts,
    };
  }

  const restoreResult = restoreFromRecents(device, pkg, appLabel, restoreWaitMs);
  const pidAfter = getPid(device, pkg);
  const crashes = getCrashLogs(device);
  const anrs = collectNewAnrs(device, pkg, anrBaseline);
  const uiAfter = captureUiSummaryWithRetry(device, 5000);
  const missingExpected = checkExpectedTexts(uiAfter.items, expectedTexts);
  const pidChanged = Boolean(pidAfter) && pidAfter !== pidBefore;

  const passed = killed && pidChanged && restoreResult.restored && crashes.length === 0 && anrs.length === 0 && missingExpected.length === 0;
  let reason = 'OK';
  if (!restoreResult.restored) reason = `RESTORE_FAILED (top=${restoreResult.topActivity})`;
  else if (!pidChanged) reason = `PID_UNCHANGED (${pidBefore} -> ${pidAfter})`;
  else if (crashes.length > 0) reason = `CRASH_DETECTED (${crashes.length} lines)`;
  else if (anrs.length > 0) reason = `ANR_DETECTED (${anrs.length} entries)`;
  else if (missingExpected.length > 0) reason = `MISSING_EXPECTED_TEXT (${missingExpected.join(', ')})`;

  return { status: passed ? 'PASS' : 'FAIL', reason, pidBefore, killed, pidAfter, restoreResult, crashes, anrs, uiBefore, uiAfter, missingExpected };
}

function resetDeviceHygiene(device) {
  adb(device, ['shell', 'settings', 'put', 'global', 'always_finish_activities', '0'], { allowFail: true });
  adb(device, ['shell', 'cmd', 'uimode', 'night', 'no'], { allowFail: true });
  const afa = adb(device, ['shell', 'settings', 'get', 'global', 'always_finish_activities'], { allowFail: true });
  const night = adb(device, ['shell', 'cmd', 'uimode', 'night'], { allowFail: true });
  return { alwaysFinishActivities: afa || '0', nightMode: night || 'unknown' };
}

function printProbeResult(label, res) {
  console.log(`\n[${label}] STATUS=${res.status} (${res.reason})`);
  if ('killed' in res) {
    console.log(`  PID: ${res.pidBefore || 'none'} -> killed=${res.killed} -> ${res.pidAfter || 'none'}`);
  } else {
    console.log(`  PID: ${res.pidBefore || 'none'} -> ${res.pidAfter || 'none'}`);
  }
  if (res.restoreResult) {
    console.log(`  RESTORE: top=${res.restoreResult.topActivity} via tap ${res.restoreResult.tap}`);
  }
  console.log(`  CRASHES: ${res.crashes.length}`);
  if (res.crashes.length > 0) {
    for (const line of res.crashes) console.log(`    ! ${line}`);
  }
  const anrs = res.anrs || [];
  console.log(`  ANRS: ${anrs.length}`);
  if (anrs.length > 0) {
    for (const line of anrs) console.log(`    ! ${line}`);
  }
  console.log(`  UI_BEFORE (${res.uiBefore.source}): ${JSON.stringify(res.uiBefore.items)}`);
  console.log(`  UI_AFTER  (${res.uiAfter.source}): ${JSON.stringify(res.uiAfter.items)}`);
  if (res.missingExpected && res.missingExpected.length > 0) {
    console.log(`  MISSING_EXPECTED: ${JSON.stringify(res.missingExpected)}`);
  }
}

function main() {
  const device = resolveEmulatorDevice(getArg('device'));

  if (hasFlag('reset-only')) {
    const clean = resetDeviceHygiene(device);
    console.log(`DEVICE=${device}`);
    console.log(`HYGIENE_RESET: always_finish_activities=${clean.alwaysFinishActivities} | ${clean.nightMode}`);
    process.exit(0);
  }

  const mode = (getArg('mode', 'both') || 'both').toLowerCase();
  const topBefore = getTopResumedActivity(device);
  const pkg = getArg('pkg') || topBefore.pkg;
  if (!pkg) {
    throw new Error('Could not infer foreground package. Pass --pkg=<applicationId>.');
  }

  const appLabel = getArg('app-label', '');
  const expectedTexts = getMultiArg('expect-text');
  const homeWaitMs = Number(getArg('home-wait-ms', '1500'));
  const restoreWaitMs = Number(getArg('restore-wait-ms', '2000'));

  console.log(`DEVICE=${device} | PKG=${pkg} | MODE=${mode} | TOP_BEFORE=${topBefore.component || 'unknown'}`);
  const preExistingTimestamps = getDropboxAnrTimestamps(device);
  const preExistingPkgAnrs = preExistingTimestamps
    .slice(-5)
    .map((ts) => inspectDropboxAnr(device, ts, pkg))
    .filter(Boolean);
  console.log(`DROPBOX_PRE_EXISTING_ANRS=${preExistingPkgAnrs.length}`);
  for (const entry of preExistingPkgAnrs) {
    console.log(`  ! PRE_EXISTING: ${entry}`);
  }

  let allPassed = true;
  try {
    if (mode === '4a' || mode === 'both') {
      const res4a = runProbe4A(device, pkg, appLabel, expectedTexts, homeWaitMs, restoreWaitMs);
      printProbeResult('PROBE_4A', res4a);
      if (res4a.status !== 'PASS') allPassed = false;
    }
    if (mode === '4b' || mode === 'both') {
      const res4b = runProbe4B(device, pkg, appLabel, expectedTexts, homeWaitMs, restoreWaitMs);
      printProbeResult('PROBE_4B', res4b);
      if (res4b.status !== 'PASS') allPassed = false;
    }
  } finally {
    const afa = adb(device, ['shell', 'settings', 'get', 'global', 'always_finish_activities'], { allowFail: true });
    if (afa !== '0') {
      adb(device, ['shell', 'settings', 'put', 'global', 'always_finish_activities', '0'], { allowFail: true });
    }
    console.log(`\nCLEANUP: always_finish_activities=${adb(device, ['shell', 'settings', 'get', 'global', 'always_finish_activities'], { allowFail: true })}`);
  }

  process.exit(allPassed ? 0 : 1);
}

try {
  main();
} catch (err) {
  console.error(`PROBE_ERROR: ${err.message}`);
  process.exit(2);
}
