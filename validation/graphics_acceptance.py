"""Check saved graphics evidence. No browser, GPU, simulation or benchmark runs."""
import argparse
import hashlib
import http.client
from pathlib import Path
import re
import struct
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / 'output/Graphics-manager'
UNITS = ('map-unit','paths-unit','self-test','manager-unit','display-unit',
         'attitude-unit','antenna-unit','object-unit')


def require(test, message):
    if not test:
        raise ValueError(str(message))


def check_evidence():
    count = 0
    for suite in UNITS:
        log = (REPORT / f'verified-{suite}.log').read_text(encoding='utf-8-sig')
        stats = dict(re.findall(r'^# (\w+) (\d+)$', log, re.M))
        require('not ok ' not in log and all(stats[k]=='0' for k in
                ('fail','cancelled','skipped','todo')), suite)
        require(int(stats['tests']) and stats['tests']==stats['pass'], suite)
        require('Peak private job memory' in log, suite)
        count += int(stats['pass'])
        print(suite, stats['pass'])
    print('Recorded unit passes', count)
    ledger = REPORT / 'ACCEPTANCE.md'
    files = set()
    for href in re.findall(r'\]\(([^)]+)\)',ledger.read_text(encoding='utf-8')):
        if href.startswith(('https://','http://','#')):
            continue
        path = (ledger.parent / unquote(href.split('#')[0])).resolve()
        require(path.is_relative_to(ROOT) and path.is_file() and path.stat().st_size, href)
        files.add(path)
    require(files,'Empty ledger')
    for path in sorted(files):
        if path.suffix=='.log':
            log=path.read_text(encoding='utf-8-sig')
            require(not re.search(r'^(Stopping the managed|not ok |AssertionError|Error:|TimeoutError)',log,re.M),path)
            if path.name.startswith(('graphics-', 'close-graphics-')):
                require(re.search(r'Peak private job memory [\d.]+ MiB\s*\Z',log),path)
        elif path.suffix in ('.webm','.png'):
            with path.open('rb') as media:
                header=media.read(24)
            if path.suffix=='.png':
                require(header.startswith(b'\x89PNG\r\n\x1a\n') and min(struct.unpack('>II',header[16:]))>0,path)
            else:
                require(header.startswith(b'\x1a\x45\xdf\xa3'),path)
    print('Distinct local ledger references checked',len(files))
    print('Recorded evidence only. No GUI or hardware reruns.')


def service():
    # Only static source files, no tile or live provider requests. One socket at a time.
    names = ['index.html','orbit.css','workspace.css','style.css','studio.css','studio-desk.css']
    names += [s+'.mjs' for s in (
        'app astro display flight workspace-markers workspace-model workspace-ui workspace-view '
        'studio studio-manager studio-camera studio-views studio-settings studio-scene studio-workspace '
        'studio-devices studio-desk studio-frames studio-layout studio-properties studio-registry '
        'lab-engine lab-worker command-catalog components component-math instrument-math gimbal '
        'worker sky-gpu sky-packet map-surface world-map mission-sequence vehicles trajectory').split()]
    names += sorted(p.name for p in (ROOT/'public').glob('orbit-*.mjs'))
    names += ['script-editor.css','studio-engineering.css']
    names += [s+'.mjs' for s in (
        'component-catalog design engineering pnt radiation region-map rf-antenna-editor '
        'rf-equipment-editor rf-studio script-editor script-program studio-actions studio-browser '
        'studio-chains studio-chart studio-documents studio-explore studio-fields studio-guide '
        'studio-inspect studio-plot studio-study studio-timeline vehicle-systems workspace-results').split()]
    lan = ROOT / 'lan.local.txt'
    hosts = ['127.0.0.1']
    if lan.is_file():
        hosts.append(lan.read_text(encoding='utf-8').strip())
    for host in hosts:
        conn=http.client.HTTPConnection(host,4173,timeout=6)
        try:
            for name in names:
                path=ROOT/'public'/name
                with path.open('rb') as f:
                    expected=hashlib.file_digest(f,'sha256').digest()
                conn.request('GET','/' if name=='index.html' else '/'+name)
                response=conn.getresponse()
                require(response.status==200, (host,name,response.status))
                actual=hashlib.sha256()
                while chunk:=response.read(65536):
                    actual.update(chunk)
                require(actual.digest()==expected,(host,name,'SHA-256 mismatch'))
            print(f'http://{host}:4173/   {len(names)} static files matched installed SHA-256 values')
        finally:
            conn.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--service',action='store_true',help='only verify the two installed HTTP endpoints')
    if parser.parse_args().service:
        service()
    else:
        check_evidence()
