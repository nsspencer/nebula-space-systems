"""Single-run Windows memory guard for Nebula Space Systems GUI regressions.

A named Job limits the combined private commit of the Node process and
its descendants. Shared driver and GPU allocations can fall outside a job.
Do not use to justify stress testing a machine with stability problems.
"""
import argparse
import ctypes as c
from ctypes import wintypes as w
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
MIB = 1024**2
LIMIT = 2048 * MIB
FLOOR = 6144 * MIB
TIMEOUT = 180
SMALL_TESTS = {'self-test':'graphics-memory', 'paths-unit':'graphics-paths',
               'display-unit':'window-display', 'manager-unit':'graphics-manager',
               'attitude-unit':'attitude-orekit','antenna-unit':'rf-antenna',
               'object-unit':'object-edits','map-unit':'world-map',
               'explore-unit':'studio-explore','cohesion-unit':'cohesion',
               'study-outputs-unit':'study-outputs','published-unit':'published-quantities',
               'workspace-unit':'studio-workspace','recipe-unit':'analysis-recipe',
               'script-unit':'script-program','raster-unit':'cohesion-raster',
               'architecture-unit':'architecture','desk-unit':'studio-architecture',
               'controls-unit':'workspace-controls','timeline-unit':'timeline',
               'cohesion-evidence-unit':'cohesion-evidence',
               'export-unit':'studio-export','report-export-unit':'studio-report-export',
               'views-plot-unit':'studio-views-plot','links-unit':'studio-links',
               'specialist-unit':'specialist-registry','properties-unit':'property-edits',
               'catalog-unit':'command-catalog','automation-unit':'automation-catalog'}
JOB_NAME = r"Local\OrbitalFieldGraphicsCheck"
SIZE_T = c.c_size_t


class Memory(c.Structure):
    _fields_ = [('length',w.DWORD),('load',w.DWORD)] + [
        (name,c.c_ulonglong) for name in
        'total available commit headroom virtual free extended'.split()]


class Basic(c.Structure):
    _fields_ = [('processTime',c.c_int64),('jobTime',c.c_int64),('flags',w.DWORD),
                ('minSet',SIZE_T),('maxSet',SIZE_T),('maxProcesses',w.DWORD),
                ('affinity',SIZE_T),('priority',w.DWORD),('scheduling',w.DWORD)]


class Limits(c.Structure):
    _fields_ = [('basic',Basic),('io',c.c_uint64*6),('processLimit',SIZE_T),
                ('jobLimit',SIZE_T),('peakProcess',SIZE_T),('peakJob',SIZE_T)]


def check(ok):
    if not ok:
        raise c.WinError(c.get_last_error())
    return ok


def stable_headroom(remaining, floor, seconds, clock=time.monotonic, sleep=time.sleep):
    """Defer one service start. A single low reading restarts the quiet interval."""
    since = None
    while True:
        now = clock()
        if remaining() < floor:
            since = None
        elif since is None:
            since = now
        elif now - since >= seconds:
            return
        sleep(10)


