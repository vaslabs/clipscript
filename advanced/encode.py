"""Runs ffmpeg while feeding it every caption at once."""
import os
import threading

from advanced.layers import Layer
from pipeline.media import encode


def _feed(layer, descriptor, failures):
    try:
        with open(descriptor, "wb") as pipe:
            for frame in layer.frames():
                pipe.write(frame)
    except BrokenPipeError:
        pass  # ffmpeg has what it needs, or stopped; its exit status says which
    except Exception as error:
        failures.append(error)


def encode_with_layers(args, output):
    """Like media.encode, but `args` may contain Layers in place of file names.

    ffmpeg decides which caption it wants to read next, so each has its own pipe
    and thread; one thread for all of them could wait on the wrong one forever.
    """
    ready, readers, threads, failures = [], [], [], []
    try:
        for arg in args:
            if isinstance(arg, Layer):
                reader, writer = os.pipe()
                readers.append(reader)
                threads.append(threading.Thread(
                    target=_feed, args=(arg, writer, failures), daemon=True))
                threads[-1].start()
                arg = f"pipe:{reader}"
            ready.append(arg)
        encode(ready, output, pass_fds=readers)
    finally:
        # Once nobody can read, threads that are still writing stop.
        for reader in readers:
            os.close(reader)
        for thread in threads:
            thread.join()
    if failures:
        raise failures[0]
