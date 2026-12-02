// electron-builder afterPack hook: VMP-signs the packaged app so Spotify's DRM servers accept it.
// Needs a free castLabs EVS account, set up once (see README "Desktop app").
// Without it the build still succeeds; in-app Spotify playback may then be refused and the app
// falls back to controlling the Spotify app on another device.
const { execFileSync } = require('child_process');

exports.default = async function vmpSign({ appOutDir }) {
  const py = process.platform === 'win32' ? 'python' : 'python3';
  try {
    execFileSync(py, ['-m', 'castlabs_evs.vmp', 'sign-pkg', appOutDir], { stdio: 'inherit' });
  } catch {
    console.warn('\n  VMP signing skipped. Set up castLabs EVS to let Spotify play inside the app:\n'
      + `    ${py} -m pip install --upgrade castlabs-evs\n    ${py} -m castlabs_evs.account signup\n`);
  }
};
