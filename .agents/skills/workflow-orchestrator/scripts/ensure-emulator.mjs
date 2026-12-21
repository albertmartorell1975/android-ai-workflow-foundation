#!/usr/bin/env node
/**
 * Deterministic Compatible Emulator Resolver & Auto-Starter for workflow-orchestrator (Stage 3).
 * Project-agnostic, zero external dependencies, strictly read-only on the host repository.
 *
 * Behavior:
 *  1. Checks `adb devices` for an already-running `emulator-*` (explicitly ignores physical USB devices).
 *  2. If none is running, lists AVDs via `android emulator list`, inspects `~/.android/avd/*.ini` + `config.ini`
 *     to filter out Wear/TV/Auto/XR and APIs below `minSdk`, prioritizes phone + Google APIs/Play + API closest
 *     to `targetSdk`, starts the best candidate with `android emulator start <avd>`, and waits for boot completion.
 *  3. Leaves the emulator running after validation so subsequent iterations / manual reviews start in 0s.
 *  4. Exits 0 with STATUS=ALREADY_RUNNING | STARTED | SKIPPED_HEADLESS.
 *
 * Usage:
 *   node ensure-emulator.mjs [--resolve] [--wait-boot] [--min-sdk=30] [--target-sdk=35]
 *                            [--require-gms=auto|true|false] [--form-factor=phone|tablet]
 *                            [--boot-timeout-sec=120]
 */

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);

function getArg(name, fallback = null) {
  const prefix = `--${name}=`;
  const found = args.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function hasFlag(name) {
  return args.includes(`--${name}`);
}

function findEmulatorBinary() {
  const exe = process.platform === 'win32' ? 'emulator.exe' : 'emulator';
  const infoOut = runCmd('android', ['info'], { allowFail: true, timeoutMs: 8000 });
  const sdkMatch = infoOut.match(/^sdk:\s*(.+)$/m);
  const sdkCandidates = [
    sdkMatch ? sdkMatch[1].trim() : '',
    process.env.ANDROID_HOME || '',
    process.env.ANDROID_SDK_ROOT || '',
  ].filter(Boolean);

  for (const sdk of sdkCandidates) {
    const bin = path.join(sdk, 'emulator', exe);
    if (fs.existsSync(bin)) return bin;
  }
  return exe;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function runCmd(bin, cmdArgs, { allowFail = false, timeoutMs = 20000 } = {}) {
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

function getRunningEmulators() {
  const out = runCmd('adb', ['devices'], { allowFail: true });
  return out
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter(([serial, state]) => serial && serial.startsWith('emulator-') && state === 'device')
    .map(([serial]) => serial);
}

function detectSdkConstraints() {
  let minSdk = Number(getArg('min-sdk', '0')) || 0;
  let targetSdk = Number(getArg('target-sdk', '0')) || 0;
  const gmsArg = (getArg('require-gms', 'auto') || 'auto').toLowerCase();

  const gradleCandidates = ['app/build.gradle.kts', 'app/build.gradle'];
  for (const rel of gradleCandidates) {
    if (fs.existsSync(rel)) {
      const content = fs.readFileSync(rel, 'utf8');
      if (!minSdk) {
        const m = content.match(/minSdk(?:Version)?\s*=?\s*(\d+)/);
        if (m) minSdk = Number(m[1]);
      }
      if (!targetSdk) {
        const m = content.match(/targetSdk(?:Version)?\s*=?\s*(\d+)/);
        if (m) targetSdk = Number(m[1]);
      }
      break;
    }
  }

  let requireGms = false;
  if (gmsArg === 'true') requireGms = true;
  else if (gmsArg === 'false') requireGms = false;
  else {
    requireGms =
      fs.existsSync('app/google-services.json') ||
      (fs.existsSync('gradle/libs.versions.toml') &&
        /firebase|play-services/i.test(fs.readFileSync('gradle/libs.versions.toml', 'utf8')));
  }

  return {
    minSdk: minSdk || 26,
    targetSdk: targetSdk || 35,
    requireGms,
  };
}

function parseIniFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const map = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    map[key] = val;
  }
  return map;
}

function resolveAvdMetadata(avdName) {
  const avdRoot = process.env.ANDROID_AVD_HOME || path.join(os.homedir(), '.android', 'avd');
  let configPath = path.join(avdRoot, `${avdName}.avd`, 'config.ini');

  if (!fs.existsSync(configPath) && fs.existsSync(avdRoot)) {
    const iniPath = path.join(avdRoot, `${avdName}.ini`);
    if (fs.existsSync(iniPath)) {
      const ini = parseIniFile(iniPath);
      if (ini.path) configPath = path.join(ini.path, 'config.ini');
    }
  }

  // Fallback: match displayname in any *.avd/config.ini (android CLI replaces spaces with underscores)
  if (!fs.existsSync(configPath) && fs.existsSync(avdRoot)) {
    const normalizedTarget = avdName.toLowerCase().replace(/[_\s]+/g, ' ');
    for (const entry of fs.readdirSync(avdRoot)) {
      if (!entry.endsWith('.avd')) continue;
      const candidate = path.join(avdRoot, entry, 'config.ini');
      const cfg = parseIniFile(candidate);
      const disp = (cfg['avd.ini.displayname'] || '').toLowerCase().replace(/[_\s]+/g, ' ');
      if (disp && disp === normalizedTarget) {
        configPath = candidate;
        break;
      }
    }
  }

  const cfg = parseIniFile(configPath);
  const sysdir = cfg['image.sysdir.1'] || '';
  const apiMatch = sysdir.match(/android-(\d+(?:\.\d+)?)/i) || avdName.match(/API[_-]?(\d+(?:\.\d+)?)/i);
  const apiLevel = apiMatch ? Math.floor(Number(apiMatch[1])) : 0;
  const tagId = (cfg['tag.id'] || '').toLowerCase();
  const deviceName = (cfg['hw.device.name'] || '').toLowerCase();
  const combined = `${avdName} ${deviceName} ${tagId} ${sysdir}`.toLowerCase();

  const isUnsupportedForm = /(^|[^a-z])(wear|tv|auto|automotive|car|xr|glasses)([^a-z]|$)/i.test(combined);
  const isTablet = /(^|[^a-z])(tablet|fold|desktop)([^a-z]|$)/i.test(combined);
  const hasGms = tagId.includes('google_apis') || sysdir.toLowerCase().includes('google_apis');

  const avdId = path.basename(path.dirname(configPath), '.avd') || avdName;
  return { avdName, avdId, apiLevel, tagId, deviceName, isUnsupportedForm, isTablet, hasGms };
}

function listAvailableAvds() {
  const out = runCmd('android', ['emulator', 'list'], { allowFail: true, timeoutMs: 15000 });
  const avds = [];
  for (const raw of out.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^(A new version|Please run|Error|Usage|Available)/i.test(line)) break;
    if (/^[a-zA-Z0-9._-]+$/.test(line)) avds.push(line);
  }
  return avds;
}

