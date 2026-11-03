#!/usr/bin/env python3
"""
Oracle Fusion HCM Directory - Local Live-Sync & Static Web Server
=================================================================
Serves the Oracle Fusion HCM Tables & Columns Directory web app and provides
live API endpoints to fetch & cache additional table/view schemas on demand
directly from Oracle Help Center (docs.oracle.com).

Usage:
  python server.py --port 8080
"""

import argparse
import concurrent.futures
import http.server
import json
import socketserver
import threading
from pathlib import Path
from typing import Dict, List

import scraper

BASE_DIR = Path(__file__).resolve().parent
DATA_LOCK = threading.Lock()

# In-memory cache synchronized with disk
CATALOG_LIST: List[Dict] = []
CATALOG_BY_NAME: Dict[str, Dict] = {}
TABLES_DICT: Dict[str, Dict] = {}


LAST_TABLES_MTIME: float = 0.0


def load_state(force: bool = False) -> None:
    global CATALOG_LIST, CATALOG_BY_NAME, TABLES_DICT, LAST_TABLES_MTIME
    with DATA_LOCK:
        current_mtime = (
            scraper.TABLES_JSON_FILE.stat().st_mtime
            if scraper.TABLES_JSON_FILE.exists()
            else 0.0
        )
        if not force and CATALOG_LIST and current_mtime == LAST_TABLES_MTIME:
            return

        if scraper.CATALOG_JSON_FILE.exists():
            CATALOG_LIST = json.loads(scraper.CATALOG_JSON_FILE.read_text(encoding="utf-8"))
        else:
            toc_html = scraper.ensure_toc_html()
            CATALOG_LIST = scraper.parse_toc(toc_html)

        CATALOG_BY_NAME = {}
        for item in CATALOG_LIST:
            if item["name"] not in CATALOG_BY_NAME:
                CATALOG_BY_NAME[item["name"]] = item

        if scraper.TABLES_JSON_FILE.exists():
            tables_list = json.loads(scraper.TABLES_JSON_FILE.read_text(encoding="utf-8"))
            TABLES_DICT = {t["name"]: t for t in tables_list}
            LAST_TABLES_MTIME = current_mtime
        else:
            TABLES_DICT = {}
            LAST_TABLES_MTIME = 0.0


class OracleDirectoryHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def _send_json(self, status: int, payload: Dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/api/status"):
            load_state()
            total_cols = sum(t.get("columnCount", 0) for t in TABLES_DICT.values())
            self._send_json(
                200,
                {
                    "online": True,
                    "catalogCount": len(CATALOG_LIST),
                    "scrapedCount": len(TABLES_DICT),
                    "totalColumns": total_cols,
                    "mtime": LAST_TABLES_MTIME,
                },
            )
            return
        if self.path.startswith("/api/tables"):
            load_state()
            self._send_json(
                200,
                {
                    "ok": True,
                    "tables": list(TABLES_DICT.values()),
                    "scrapedCount": len(TABLES_DICT),
                },
            )
            return
        super().do_GET()

    def do_POST(self):
        global LAST_TABLES_MTIME
        load_state()
        content_len = int(self.headers.get("Content-Length", 0))
        raw_body = self.rfile.read(content_len).decode("utf-8") if content_len > 0 else "{}"
        try:
            body = json.loads(raw_body)
        except Exception:
            self._send_json(400, {"error": "Invalid JSON body"})
            return

        if self.path.startswith("/api/fetch-table"):
            name = (body.get("name") or "").strip().upper()
            href = (body.get("href") or "").strip()
            meta = CATALOG_BY_NAME.get(name, {})
            if not href:
                href = meta.get("href", "")
            if not name or not href:
                self._send_json(400, {"error": f"Table '{name}' or href not found in Oracle HCM catalog."})
                return

            item_meta = {
                "name": name,
                "module": body.get("module") or meta.get("module", "Global Human Resources"),
                "objectType": body.get("objectType") or meta.get("objectType", "TABLE"),
                "owner": meta.get("owner") or scraper.infer_owner_prefix(name),
                "href": href,
            }
            try:
                url = f"{scraper.BASE_DOC_URL}{href}"
                html = scraper.fetch_url(url)
                parsed = scraper.parse_table_or_view_html(html, item_meta)
                with DATA_LOCK:
                    TABLES_DICT[name] = parsed
                    scraper.save_outputs(CATALOG_LIST, TABLES_DICT)
                    LAST_TABLES_MTIME = scraper.TABLES_JSON_FILE.stat().st_mtime
                self._send_json(200, {"ok": True, "table": parsed, "scrapedCount": len(TABLES_DICT)})
            except Exception as e:
                self._send_json(500, {"error": str(e)})
            return

        if self.path.startswith("/api/fetch-batch"):
            module = (body.get("module") or "").strip()
            table_names = body.get("tables") or []
            limit = int(body.get("limit") or 30)
            include_audit = bool(body.get("includeAudit", False))

            targets = []
            if table_names:
                for t in table_names:
                    t_up = t.strip().upper()
                    if t_up in CATALOG_BY_NAME and t_up not in TABLES_DICT:
                        targets.append(CATALOG_BY_NAME[t_up])
            elif module:
                mod_lower = module.lower()
                for item in CATALOG_LIST:
                    if mod_lower in item["module"].lower():
                        if not include_audit and item.get("isAudit"):
                            continue
                        if item["name"] not in TABLES_DICT:
                            targets.append(item)

            targets = targets[: max(1, min(limit, 150))]
            if not targets:
                self._send_json(200, {"ok": True, "tables": [], "message": "All matching tables are already loaded."})
                return

            new_tables = []
            with concurrent.futures.ThreadPoolExecutor(max_workers=16) as executor:
                futures = [executor.submit(scraper.scrape_single_item, item) for item in targets]
                for fut in concurrent.futures.as_completed(futures):
                    t_name, parsed, err = fut.result()
                    if parsed:
                        new_tables.append(parsed)

            if new_tables:
                with DATA_LOCK:
                    for t in new_tables:
                        TABLES_DICT[t["name"]] = t
                    scraper.save_outputs(CATALOG_LIST, TABLES_DICT)

            self._send_json(
                200,
                {
                    "ok": True,
                    "tables": new_tables,
                    "scrapedCount": len(TABLES_DICT),
                },
            )
            return

        self._send_json(404, {"error": "Unknown API endpoint"})


class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


def main():
    parser = argparse.ArgumentParser(description="Oracle Fusion HCM Directory Server")
    parser.add_argument("--port", type=int, default=8765, help="Port to listen on (default: 8765)")
    args = parser.parse_args()

    load_state()
    port = args.port
    server = None
    for candidate in range(port, port + 20):
        try:
            server = ThreadedHTTPServer(("127.0.0.1", candidate), OracleDirectoryHandler)
            port = candidate
            break
        except OSError:
            continue

    if server is None:
        raise RuntimeError("Could not find an open local port to bind.")

    print(f"============================================================")
    print(f" Oracle Fusion HCM Directory running at http://localhost:{port}")
    print(f" Catalog Objects: {len(CATALOG_LIST):,} | Detailed Schemas: {len(TABLES_DICT):,}")
    print(f"============================================================")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
        server.server_close()


if __name__ == "__main__":
    main()
