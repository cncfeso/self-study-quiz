"""Build a signed, self-contained APK from the shared runtime (Python 3.12+)."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent
APP = 'com.cncfeso.selfstudyquiz'
VERSION = json.loads((ROOT.parent / 'quiz-site/package.json').read_text('utf8'))['version']
LIBNODE = '24.20.0'
LIBS = {
    'arm64-v8a': ('arm64', 'aarch64-linux-android', 'c11b570621a67cadc718bc42376d9482a09336159b3dc5bcb43cc9634a12a97f'),
    'armeabi-v7a': ('arm', 'arm-linux-androideabi', '6849c963ad3d40b86aeb120045fa7b7c6a2f4ff6a8e032106247be6c2a8e67cc'),
    'x86_64': ('x64', 'x86_64-linux-android', '779b42587fed0820c4589e57356e3916d778304d216f9caedae9bf89b521fcc6'),
}
EXE = '.exe' if os.name == 'nt' else ''
SDK = Path(os.environ['ANDROID_HOME'])
JDK = Path(os.environ['JAVA_HOME'])
TOOLS = SDK / 'build-tools/36.0.0'
ANDROID = SDK / 'platforms/android-36/android.jar'
NDK = Path(os.environ['ANDROID_NDK_HOME'])
SYS = {'Windows':'windows','Darwin':'darwin','Linux':'linux'}[platform.system()]
LLVM = NDK / 'toolchains/llvm/prebuilt' / (SYS + '-x86_64')
JAVA = JDK / 'bin' / ('java' + EXE)


def run(*args):
    subprocess.run([str(a) for a in args], check=True)


def sha256(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def runtime_zip(runtime, work):
    if json.loads((runtime / 'package.json').read_text('utf8'))['version'] != VERSION:
        raise ValueError('Runtime version mismatch')
    for name in ('server/index.mjs', 'dist/index.html', 'dist/LICENSE-core-js.txt',
                 'node_modules/fastify/package.json', 'node_modules/pdfjs-dist/cmaps/UniGB-UCS2-H.bcmap'):
        if not (runtime / name).is_file():
            raise ValueError('Missing ' + name)
    out = work / 'runtime.zip'
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=7) as z:
        z.write(ROOT / 'bootstrap.cjs', 'bootstrap.cjs')
        z.write(runtime / 'package.json', 'package.json')
        for directory in ('server', 'dist', 'node_modules'):
            for path in sorted((runtime / directory).rglob('*')):
                name = path.relative_to(runtime)
                if path.is_symlink() or {'.private', '.env', '.qa', 'data'} & set(name.parts):
                    raise ValueError('Invalid file ' + str(name))
                if not path.is_file():
                    continue
                if path.suffix.lower() in {'.log','.sqlite','.key','.pem','.jks','.pfx','.docx','.pdf','.node','.exe'}:
                    raise ValueError('Unexpected file ' + str(name))
                z.write(path, name.as_posix())
    return out


def native(abi, cache, work, apk):
    arch, triple, digest = LIBS[abi]
    base = 'libnode_android_' + arch
    filename = base + '.tar.gz'
    source = cache / filename
    if not source.is_file():
        cache.mkdir(exist_ok=True, parents=True)
        url = 'https://github.com/lakutata/libnode/releases/download/v' + LIBNODE + '/' + filename
        urllib.request.urlretrieve(url, source)
    if sha256(source) != digest:
        raise ValueError('Unexpected libnode checksum for ' + abi)
    with tarfile.open(source, 'r:gz') as tar:
        for name in ('lib/libnode.so', 'LICENSE', 'libnode.json'):
            tar.extract(base + '/' + name, work, filter='data')
    package = work / base
    meta = json.loads((package / 'libnode.json').read_text('utf8'))
    if meta['abi'] != abi or meta['node'] != LIBNODE:
        raise ValueError('libnode version mismatch')
    if 'assets/notices/node.txt' not in apk.namelist():
        apk.write(package / 'LICENSE', 'assets/notices/node.txt')
    folder = package / 'lib'
    compiler = LLVM / 'bin' / ('clang++' + EXE)
    target = 'armv7a-linux-androideabi' if arch == 'arm' else triple
    run(compiler, '--target=' + target + '26', '-fPIC', '-shared', '-O2', '-std=c++17',
        '-fvisibility=hidden', '-Wl,-z,max-page-size=16384', '-Wl,-z,now', '-Wl,-z,relro',
        '-Wl,--no-undefined', ROOT / 'host.cpp', '-L' + str(folder), '-lnode', '-llog',
        '-o', folder / 'libquiz.so')
    shutil.copyfile(LLVM / 'sysroot/usr/lib' / triple / 'libc++_shared.so', folder / 'libc++_shared.so')
    for name in ('libnode.so', 'libquiz.so', 'libc++_shared.so'):
        lib = folder / name
        run(LLVM / 'bin' / ('llvm-strip' + EXE), '--strip-unneeded', lib)
        apk.write(lib, 'lib/' + abi + '/' + name)


def build(args, work):
    version_code = sum(int(part)*weight for part, weight in zip(VERSION.split('.'), (1000000,1000,1)))
    raw = work / 'app-raw.apk'
    aligned = work / 'app-aligned.apk'
    sources = work / 'java'
    classes = work / 'classes'
    dex = work / 'dex'
    for folder in (sources, classes, dex):
        folder.mkdir()
    aapt = TOOLS / ('aapt2' + EXE)
    run(aapt, 'compile', '--dir', ROOT / 'res', '-o', work / 'res.zip')
    run(aapt, 'link', '-o', raw, '-I', ANDROID, '--manifest', ROOT / 'AndroidManifest.xml',
        '--version-name', VERSION, '--version-code', version_code,
        '--java', sources, '--min-sdk-version', 26, '--target-sdk-version', 36,
        *(['--debug-mode'] if args.debug else []), work / 'res.zip')
    run(JDK / 'bin' / ('javac' + EXE), '-encoding', 'UTF-8', '--release', 11,
        '-classpath', ANDROID, '-g:none', '-d', classes, *sorted((ROOT / 'src').glob('*.java')),
        *sorted(sources.rglob('*.java')))
    run(JAVA, '-cp', TOOLS / 'lib/d8.jar', 'com.android.tools.r8.D8', '--release', '--min-api', 26,
        '--lib', ANDROID, '--output', dex, *sorted(classes.rglob('*.class')))
    runtime = runtime_zip(args.runtime, work)
    with zipfile.ZipFile(raw, 'a', zipfile.ZIP_DEFLATED, compresslevel=7) as apk:
        apk.write(dex / 'classes.dex', 'classes.dex')
        apk.write(runtime, 'assets/runtime.zip', zipfile.ZIP_STORED)
        apk.writestr('assets/runtime.sha256', sha256(runtime))
        apk.write(NDK / 'NOTICE', 'assets/notices/android-ndk.txt')
        for abi in (args.abi or LIBS.keys()):
            print('Building', abi, flush=True)
            native(abi, args.cache, work, apk)
    align = TOOLS / ('zipalign' + EXE)
    run(align, '-P', 16, '-f', 4, raw, aligned)
    args.out.mkdir(parents=True, exist_ok=True)
    suffix = '-debug' if args.debug else ''
    apk = args.out / ('self-study-quiz-' + VERSION + '-android' + suffix + '.apk')
    signer = [JAVA, '-jar', TOOLS / 'lib/apksigner.jar']
    run(*signer, 'sign', '--ks', args.keystore, '--ks-key-alias', args.alias, '--ks-pass',
        'env:QUIZ_ANDROID_PASSWORD', '--key-pass', 'env:QUIZ_ANDROID_PASSWORD',
        '--v4-signing-enabled', 'false', '--out', apk, aligned)
    run(*signer, 'verify', '--verbose', '--print-certs', apk)
    run(align, '-c', '-P', 16, 4, apk)
    print(apk, apk.stat().st_size, sha256(apk))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('runtime','out','keystore','cache'):
        parser.add_argument('--' + name, required=True, type=Path)
    parser.add_argument('--alias', default='self-study-quiz')
    parser.add_argument('--abi', action='append', choices=LIBS.keys())
    parser.add_argument('--debug', action='store_true')
    args = parser.parse_args()
    if not os.environ.get('QUIZ_ANDROID_PASSWORD'):
        sys.exit('Set QUIZ_ANDROID_PASSWORD for the signing key.')
    if args.abi and not args.debug:
        sys.exit('A release build must contain all target ABIs.')
    with tempfile.TemporaryDirectory(prefix='quiz-android-') as folder:
        build(args, Path(folder))