def run(test, wait_for_memory=False):
    service = test == 'serve-home'
    headless = test == 'sdk-headless'
    limit = 768 * MIB if service else 256 * MIB if test in SMALL_TESTS else LIMIT
    if sys.platform != 'win32':
        sys.exit('This guard requires Windows Job Objects.')
    kernel = c.WinDLL('kernel32', use_last_error=True)

    def api(name, result, *args):
        fn = getattr(kernel,name)
        fn.restype = result
        fn.argtypes = list(args)
        return fn

    memory = api('GlobalMemoryStatusEx',w.BOOL,c.POINTER(Memory))
    create = api('CreateJobObjectW',w.HANDLE,c.c_void_p,w.LPCWSTR)
    close = api('CloseHandle',w.BOOL,w.HANDLE)
    configure = api('SetInformationJobObject',w.BOOL,w.HANDLE,c.c_int,c.POINTER(Limits),w.DWORD)
    attach = api('AssignProcessToJobObject',w.BOOL,w.HANDLE,w.HANDLE)
    query = api('QueryInformationJobObject',w.BOOL,w.HANDLE,c.c_int,c.POINTER(Limits),w.DWORD,c.c_void_p)

    def remaining():
        m = Memory()
        m.length = c.sizeof(m)
        check(memory(c.byref(m)))
        return min(m.available,m.headroom)

    if wait_for_memory and not service:
        sys.exit('Deferred startup is only supported for the home server.')
    if not wait_for_memory and remaining() < FLOOR + limit:
        sys.exit('Insufficient free physical or commit memory. No process started.')
    node = shutil.which('node')
    if not node:
        sys.exit('Node was not found.')
    c.set_last_error(0)
    job = check(create(None,JOB_NAME+'Server' if service else JOB_NAME))
    exists = c.get_last_error()==183
    proc = None
    try:
        if exists:
            sys.exit('Another instance of this guarded job is active.')
        if wait_for_memory:
            print('Waiting for at least 8192 MiB free physical and commit memory for 120 seconds. One start only.', flush=True)
            stable_headroom(remaining, 8192 * MIB, 120)
            print('Memory reserve restored. Starting the guarded home service.', flush=True)
        limits = Limits()
        limits.basic.flags = 0x2000 | 0x200  # kill on close and job memory
        limits.jobLimit = limit
        check(configure(job,9,c.byref(limits),c.sizeof(limits)))
        # The gate prevents child creation until assignment succeeds.
        script = """import subprocess,sys
if sys.stdin.buffer.read(1)!=b'1':
    sys.exit(1)
sys.exit(subprocess.call(sys.argv[1:],stdin=subprocess.DEVNULL))
"""
        filename = SMALL_TESTS[test]+'.test.mjs' if test in SMALL_TESTS else test+'.browser.mjs'
        # Browser workflows also host the catalog server. Give its JS heap
        # the same startup room as serve-home, within the unchanged job limit.
        heap = 128 if test in SMALL_TESTS else 192
        cmd = [sys.executable,'-I','-B','-c',script,node,f'--max-old-space-size={heap}',
               '--max-semi-space-size=2',str(ROOT/'tests'/filename)]
        if service:
            address = (ROOT/'lan.local.txt').read_text(encoding='utf-8').strip()
            cmd = [sys.executable,'-I','-B','-c',script,node,'--max-old-space-size=192',
                   '--max-semi-space-size=4',str(ROOT/'server.mjs'),'--lan',address]
        # MCP owns stdin and stdout. In this mode only, pass a duplicate of
        # the client's input through the launch gate. The guard still holds
        # the gate shut until job membership has been established.
        options = {}
        if headless:
            import msvcrt
            incoming = os.dup(sys.stdin.fileno())
            handle = msvcrt.get_osfhandle(incoming)
            os.set_handle_inheritable(handle, True)
            startup = subprocess.STARTUPINFO()
            startup.lpAttributeList = {'handle_list': [handle]}
            options['startupinfo'] = startup
            gate = """import msvcrt,os,subprocess,sys
if sys.stdin.buffer.read(1)!=b'1':
    sys.exit(1)
with os.fdopen(msvcrt.open_osfhandle(int(sys.argv[1]),os.O_RDONLY|os.O_BINARY),'rb') as stream:
    sys.exit(subprocess.call(sys.argv[2:],stdin=stream))
"""
            cmd = [sys.executable,'-I','-B','-c',gate,str(handle),node,'--max-old-space-size=192',
                   '--max-semi-space-size=2',str(ROOT/'sdk'/'headless.mjs')]
        try:
            proc = subprocess.Popen(cmd,cwd=ROOT,stdin=subprocess.PIPE,
                                    env={**os.environ,'ORBITAL_GUARDED_TEST':test},**options)
        finally:
            if headless:
                os.close(incoming)
        check(attach(job,int(proc._handle)))
        proc.stdin.write(b'1')
        proc.stdin.close()
        start = time.monotonic()
        while proc.poll() is None:
            check(query(job,9,c.byref(limits),c.sizeof(limits),None))
            free = remaining()
            if free<FLOOR or limits.peakJob>limit*.80:
                reason = 'system reserve' if free<FLOOR else 'job peak'
                sys.exit('Stopping the managed process tree to conserve memory. '
                         f'Trigger: {reason}. Reserve {free/MIB:.1f} MiB. '
                         f'Peak private job memory {limits.peakJob/MIB:.1f} MiB.')
            if not (service or headless) and time.monotonic()-start>TIMEOUT:
                sys.exit('Stopping the test tree after the watchdog timeout.')
            time.sleep(3 if service else .25)
        check(query(job,9,c.byref(limits),c.sizeof(limits),None))
        print('Peak private job memory %.1f MiB'%(limits.peakJob/MIB),file=sys.stderr if headless else sys.stdout)
        return proc.returncode
    finally:
        if proc is not None and not proc.stdin.closed:
            proc.stdin.close()
        close(job)
        if proc is not None:
            proc.wait(timeout=5)


if __name__=='__main__':
    tests = sorted(p.name.removesuffix('.browser.mjs') for p in (ROOT/'tests').glob('*.browser.mjs'))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('test',choices=[*SMALL_TESTS,'serve-home','sdk-headless',*tests])
    parser.add_argument('--wait-for-memory', action='store_true',
                        help='Wait for stable memory headroom before a single guarded home server start.')
    args = parser.parse_args()
    sys.exit(run(args.test, args.wait_for_memory))
