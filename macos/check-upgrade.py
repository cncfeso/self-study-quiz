"""Exercise both installed engines against the same temporary profile in CI."""
from contextlib import contextmanager
from pathlib import Path
import json
import os
import subprocess
import sys
import time
import urllib.request


@contextmanager
def service(command, runtime, data, pdfium):
    env = dict(os.environ, QUIZ_DATA_DIR=str(data), QUIZ_PORT='0', QUIZ_NATIVE='1',
               QUIZ_DESKTOP='1', QUIZ_PDFIUM=str(pdfium), NODE_ENV='production')
    ready = data / '.private/native.json'
    ready.unlink(missing_ok=True)
    with subprocess.Popen(command, cwd=runtime, env=env, stdin=subprocess.PIPE) as child:
        try:
            for _ in range(240):
                if ready.is_file() or child.poll() is not None:
                    break
                time.sleep(0.1)
            if not ready.is_file():
                raise RuntimeError('Installed engine did not start')
            device = json.loads(ready.read_bytes())
            address = 'http://127.0.0.1:' + str(device['port']) + '/api/v1'
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

            def api(path, method='GET', body=None):
                headers = {'X-Quiz-Request': '1', 'Cookie': 'quiz_device=' + device['key']}
                payload = None
                if body is not None:
                    headers['Content-Type'] = 'application/json'
                    payload = json.dumps(body).encode()
                request = urllib.request.Request(address + path, payload, headers, method=method)
                with opener.open(request, timeout=10) as result:
                    return json.load(result)

            yield api
        finally:
            if child.poll() is None:
                try:
                    child.communicate(b'quiz:shutdown\n', timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()
            assert child.returncode == 0, child.returncode


def seed(api, snapshot):
    assert api('/me')['user']['localOnly']
    bank = api('/banks', 'POST', {'name': '升级测试 · 时间换算'})
    questions = []
    for i, stem in enumerate(['一天有 24 小时。', '一小时有 60 分钟。']):
        q = api('/banks/' + bank['id'] + '/questions', 'POST', {
            'type': 'judge', 'chapter': '时间', 'stem': stem,
            'answer': ['true'], 'options': [], 'order': i + 1,
        })
        questions.append(q['id'])
    pid = api('/practices', 'POST', {'random': False, 'count': 2, 'feedback': 'each'})
    path = '/practices/' + pid
    first, second = [q['id'] for q in api(path)['questions']]
    assert set(questions) == {first, second}
    for q in [first, second]:
        api(path + '/draft', 'PUT', {'questionId': q, 'revision': 7, 'marked': True,
                                     'selected': ['false' if q == first else 'true']})
    result = api(path + '/submit', 'POST', {'questionId': first})
    assert not result['results'][first]['correct']
    note = '/questions/' + first + '/personal'
    api(note, 'PUT', {'favorite': True, 'note': '复习换算', 'reason': '概念混淆'})
    api('/me', 'PUT', {'dailyGoal': 37})
    api('/admin/backups', 'POST')
    paths = ['/me', '/banks', path, note, '/admin/backups']
    snapshot.write_text(json.dumps({
        'path': path, 'second': second, 'expected': {p: api(p) for p in paths},
    }), encoding='utf8')
    print('2.1.0 seeded a bank, graded question, marked draft, note, goal and backup')


def verify(api, snapshot):
    old = json.loads(snapshot.read_bytes())
    for path, expected in old['expected'].items():
        assert api(path) == expected, 'Changed after upgrade: ' + path
    question = old['second']
    path = old['path']
    assert api(path)['drafts'][question]['marked']
    assert api('/reviews')[0]['wrongCount'] == 1
    result = api(path + '/submit', 'POST', {'finish': True})
    assert result['status'] == 'completed' and result['results'][question]['correct']
    assert api('/stats')['learned'] == 2
    print('Rust upgrade OK: preserved v2.1.0 data and finished the existing practice')


if __name__ == '__main__':
    if os.getenv('GITHUB_ACTIONS') != 'true' or sys.platform != 'darwin':
        sys.exit('Run this installation check on disposable macOS CI runners only.')
    check = {'seed': seed, 'verify': verify}[sys.argv[1]]
    folder = Path(os.environ['RUNNER_TEMP']) / 'quiz-upgrade'
    folder.mkdir(exist_ok=True)
    app = Path('/Applications/自主刷题.app/Contents')
    if check is seed:
        previous = folder.parent / 'quiz-previous'
        (app,) = previous.rglob('自主刷题.app/Contents')
        assert app.resolve().is_relative_to(previous.resolve())
    runtime = app / 'Resources/runtime'
    legacy = app / 'Helpers/quiz-node'
    if check is seed:
        command = [legacy, runtime / 'server/index.mjs']
    else:
        assert not legacy.exists() and not (runtime / 'node_modules').exists()
        command = [app / 'Helpers/quiz-engine']
    with service(command, runtime, folder / 'data', app / 'Frameworks/libpdfium.dylib') as client:
        check(client, folder / 'snapshot.json')