function pickBestAvd(avdNames, { minSdk, targetSdk, requireGms }, preferredForm) {
  const metas = avdNames.map(resolveAvdMetadata);
  const compatible = metas.filter((m) => {
    if (m.isUnsupportedForm) return false;
    if (m.apiLevel > 0 && m.apiLevel < minSdk) return false;
    return true;
  });

  if (compatible.length === 0) return null;

  compatible.sort((a, b) => {
    // 1. Prefer matching form factor (default phone)
    const aFormOk = preferredForm === 'tablet' ? a.isTablet : !a.isTablet;
    const bFormOk = preferredForm === 'tablet' ? b.isTablet : !b.isTablet;
    if (aFormOk !== bFormOk) return aFormOk ? -1 : 1;

    // 2. Prefer Google APIs / Play Store when project uses Firebase/GMS
    if (requireGms && a.hasGms !== b.hasGms) return a.hasGms ? -1 : 1;

    // 3. Prefer API closest to targetSdk (preferring >= targetSdk slightly over older)
    const aDiff = a.apiLevel ? Math.abs(a.apiLevel - targetSdk) : 99;
    const bDiff = b.apiLevel ? Math.abs(b.apiLevel - targetSdk) : 99;
    if (aDiff !== bDiff) return aDiff - bDiff;

    return b.apiLevel - a.apiLevel;
  });

  return compatible[0];
}

