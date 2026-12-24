"""Starting Persephone (persephone.web): the port, the browser and stopping without a signal."""

from __future__ import annotations

import json
import os
import socket
import threading
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from persephone import web

port_owner = web.port_owner  # the real one: conftest replaces it in every test


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


@pytest.fixture
def opened(monkeypatch) -> list[str]:
    """The addresses opened in the browser."""
    urls: list[str] = []
    monkeypatch.setattr(web.webbrowser, "open", urls.append)
    return urls


@pytest.fixture
def running():
    """Start a web server whose API has this title (or a page if None): its port."""
    servers = []

    def start(title: str | None) -> int:
        body = (
            b"<p>Not an API" if title is None else json.dumps({"info": {"title": title}}).encode()
        )

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        httpd = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        servers.append(httpd)
        return httpd.server_address[1]

    yield start
    for httpd in servers:
        httpd.shutdown()
        httpd.server_close()


def test_who_has_the_port(running):
    assert port_owner("127.0.0.1", free_port()) is None
    assert port_owner("127.0.0.1", running("Persephone")) == "persephone"
    assert port_owner("0.0.0.0", running("Persephone")) == "persephone"  # this computer
    assert port_owner("127.0.0.1", running("another app")) == "other"
    assert port_owner("127.0.0.1", running(None)) == "other"


def test_a_program_that_is_not_a_web_server_has_the_port():
    with socket.create_server(("127.0.0.1", 0)) as listener:

        def greet():
            for _ in range(2):  # the first connection only checks that somebody answers
                connection, _address = listener.accept()
                with connection:
                    connection.sendall(b"220 mail.example ready\r\n")

        greeter = threading.Thread(target=greet, daemon=True)
        greeter.start()
        assert port_owner("127.0.0.1", listener.getsockname()[1]) == "other"
        greeter.join(timeout=5)


def test_the_api_title_is_the_one_looked_for(client):
    assert client.get("/openapi.json").json()["info"]["title"] == web.API_TITLE


@pytest.mark.parametrize("flags", [[], ["--open"]])
def test_already_running(monkeypatch, capsys, opened, tmp_path, flags):
    monkeypatch.setattr(web, "port_owner", lambda host, port: "persephone")
    monkeypatch.setattr(web, "create_app", lambda: pytest.fail("started twice"))
    web.main(["--port", "8002", *flags])
    assert "already running at http://127.0.0.1:8002" in capsys.readouterr().out
    assert opened == (["http://127.0.0.1:8002"] if flags else [])
    assert list(tmp_path.iterdir()) == []  # a second start creates nothing


def test_another_program_on_the_port(monkeypatch):
    monkeypatch.setattr(web, "port_owner", lambda host, port: "other")
    monkeypatch.setattr(web, "create_app", lambda: pytest.fail("started"))
    with pytest.raises(SystemExit, match="--port 8001"):
        web.main([])


def test_opens_the_browser_once_up(opened):
    up = iter([False, False, True])
    web.open_when_up("http://127.0.0.1:8000", lambda: next(up)).join(timeout=5)
    assert opened == ["http://127.0.0.1:8000"]
    web.open_when_up("http://127.0.0.1:8000", lambda: False, timeout=0.3).join(timeout=5)
    assert len(opened) == 1  # gave up


def test_a_real_server_opens_the_browser_and_stops_without_a_signal(monkeypatch):
    """The whole way, as on Windows, where a signal would end the process on the spot."""
    monkeypatch.setattr(os, "kill", lambda *args: pytest.fail("signalled"))
    statuses = []

    def save_and_exit(url: str) -> None:
        request = urllib.request.Request(f"{url}/api/shutdown", method="POST")
        with urllib.request.urlopen(request, timeout=10) as response:
            statuses.append(response.status)

    monkeypatch.setattr(web.webbrowser, "open", save_and_exit)
    web.main(["--open", "--port", str(free_port())])  # returns once it has stopped
    assert statuses == [202]


@pytest.mark.parametrize(
    ("host", "url"),
    [
        ("127.0.0.1", "http://127.0.0.1:80"),
        ("0.0.0.0", "http://127.0.0.1:80"),
        ("::", "http://[::1]:80"),
        ("[::1]", "http://[::1]:80"),
        ("localhost", "http://localhost:80"),
    ],
)
def test_browser_url(host, url):
    assert web.browser_url(host, 80) == url


@pytest.mark.parametrize(
    ("name", "content_type"),
    [("app.js", "text/javascript"), ("favicon.svg", "image/svg+xml")],
)
def test_static_files_have_their_content_type(client, name, content_type):
    """Whatever the Windows registry says."""
    assert client.get(f"/static/{name}").headers["content-type"].startswith(content_type)
