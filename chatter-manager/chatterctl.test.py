"""Linux integration test. Runs the real manager and CLI against a fake Docker executable."""
import http.client
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import threading
import unittest
import runpy
from unittest import mock


HERE = Path(__file__).resolve().parent
CLI = HERE.parent / "deploy/chatterctl"


class ConsoleTest(unittest.TestCase):
    def test_menu_applies_the_same_command_and_follows_its_id(self):
        app = runpy.run_path(str(CLI))
        accepted = {"status": "queued", "operationId": "one"}
        responses = [
            {"services": [], "imageTag": "stable", "installedVersion": "123", "operation": {"status": "idle"}},
            {"supported": True, "available": True, "installedHash": "123", "latestHash": "456", "changedServices": ["backend"]},
            {"status": "idle"},
            {"supported": True, "available": True},
            {"preparing": False},
            {"preparing": True, "activeUsers": 1},
            {"preparing": True, "activeUsers": 0},
            {"operation": accepted},
            {"status": "complete", "operationId": "one"},
            {"services": [], "imageTag": "stable", "installedVersion": "456", "operation": {"status": "complete"}},
        ]
        transport = mock.Mock(side_effect=responses)
        with mock.patch.dict(app["menu"].__globals__, request=transport), \
                mock.patch("builtins.input", side_effect=["3", "yes", "", "0"]), \
                mock.patch("builtins.print"), mock.patch("time.sleep"):
            app["menu"]()
        self.assertEqual(transport.call_args_list.count(mock.call("POST", "/api/server-update", {})), 1)
        self.assertIn(mock.call("GET", "/api/server-update?refresh=1&force=1"), transport.call_args_list)
        self.assertEqual(len(responses), transport.call_count)

    def test_human_output_uses_english_release_notes(self):
        app = runpy.run_path(str(CLI))
        check = {"supported": True, "available": True, "installedHash": "old", "latestHash": "new",
                 "changedServices": [], "changelog": {"en": ["English release note"], "ru": ["other locale"]}}
        self.assertIn("English release note", app["describe"](check))
        self.assertNotIn("other locale", app["describe"](check))
        del check["changelog"]["en"]
        self.assertNotIn("other locale", app["describe"](check))

    def test_cancel_drain_without_submitting_if_users_are_still_active(self):
        app = runpy.run_path(str(CLI))
        transport = mock.Mock(side_effect=[{"preparing": False}, {"preparing": True, "activeUsers": 2}, {}])
        with mock.patch.dict(app["change"].__globals__, request=transport), mock.patch("time.monotonic", side_effect=[0, 16]):
            with self.assertRaises(app["CommandError"]):
                app["change"]("/api/server-update", True)
        self.assertEqual(transport.call_args_list[-1], mock.call("POST", "/api/restart/prepare", {"action": "cancel"}))

    def test_manager_and_console(self):
        with tempfile.TemporaryDirectory() as tmp:
            config = Path(tmp)
            (config / "admin.bootstrap").write_text("only-a-test-password")
            docker = config / "docker"
            docker.write_text("""#!/bin/sh
echo "$*" >> "$CHATTER_CONFIG_DIR/docker.calls"
case "$*" in
 *' ps -a --format '*) printf 'backend\\ttest\\trunning\\thealthy\\tUp\\n';;
 *' ps -q chatter-manager') echo test-manager;;
 *'org.opencontainers.image.revision'*) echo 'sha256:0123456789abcdef 9876543210';;
 *' config --format json') echo '{"services":{"chatter-manager":{"image":"chatter-manager:release"}}}';;
 *' ps --services') echo chatter-manager;;
 *' ps -a -q chatter-manager') echo test-manager;;
 'inspect --format {{json .}} test-manager') echo '{"Image":"sha256:123456789012","Config":{"Image":"chatter-manager:release"}}';;
 'image inspect '*) echo '{"Id":"sha256:123456789012"}';;
 'manifest inspect '*) echo '{"config":{"digest":"sha256:abcdefabcdef"},"layers":[{"size":1024}]}';;
 *' logs '*) echo 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz';;
 *' up '*) exit 0;;
 *) echo 'unexpected Docker request' >&2; exit 1;;
esac
""")
            docker.chmod(0o700)
            with socket.socket() as reserve:
                reserve.bind(("127.0.0.1", 0))
                port = reserve.getsockname()[1]
            class Backend(BaseHTTPRequestHandler):
                def do_GET(self):
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(b'{"activeUsers":0,"preparing":false}')

                def do_POST(self):
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(b'{"activeUsers":0,"preparing":true}')

                def log_message(self, *_):
                    pass

            backend = HTTPServer(("127.0.0.1", 0), Backend)
            self.addCleanup(backend.server_close)
            self.addCleanup(backend.shutdown)
            threading.Thread(target=backend.serve_forever, daemon=True).start()
            (config / "backend.env").write_text("BACKEND_INTERNAL_TOKEN=test-only\n")
            env = dict(os.environ, CHATTER_CONFIG_DIR=tmp, ADMIN_INTERNAL_PORT=str(port),
                       CHATTER_DOCKER_BIN=str(docker), CHATTER_COMPOSE_FILE=str(config / "compose.yml"),
                       CHATTER_IMAGE_TAG="local", CHATTER_PULL_IMAGES="1", ADMIN_TLS="0",
                       CHATTER_HOST_CONFIG_DIR=tmp, CHATTER_HOST_PROJECT_DIR=tmp,
                       BACKEND_INTERNAL_URL=f"http://127.0.0.1:{backend.server_port}",
                       CHATTER_DATA_DIR=tmp, CHATTER_BACKUPS_DIR=tmp)

            def cli(*args, expected=0):
                result = subprocess.run([sys.executable, "-I", str(CLI), *args, "--json"], env=env,
                                        capture_output=True, text=True, timeout=10)
                self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
                return json.loads(result.stdout)

            sock = config / "run/chatterctl.sock"
            manager = subprocess.Popen(["node", str(HERE / "server.js")], env=env)
            try:
                for _ in range(100):
                    if sock.is_socket() or manager.poll() is not None:
                        break
                    time.sleep(.05)
                self.assertTrue(sock.is_socket())
                self.assertEqual(sock.stat().st_mode & 0o777, 0o600)
                web = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                web.request("GET", "/api/ctl/status", headers={"X-Local-Control": "true"})
                self.assertEqual(web.getresponse().status, 401)
                web.close()
                with socket.socket(socket.AF_UNIX) as restricted:
                    restricted.connect(str(sock))
                    restricted.sendall(b"GET /api/settings HTTP/1.0\r\n\r\n")
                    self.assertIn(b"403", restricted.recv(500).splitlines()[0])
                summary = cli("status")
                self.assertEqual(summary["installedVersion"], "9876543")
                self.assertEqual(summary["services"][0]["health"], "healthy")
                self.assertIsNone(summary["lastCheck"])
                self.assertNotIn("manifest", (config / "docker.calls").read_text())
                self.assertFalse(cli("update", "check")["supported"])
                self.assertIn("not_available", cli("update", "apply", expected=1)["error"])
                self.assertEqual(cli("update", "status")["status"], "idle")
                self.assertEqual(cli("service", "restart", "voice")["service"], "voice")
                self.assertEqual((config / "docker.calls").read_text().count("--force-recreate voice"), 1)
                self.assertNotIn("abcdefghijklmnopqrstuvwxyz", str(cli("logs", "backend")))
                cli("service", "restart", "admin-panel", expected=1)
                (config / "compose.env").write_text("CHATTER_IMAGE_TAG=release\n")
                check = cli("update", "check")
                self.assertEqual(check["changedServices"], ["chatter-manager"])
                self.assertEqual(cli("status")["lastCheck"]["latestHash"], check["latestHash"])
                accepted = cli("update", "apply")["operation"]
                self.assertEqual(accepted["status"], "queued")
                # The Docker double deliberately rejects pull. The detached job's
                # real failure must stay visible under the accepted operation ID.
                for _ in range(50):
                    latest = cli("update", "status")
                    if latest["status"] == "failed":
                        break
                    time.sleep(.05)
                self.assertEqual((latest["status"], latest["operationId"]), ("failed", accepted["operationId"]))
                state = {"status": "restarting", "operationId": "test", "updatedAt": "2099-01-01T00:00:00Z"}
                (config / "server-update.json").write_text(json.dumps(state))
                self.assertTrue(cli("update", "apply")["alreadyRunning"])
            finally:
                manager.terminate()
                manager.wait(timeout=5)
            self.assertTrue(cli("update", "status")["lastKnown"])
            self.assertEqual(cli("update", "status")["operationId"], "test")


if __name__ == "__main__":
    unittest.main()
