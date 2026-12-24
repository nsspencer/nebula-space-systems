"""Synchronous, dependency-free local client for Nebula Space Systems."""
from __future__ import annotations

import base64
from dataclasses import dataclass, field
import hashlib
import json
import os
from pathlib import Path
import subprocess
import threading
import time
from typing import Any, BinaryIO, Callable, Iterator

__all__ = ["Session", "Preview", "CustomPreview", "NebulaError"]


class NebulaError(RuntimeError):
    """Structured Studio/MCP failure. Inspect detail for path and recovery hint."""

    def __init__(self, detail: dict, revision: str | None = None):
        self.detail = detail
        self.revision = revision
        self.code = detail.get("code", "FAILED")
        self.path = detail.get("path")
        self.hint = detail.get("hint")
        super().__init__(detail.get("message", str(self.code)))


@dataclass(frozen=True)
class Preview:
    review: dict
    _session: Session
    _document: str = field(repr=False)
    _revision: str

    def commit(self, *, request_key: str | None = None) -> dict:
        """Commit exactly the reviewed inputs against their original revision."""
        return self._session.call("of_commands", mode="commit", document=json.loads(self._document),
                                  revision=self._revision, request_key=request_key)


@dataclass(frozen=True)
class CustomPreview:
    """The exact scientific edit submitted for review, including the original revision."""
    review: dict
    _session: Session
    _payload: str = field(repr=False)

    def commit(self, *, request_key: str | None = None) -> dict:
        return self._session.call("of_custom", **json.loads(self._payload), commit=True, request_key=request_key)


def _job_id(job: str | dict) -> str:
    return job if isinstance(job, str) else job["id"]


def _provided(**fields: Any) -> dict:
    """Keep zero, false and empty values available to the Studio validator."""
    return {key: value for key, value in fields.items() if value is not None}


def _reference(ref: str | dict, *, other: bool = False) -> dict:
    if isinstance(ref, str):
        return {"otherRunId" if other else "runId": ref}
    if isinstance(ref, dict) and set(ref) == {"id"}:
        return {"otherId" if other else "id": ref["id"]}
    raise ValueError("Choose a retained run ID or a dataset reference with only an id field")