function main() {
  const bootTimeoutSec = Number(getArg('boot-timeout-sec', '120'));

  if (hasFlag('wait-boot')) {
    const deadline = Date.now() + bootTimeoutSec * 1000;
    let serial = '';
    while (Date.now() < deadline) {
      const started = getRunningEmulators();
      if (started.length > 0) {
        serial = started[0];
        const booted = runCmd('adb', ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { allowFail: true });
        if (booted === '1') {
          const api = runCmd('adb', ['-s', serial, 'shell', 'getprop', 'ro.build.version.sdk'], { allowFail: true });
          console.log(`STATUS=STARTED`);
          console.log(`EMULATOR_SERIAL=${serial}`);
          console.log(`API_LEVEL=${api || 'unknown'}`);
          process.exit(0);
        }
      }
      sleep(2000);
    }
    console.log(`STATUS=SKIPPED_HEADLESS`);
    console.log(`REASON=Emulator did not reach sys.boot_completed=1 within ${bootTimeoutSec}s`);
    process.exit(0);
  }

  const running = getRunningEmulators();
  if (running.length > 0) {
    const serial = running[0];
    const api = runCmd('adb', ['-s', serial, 'shell', 'getprop', 'ro.build.version.sdk'], { allowFail: true });
    console.log(`STATUS=ALREADY_RUNNING`);
    console.log(`EMULATOR_SERIAL=${serial}`);
    console.log(`API_LEVEL=${api || 'unknown'}`);
    process.exit(0);
  }

  const constraints = detectSdkConstraints();
  const preferredForm = (getArg('form-factor', 'phone') || 'phone').toLowerCase();

  const avds = listAvailableAvds();
  if (avds.length === 0) {
    console.log(`STATUS=SKIPPED_HEADLESS`);
    console.log(`REASON=No AVDs returned by 'android emulator list'`);
    process.exit(0);
  }

  const best = pickBestAvd(avds, constraints, preferredForm);
  if (!best) {
    console.log(`STATUS=SKIPPED_HEADLESS`);
    console.log(`REASON=No compatible AVD found for minSdk=${constraints.minSdk}, form=${preferredForm} (available: ${avds.join(', ')})`);
    process.exit(0);
  }

  if (hasFlag('resolve')) {
    console.log(`STATUS=NEEDS_START`);
    console.log(`AVD=${best.avdName}`);
    console.log(`API_LEVEL=${best.apiLevel || 'unknown'}`);
    console.log(`EMULATOR_BIN=${findEmulatorBinary()}`);
    process.exit(0);
  }

  try {
    if (!/^[a-zA-Z0-9._-]+$/.test(best.avdName)) {
      throw new Error(`Invalid AVD name: ${best.avdName}`);
    }
    const emulatorBin = findEmulatorBinary();
    const child = spawn(emulatorBin, ['-avd', best.avdName], {
      detached: true,
      stdio: 'ignore',
      shell: false,
    });
    child.unref();
  } catch (err) {
    console.log(`STATUS=SKIPPED_HEADLESS`);
    console.log(`REASON=Failed to spawn AVD '${best.avdName}': ${err.message}`);
    process.exit(0);
  }

  const deadline = Date.now() + bootTimeoutSec * 1000;
  let serial = '';
  while (Date.now() < deadline) {
    const started = getRunningEmulators();
    if (started.length > 0) {
      serial = started[0];
      const booted = runCmd('adb', ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { allowFail: true });
      if (booted === '1') break;
    }
    sleep(2000);
  }

  if (!serial || runCmd('adb', ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { allowFail: true }) !== '1') {
    console.log(`STATUS=SKIPPED_HEADLESS`);
    console.log(`REASON=Emulator for AVD '${best.avdName}' did not reach sys.boot_completed=1 within ${bootTimeoutSec}s`);
    process.exit(0);
  }

  const api = runCmd('adb', ['-s', serial, 'shell', 'getprop', 'ro.build.version.sdk'], { allowFail: true });
  console.log(`STATUS=STARTED`);
  console.log(`EMULATOR_SERIAL=${serial}`);
  console.log(`AVD=${best.avdName}`);
  console.log(`API_LEVEL=${api || best.apiLevel || 'unknown'}`);
  process.exit(0);
}

try {
  main();
} catch (err) {
  console.log(`STATUS=SKIPPED_HEADLESS`);
  console.log(`REASON=${err.message}`);
  process.exit(0);
}
