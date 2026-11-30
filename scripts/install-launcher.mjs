import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

try {
  const { CARGO_BUILD_TARGET, LOCALAPPDATA, SystemRoot } = process.env;
  if (process.platform !== 'win32' || !LOCALAPPDATA || !SystemRoot) {
    throw new Error('The Terminal 2077 launcher installer requires Windows.');
  }

  const { target_directory: targetDirectory } = JSON.parse(execFileSync('cargo.exe', [
    'metadata', '--no-deps', '--format-version', '1', '--manifest-path', 'src-tauri/Cargo.toml',
  ], { encoding: 'utf8' }));
  const buildDirectory = CARGO_BUILD_TARGET ? join(targetDirectory, CARGO_BUILD_TARGET) : targetDirectory;
  const executable = join(buildDirectory, 'release', 'terminal-2077.exe');
  const cmd = join(SystemRoot, 'System32', 'cmd.exe');
  execFileSync(cmd, ['/d', '/c', 'register-launchers.cmd'], {
    env: { ...process.env, TERMINAL2077_BUILD_EXE: executable },
    stdio: 'inherit',
  });
} catch (error) {
  console.error(`Could not install the Terminal 2077 launchers. ${error.message}`);
  process.exitCode = 1;
}