class Session:
    """One isolated MCP workspace. Use as a context manager to release the child."""

    def __init__(self, *, headless: bool = False, grants: tuple[str, ...] | None = None,
                 origin: str | None = None, root: str | Path | None = None,
                 bridge: str | Path | None = None, node: str = "node"):
        repo = Path(root or os.environ.get("NEBULA_HOME") or Path(__file__).resolve().parents[2])
        if headless:
            if bridge or origin:
                raise ValueError("Headless mode runs only the private local Studio")
            path = repo / "sdk" / "headless.mjs"
            args = ["--grants", ",".join(grants if grants is not None else ("read",))]
        else:
            if grants is not None:
                raise ValueError("Choose interactive grants in Studio")
            path = Path(bridge) if bridge else repo / "bridge.mjs"
            args = ["--origin", origin or "https://www.nebulaspacesystems.com", "--port", "0"]
        if not path.is_file():
            raise FileNotFoundError("Set root or NEBULA_HOME to a checkout or supply the bridge path")
        self._child = subprocess.Popen([node, str(path.resolve()), *args], stdin=subprocess.PIPE,
                                       stdout=subprocess.PIPE, text=True, encoding="utf-8",
                                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self._lock = threading.RLock()
        self._seq = 0
        self._closed = False
        try:
            self.info = self._rpc("initialize", {"protocolVersion": "2025-11-25", "capabilities": {},
                                                 "clientInfo": {"name": "nebula-python", "version": "1.0.0"}})
            self._send({"method": "notifications/initialized"})
        except BaseException:
            self.close()
            raise

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    def close(self):
        if self._closed:
            return
        self._closed = True
        try:
            self._child.stdin.close()
        except BrokenPipeError:
            pass
        try:
            self._child.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self._child.terminate()
            self._child.wait(timeout=5)
        finally:
            self._child.stdout.close()

    def _send(self, message: dict):
        if self._closed:
            raise RuntimeError("MCP session closed")
        line = json.dumps({"jsonrpc": "2.0", **message}, allow_nan=False, separators=(",", ":"))
        self._child.stdin.write(line + "\n")
        self._child.stdin.flush()

    def _rpc(self, method: str, params: dict | None = None, *,
             progress: Callable[[dict], None] | None = None,
             request_key: str | None = None) -> dict:
        with self._lock:
            self._seq += 1
            seq = self._seq
            params = dict(params or {})
            if request_key is not None:
                params["_meta"] = {"com.nebulaspacesystems/requestKey": request_key}
            if progress:
                params.setdefault("_meta", {})["progressToken"] = seq
            self._send({"id": seq, "method": method, "params": params})
            try:
                for line in self._child.stdout:
                    msg = json.loads(line)
                    if (progress and msg.get("method") == "notifications/progress"
                            and msg["params"]["progressToken"] == seq):
                        progress(msg["params"])
                    if msg.get("id") != seq:
                        continue
                    if "error" in msg:
                        raise NebulaError(msg["error"])
                    return msg["result"]
            except KeyboardInterrupt:
                self._send({"method": "notifications/cancelled", "params": {"requestId": seq}})
                raise
            raise ConnectionError("MCP process exited. Check the bridge and local browser diagnostics.")

    def tools(self) -> list[dict]:
        return self._rpc("tools/list")["tools"]

    def resources(self) -> list[dict]:
        return self._rpc("resources/list")["resources"]

    def resource(self, uri: str) -> list[dict]:
        return self._rpc("resources/read", {"uri": uri})["contents"]

    def call(self, name: str, /, *, request_key: str | None = None,
             progress: Callable[[dict], None] | None = None, **arguments: Any) -> dict:
        """Execute any advertised tool, preserving the response revision and data."""
        result = self._rpc("tools/call", {"name": name, "arguments": arguments},
                           progress=progress, request_key=request_key)
        reply = result.get("structuredContent")
        if reply is None:
            reply = json.loads(result["content"][0]["text"])
        if result.get("isError") or reply.get("ok") is False:
            raise NebulaError(reply.get("error", reply), reply.get("revision"))
        return reply

    def pairing(self) -> dict:
        """Keep port and one-time code private. Do not include them in logs."""
        return self.call("orbital_pairing")

    def wait_connected(self, timeout: float = 300) -> dict:
        stop = time.monotonic() + timeout
        while not self.pairing()["paired"]:
            if time.monotonic() >= stop:
                raise TimeoutError("Pair using a fresh code from pairing()")
            time.sleep(0.4)
        return self.status()

    def status(self) -> dict:
        return self.call("of_status")

    def preview(self, document: dict, revision: str | None = None) -> Preview:
        frozen = json.dumps(document, allow_nan=False)
        base = revision if revision is not None else self.status()["revision"]
        review = self.call("of_commands", mode="preview", revision=base, document=json.loads(frozen))
        return Preview(review, self, frozen, base)

    def run(self, request: dict, **options: Any) -> dict:
        return self.call("of_run", request=request, **options)["data"]

    def custom(self, mode: str, **arguments: Any) -> dict:
        """Call of_custom with a named mode. Returns the revision and data envelope."""
        return self.call("of_custom", mode=mode, **arguments)

    def _read_custom(self, mode: str, key: str, **arguments: Any) -> dict:
        reply = self.custom(mode, **_provided(**arguments))
        data = reply.get("data", {})
        if data.get("mode") != mode or key not in data:
            raise NebulaError({"code": "INVALID_RESPONSE", "message": f"Missing {key} in {mode} response."},
                              reply.get("revision"))
        return reply

    def custom_graph(self, focus: str | None = None) -> dict:
        """Inspect the dependency graph and stale paths, optionally from one node."""
        return self._read_custom("graph", "graph", focus=focus)

    def custom_storage(self) -> dict:
        """Inspect the local cache and available study checkpoints."""
        return self._read_custom("storage", "storage")

    def estimate_custom(self, analysis_id: str, *, parameters: dict | None = None, study: dict | None = None,
                        use_default_study: bool | None = None, limits: dict | None = None,
                        revision: str | None = None) -> dict:
        """Estimate a saved analysis in Studio without starting a job."""
        return self._read_custom("estimate", "estimate", id=analysis_id, parameters=parameters, study=study,
                                 useDefaultStudy=use_default_study, limits=limits, revision=revision)

    def plan_custom(self, analysis_id: str, *, edits: list[dict] | None = None, parameters: dict | None = None,
                    study: dict | None = None, use_default_study: bool | None = None,
                    limits: dict | None = None, revision: str | None = None) -> dict:
        """Inspect an optional edit sequence and its analysis impact without committing or executing."""
        return self._read_custom("plan", "plan", id=analysis_id, edits=edits, parameters=parameters,
                                 study=study, useDefaultStudy=use_default_study, limits=limits, revision=revision)

    def summarize_custom(self, ref: str | dict, *, output: str | None = None, columns: list[str] | None = None,
                         limits: dict | None = None, revision: str | None = None) -> dict:
        """Summarize a retained run ID or a captured dataset reference such as {'id': 'baseline'}."""
        return self._read_custom("summary", "summary", **_reference(ref), output=output, columns=columns,
                                 limits=limits, revision=revision)

    def compare_custom(self, ref: str | dict, other: str | dict, *, output: str | None = None,
                       other_output: str | None = None, columns: list[str] | None = None,
                       limits: dict | None = None, revision: str | None = None) -> dict:
        """Compare two retained runs, two captured datasets or one of each in Studio."""
        return self._read_custom("compare", "comparison", **_reference(ref), **_reference(other, other=True),
                                 output=output, otherOutput=other_output, columns=columns,
                                 limits=limits, revision=revision)

    def preview_batch(self, edits: list[dict], revision: str | None = None, *,
                      request_key: str | None = None) -> CustomPreview:
        """Review one atomic sequence. Commit reuses this exact sequence and revision."""
        return self.preview_custom("batch", edits=edits, revision=revision, request_key=request_key)

    def preview_patch(self, analysis_id: str, changes: list[dict], revision: str | None = None, *,
                      request_key: str | None = None) -> CustomPreview:
        """Review changes to one saved analysis definition."""
        return self.preview_custom("patch", id=analysis_id, changes=changes, revision=revision, request_key=request_key)

    def preview_custom(self, mode: str, *, request_key: str | None = None,
                       progress: Callable[[dict], None] | None = None, **arguments: Any) -> CustomPreview:
        """Keep a private copy of a scientific edit and its original revision for review and commit."""
        if mode not in {"capture", "define", "retain", "style", "remove", "reclaim", "link", "detach",
                        "purge", "patch", "batch"} or "commit" in arguments:
            raise ValueError("Choose a custom edit without a commit flag")
        if arguments.get("revision") is None:
            arguments["revision"] = self.status()["revision"]
        frozen = json.dumps(dict(mode=mode, **arguments), allow_nan=False)
        review = self.custom(**json.loads(frozen), request_key=request_key, progress=progress)
        return CustomPreview(review, self, frozen)

    def custom_job(self, mode: str, **arguments: Any) -> dict:
        """Run, open, refresh or resume. Follow the handle with wait(), pages() or dataframe()."""
        if mode not in {"run", "open", "refresh", "resume"} or "commit" in arguments:
            raise ValueError("A custom job must use run, open, refresh or resume without commit")
        return self.custom(mode, **arguments)["data"]

    def refresh_custom(self, link_id: str, *, revision: str | None = None, limits: dict | None = None,
                       request_key: str | None = None) -> dict:
        """Start refreshing the producer of a live Workbench link."""
        return self.custom_job("refresh", id=link_id, **_provided(revision=revision, limits=limits, request_key=request_key))

    def resume_custom(self, checkpoint_id: str, *, revision: str | None = None, limits: dict | None = None,
                      request_key: str | None = None) -> dict:
        """Resume a local checkpoint. Python still requires a fresh operator decision."""
        return self.custom_job("resume", id=checkpoint_id, **_provided(revision=revision, limits=limits, request_key=request_key))

    def wait(self, job: str | dict, *, timeout: float | None = None,
             progress: Callable[[dict], None] | None = None) -> dict:
        """Wait for completion or pause. Interrupting this wait leaves the job active."""
        end = time.monotonic() + timeout if timeout is not None else None
        use_wait = any(t["name"] == "of_wait" for t in self.tools())
        while True:
            left = max(0, end - time.monotonic()) if end is not None else 10
            if use_wait:
                task = self.call("of_wait", job=_job_id(job), timeoutMs=int(1000 * min(10, left)),
                                 progress=progress)["data"]
            else:
                task = self.call("of_job", job=_job_id(job))["data"]
                if progress:
                    progress(task)
            if task["state"] in ("complete", "paused"):
                return task
            if task["state"] not in ("running", "queued"):
                raise NebulaError(task.get("error") or {"code": task["state"]}, task.get("revision"))
            if end is not None and time.monotonic() >= end:
                raise TimeoutError("Job still running. Inspect or cancel via of_job.")
            if not use_wait:
                time.sleep(min(left, 0.4))

    def pages(self, job: str | dict, count: int = 250) -> Iterator[dict]:
        offset = 0
        while True:
            page = self.call("of_results", job=_job_id(job), count=count, offset=offset)["data"]
            yield page
            if page["next"] is None:
                return
            if page["next"] <= offset:
                raise ValueError("Invalid results offset")
            offset = page["next"]

    def rows(self, job: str | dict, count: int = 250) -> Iterator[Any]:
        for page in self.pages(job, count):
            yield from page["rows"]

    def dataframe(self, job: str | dict, count: int = 250):
        """Materialize a table with stable column IDs and sparse cell flags."""
        import pandas as pd
        pages = self.pages(job, count)
        first = next(pages)
        fields = first.get("summary", {}).get("table", {}).get("columns", [])
        columns = [field["id"] for field in fields]
        quality = {}

        def records():
            from itertools import chain
            for page in chain((first,), pages):
                for i, flags in enumerate(page.get("quality", [])):
                    if flags:
                        quality[page["offset"] + i] = flags
                for row in page["rows"]:
                    if columns and isinstance(row, list):
                        if len(row) != len(columns):
                            raise ValueError("Column count differs from result metadata")
                        yield dict(zip(columns, row))
                    else:
                        yield row

        frame = pd.DataFrame.from_records(records()) if first["rows"] else pd.DataFrame(columns=columns)
        frame.attrs["nebula"] = {k: first[k] for k in ("job", "summary", "scenario") if k in first}
        frame.attrs["nebula"]["quality"] = quality
        return frame

    def upload(self, kind: str, source: BinaryIO) -> dict:
        """Verify a seekable binary source starting at the current offset."""
        start = source.tell()
        digest = hashlib.sha256()
        while chunk := source.read(262144):
            digest.update(chunk)
        size = source.tell() - start
        source.seek(start)
        state = self.call("of_transfer", action="begin", kind=kind, bytes=size,
                          sha256=digest.hexdigest())["data"]
        transfer = state["transfer"]
        sent = 0
        try:
            while sent < size:
                n = state["chunkBytes"]
                if not 0 < n <= 262144:
                    raise ValueError("Invalid transfer chunk size")
                chunk = source.read(min(n, size - sent))
                if not chunk:
                    raise ValueError("Interrupted upload")
                state = self.call("of_transfer", action="append", transfer=transfer, offset=sent,
                                  base64=base64.b64encode(chunk).decode("ascii"))["data"]
                sent += len(chunk)
                if state["offset"] != sent:
                    raise ValueError("Unexpected upload offset")
            result = self.call("of_transfer", action="finish", transfer=transfer)["data"]
            if result["sha256"] != digest.hexdigest() or not result["ready"] or result["offset"] != size:
                raise ValueError("Upload verification failed")
            return result
        except BaseException:
            self.call("of_transfer", action="drop", transfer=transfer)
            raise

    def download(self, descriptor: dict, sink: BinaryIO) -> int:
        """Write to a staging sink. Use it only after the final digest check succeeds."""
        transfer, size = descriptor["transfer"], descriptor["bytes"]
        if descriptor["direction"] != "download" or size < 0:
            raise ValueError("Expected a download descriptor")
        digest = hashlib.sha256()
        offset = 0
        while offset < size:
            part = self.call("of_transfer", action="read", transfer=transfer, offset=offset)["data"]
            chunk = base64.b64decode(part["base64"], validate=True)
            end = offset + len(chunk)
            if (part["offset"] != offset or part["transfer"] != transfer or not chunk or end > size
                    or part["bytes"] != size or part["sha256"] != descriptor["sha256"]
                    or part["next"] != (None if end == size else end)):
                raise ValueError("Unexpected download range")
            if sink.write(chunk) != len(chunk):
                raise OSError("Short write")
            digest.update(chunk)
            offset = end
        if digest.hexdigest() != descriptor["sha256"]:
            raise ValueError("Checksum mismatch. Discard staged bytes.")
        return offset

    def pack(self, sink: BinaryIO, *, include_private: bool = False, checkpoint: bool = False,
             results: list[dict[str, str]] | None = None) -> int:
        """Pack an OFP1 archive. Use results=[{"run": ..., "output": ...}] for selected datasets only."""
        options = {} if results is None else {"results": results}
        file = self.call("of_portable", action="pack", private=include_private, checkpoint=checkpoint, **options)["data"]
        try:
            return self.download(file, sink)
        finally:
            self.call("of_transfer", action="drop", transfer=file["transfer"])

    def restore(self, source: BinaryIO, revision: str, *, restore_checkpoint: bool = False) -> dict:
        transfer = self.upload("portable", source)["transfer"]
        try:
            info = self.call("of_portable", action="inspect", transfer=transfer)["data"]
            args = {k: info[k] for k in ("indexSha256", "expandedBytes")}
            self.call("of_portable", action="verify", transfer=transfer, **args)
            return self.call("of_portable", action="open", transfer=transfer, revision=revision,
                             restoreCheckpoint=restore_checkpoint, **args)
        finally:
            self.call("of_transfer", action="drop", transfer=transfer)
