"""Build a signed, self-contained APK from the shared runtime (Python 3.12+)."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent
APP = 'com.cncfeso.selfstudyquiz'
VERSION = json.loads((ROOT.parent / 'quiz-site/package.json').read_text('utf8'))['version']
from rust_engine import TARGETS, build as build_engine
sys.path.insert(0, str(ROOT.parent / 'tools'))
from pdfium import fetch
LIBS = TARGETS
EXE = '.exe' if os.name == 'nt' else ''
SDK = Path(os.environ['ANDROID_HOME'])
JDK = Path(os.environ['JAVA_HOME'])
TOOLS = SDK / 'build-tools/36.0.0'
ANDROID = SDK / 'platforms/android-36/android.jar'
NDK = Path(os.environ['ANDROID_NDK_HOME'])
JAVA = JDK / 'bin' / ('java' + EXE)


def run(*args):
    subprocess.run([str(a) for a in args], check=True)


def sha256(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def runtime_zip(runtime, work):
    for name in ('quiz.wasm', 'index.html', 'LICENSE-core-js.txt', 'pdf-cmaps/UniGB-UCS2-H.bcmap'):
        if not (runtime / name).is_file():
            raise ValueError('Missing ' + name)
    out = work / 'runtime.zip'
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=7) as z:
        for path in sorted(runtime.rglob('*')):
            name = path.relative_to(runtime)
            if path.is_symlink() or {'.private', '.env', '.qa', 'data'} & set(name.parts):
                raise ValueError('Invalid file ' + str(name))
            if not path.is_file():
                continue
            if path.suffix.lower() not in {'.wasm','.bcmap','.html','.txt','.svg','.js','.css','.png','.ico'}:
                raise ValueError('Unexpected file ' + str(name))
            z.write(path, 'dist/' + name.as_posix())
    return out


def native(abi, apk):
    engine = build_engine(abi)
    pdfium = fetch(TARGETS[abi][2])
    if 'assets/notices/pdfium/LICENSE' not in apk.namelist():
        apk.write(pdfium / 'LICENSE', 'assets/notices/pdfium/LICENSE')
        for path in sorted((pdfium / 'licenses').rglob('*')):
            if path.is_file():
                apk.write(path, 'assets/notices/pdfium/' + path.relative_to(pdfium).as_posix())
    apk.write(engine, 'lib/' + abi + '/libquiz.so')
    apk.write(pdfium / 'lib/libpdfium.so', 'lib/' + abi + '/libpdfium.so')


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
        apk.write(ROOT.parent / 'THIRD_PARTY_NOTICES.md', 'assets/notices/THIRD_PARTY_NOTICES.md')
        for abi in (args.abi or LIBS.keys()):
            print('Building', abi, flush=True)
            native(abi, apk)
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
    for name in ('out','keystore'):
        parser.add_argument('--' + name, required=True, type=Path)
    parser.add_argument('--runtime', default=ROOT.parent / 'quiz-site/dist-android', type=Path)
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
