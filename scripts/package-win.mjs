import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

const stageDir = path.join(rootDir, 'release', 'stage');
const outDir = path.join(rootDir, 'release', 'velopack');
const skipBuild = process.env.CADENCE_SKIP_BUILD === '1';
const skipVpk = process.env.CADENCE_SKIP_VPK === '1';

function run(cmd, opts = {}) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { cwd: rootDir, stdio: 'inherit', ...opts });
}

function removeIfExists(target) {
  if (fs.existsSync(target)) {
    fs.rmSync(target, { recursive: true, force: true });
    console.log(`  pruned: ${path.relative(rootDir, target)}`);
  }
}

function resolveVpkExe() {
  const candidates = [
    'vpk',
    path.join(process.env.USERPROFILE || '', '.dotnet', 'tools', 'vpk.exe'),
  ];
  for (const c of candidates) {
    if (!c) continue;
    if (c === 'vpk') {
      const check = spawnSync('vpk', ['--version'], { stdio: 'ignore', shell: false });
      if (check.status === 0) return 'vpk';
    } else if (fs.existsSync(c)) {
      return c;
    }
  }
  throw new Error('Velopack CLI (vpk) not found. Install with: dotnet tool install -g vpk');
}

function parseRepoOwner() {
  const repoUrl = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || '';
  const m = repoUrl.match(/github\.com[:/]([^/]+)\//i);
  return m ? m[1] : 'Cadence';
}

async function main() {
  if (!skipBuild) {
    run('npm.cmd run typecheck');
    run('npm.cmd run build');
  }

  // Ensure slim packaging never fails if dist artifacts are absent
  if (!fs.existsSync(path.join(rootDir, 'dist', 'index.html'))) {
    throw new Error('dist/index.html missing. Run npm run build first.');
  }
  if (!fs.existsSync(path.join(rootDir, 'dist-electron', 'main.js'))) {
    throw new Error('dist-electron/main.js missing. Run npm run build first.');
  }

  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const owner = parseRepoOwner();
  console.log(`\nPackaging Cadence v${pkg.version} (slim Windows x64)...`);

  const keepPrefixes = [
    '/package.json',
    '/dist',
    '/dist-electron',
    '/node_modules',
  ];

  const appPaths = await packager({
    dir: rootDir,
    out: stageDir,
    name: 'Cadence',
    executableName: 'Cadence',
    appVersion: pkg.version,
    buildVersion: pkg.version,
    platform: 'win32',
    arch: 'x64',
    overwrite: true,
    prune: true,
    icon: path.join(rootDir, 'build', 'icon.ico'),
    win32metadata: {
      CompanyName: owner,
      FileDescription: 'Cadence — Karaoke & Vocal Practice Studio',
      OriginalFilename: 'Cadence.exe',
      ProductName: 'Cadence',
      InternalName: 'Cadence',
    },
    asar: {
      unpack: '{**/onnxruntime-node/**/*,**/kuromoji/dict/**/*,**/velopack/bin/**/*,**/*.node,**/*.dll}',
    },
    ignore: (filePath) => {
      if (!filePath || filePath === '') return false;
      const norm = filePath.replace(/\\/g, '/');
      // Never include nested dev binaries or cross-platform caches
      if (norm.startsWith('/node_modules/onnxruntime-node/bin/napi-v6/darwin')) return true;
      if (norm.startsWith('/node_modules/onnxruntime-node/bin/napi-v6/linux')) return true;
      if (norm.startsWith('/node_modules/onnxruntime-node/bin/napi-v6/win32/arm64')) return true;
      if (norm.endsWith('/velopack/bin/VfusionMac') || norm.endsWith('/velopack/bin/VfusionNix')) return true;
      return !keepPrefixes.some((p) => norm === p || norm.startsWith(`${p}/`));
    },
    afterCopy: [
      async ({ buildPath }) => {
        // Strip non-win32-x64 native binaries, kuromoji test fixtures (22 MB), and
        // Vite-bundled renderer-only packages (~49 MB) before packing app.asar.
        removeIfExists(path.join(buildPath, 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6', 'darwin'));
        removeIfExists(path.join(buildPath, 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6', 'linux'));
        removeIfExists(path.join(buildPath, 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6', 'win32', 'arm64'));
        removeIfExists(path.join(buildPath, 'node_modules', 'velopack', 'bin', 'VfusionMac'));
        removeIfExists(path.join(buildPath, 'node_modules', 'velopack', 'bin', 'VfusionNix'));
        removeIfExists(path.join(buildPath, 'node_modules', 'kuromoji', 'test'));
        removeIfExists(path.join(buildPath, 'node_modules', 'kuromoji', 'demo'));
        removeIfExists(path.join(buildPath, 'node_modules', 'kuromoji', 'example'));
        removeIfExists(path.join(buildPath, 'node_modules', 'lucide-react'));
        removeIfExists(path.join(buildPath, 'node_modules', 'framer-motion'));
        removeIfExists(path.join(buildPath, 'node_modules', 'motion-dom'));
        removeIfExists(path.join(buildPath, 'node_modules', 'motion-utils'));
        removeIfExists(path.join(buildPath, 'node_modules', 'react'));
        removeIfExists(path.join(buildPath, 'node_modules', 'react-dom'));
        removeIfExists(path.join(buildPath, 'node_modules', 'scheduler'));
        removeIfExists(path.join(buildPath, 'node_modules', '@material'));
      },
    ],
    afterComplete: [
      async ({ buildPath }) => {
        // Copy only tiny bundled SwiftF0 model (132 KB) + window icons outside app.asar
        const resDir = path.join(buildPath, 'resources');
        const modelsOut = path.join(resDir, 'models');
        const buildOut = path.join(resDir, 'build');
        fs.mkdirSync(modelsOut, { recursive: true });
        fs.mkdirSync(buildOut, { recursive: true });

        fs.copyFileSync(
          path.join(rootDir, 'resources', 'models', 'swift-f0.onnx'),
          path.join(modelsOut, 'swift-f0.onnx')
        );
        fs.copyFileSync(path.join(rootDir, 'build', 'icon.ico'), path.join(buildOut, 'icon.ico'));
        fs.copyFileSync(path.join(rootDir, 'build', 'icon.png'), path.join(buildOut, 'icon.png'));
        console.log('  copied bundled swift-f0.onnx and icons into resources/');
      },
    ],
  });

  const packagedDir = appPaths[0];
  console.log(`\nStaged app at: ${packagedDir}`);

  if (skipVpk) {
    console.log('CADENCE_SKIP_VPK=1 set — skipping vpk pack.');
    return;
  }

  const vpkExe = resolveVpkExe();
  const vpkArgs = [
    'pack',
    '--packId', 'Cadence',
    '--packVersion', pkg.version,
    '--packDir', packagedDir,
    '--mainExe', 'Cadence.exe',
    '--runtime', 'win-x64',
    '--packTitle', 'Cadence',
    '--packAuthors', owner,
    '--icon', path.join(rootDir, 'build', 'icon.ico'),
    '--splashImage', path.join(rootDir, 'build', 'splash.png'),
    '--shortcuts', 'Desktop,StartMenuRoot',
    '--outputDir', outDir,
  ];

  console.log(`\n> ${vpkExe} ${vpkArgs.join(' ')}`);
  const res = spawnSync(vpkExe, vpkArgs, { cwd: rootDir, stdio: 'inherit' });
  if (res.status !== 0) {
    throw new Error(`vpk pack exited with code ${res.status}`);
  }

  console.log('\nVelopack release artifacts generated:');
  for (const f of fs.readdirSync(outDir)) {
    const stat = fs.statSync(path.join(outDir, f));
    console.log(`  - ${f} (${(stat.size / (1024 * 1024)).toFixed(1)} MB)`);
  }
}

main().catch((err) => {
  console.error('\nPackaging failed:', err);
  process.exit(1);
});
