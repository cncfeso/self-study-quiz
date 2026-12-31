"""Build the embedded Rust engine with the NDK for each supported ABI."""
import os
from pathlib import Path
import platform
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent
TARGETS = {
    'arm64-v8a': ('aarch64-linux-android', 'aarch64-linux-android', 'android-arm64'),
    'armeabi-v7a': ('armv7-linux-androideabi', 'armv7a-linux-androideabi', 'android-arm'),
    'x86_64': ('x86_64-linux-android', 'x86_64-linux-android', 'android-x64'),
}

def build(abi):
    rust, clang, pdfium = TARGETS[abi]
    host = {'Windows': 'windows', 'Darwin': 'darwin', 'Linux': 'linux'}[platform.system()]
    ndk = Path(os.environ['ANDROID_NDK_HOME'])
    bin_dir = ndk / 'toolchains/llvm/prebuilt' / (host + '-x86_64') / 'bin'
    exe = '.exe' if os.name == 'nt' else ''
    target = rust.replace('-', '_')
    prefix = 'CARGO_TARGET_' + target.upper()
    compiler = str(bin_dir / ('clang' + exe))
    target_arg = '--target=' + clang + '26'
    env = os.environ.copy()
    # No release credentials are needed by Cargo, rustc, or build scripts.
    env.pop('QUIZ_ANDROID_PASSWORD', None)
    env['CC_' + target] = compiler
    env['CFLAGS_' + target] = target_arg
    env['AR_' + target] = str(bin_dir / ('llvm-ar' + exe))
    env[prefix + '_LINKER'] = compiler
    env[prefix + '_RUSTFLAGS'] = ('-Clink-arg=' + target_arg +
        ' -Clink-arg=-Wl,-z,max-page-size=16384 -Clink-arg=-Wl,-z,relro -Clink-arg=-Wl,-z,now')
    subprocess.run(['cargo', 'build', '--locked', '--release', '-p', 'quiz-engine',
                    '--lib', '--target', rust], env=env, cwd=ROOT, check=True)
    return Path(env.get('CARGO_TARGET_DIR', ROOT / 'target')) / rust / 'release/libquiz.so'

if __name__ == '__main__':
    for abi in sys.argv[1:] or TARGETS:
        print(build(abi), flush=True)
