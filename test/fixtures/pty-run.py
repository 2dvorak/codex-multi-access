#!/usr/bin/env python3
"""Synthetic PTY for the fake CLI tests only; no user terminal or account."""
import errno
import fcntl
import os
import pty
import select
import signal
import subprocess
import sys
import termios
import time

master, slave = pty.openpty()


def session():
    os.setsid()
    fcntl.ioctl(0, termios.TIOCSCTTY, 0)


child = subprocess.Popen(sys.argv[1:], stdin=slave, stdout=slave, stderr=slave, preexec_fn=session)
os.close(slave)
try:
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        if select.select([master], [], [], 0.05)[0]:
            try:
                data = os.read(master, 65536)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                break
            if not data:
                break
            sys.stdout.buffer.write(data)
            sys.stdout.buffer.flush()
        elif child.poll() is not None:
            break
    if child.poll() is None:
        child.wait(timeout=0.5)
    sys.exit(child.returncode if child.returncode >= 0 else 128 - child.returncode)
finally:
    if child.poll() is None:
        # Only the new isolated test process group created above.
        os.killpg(child.pid, signal.SIGKILL)
        child.wait()
    os.close(master)
