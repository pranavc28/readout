"""CLI entrypoint for running the Readout MCP server over stdio or Streamable HTTP."""
from __future__ import annotations

import argparse
import logging
import sys

from mcp_server.server import mcp

logger = logging.getLogger("readout.mcp")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="readout-mcp",
        description="Run the Readout MCP server (stdio or Streamable HTTP).",
    )
    parser.add_argument(
        "--transport",
        choices=("stdio", "http"),
        default="stdio",
        help="Transport protocol (default: stdio).",
    )
    parser.add_argument(
        "--host",
        default="0.0.0.0",
        help="Bind host for --transport http (default: 0.0.0.0).",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=8765,
        help="Bind port for --transport http (default: 8765).",
    )
    args = parser.parse_args(argv)

    if args.transport == "stdio":
        logger.info("Starting Readout MCP server on stdio")
        mcp.run(transport="stdio")
        return 0

    import uvicorn
    from mcp.server.transport_security import TransportSecuritySettings

    logger.info("Starting Readout MCP server (Streamable HTTP) on %s:%s/mcp", args.host, args.port)
    http_app = mcp.streamable_http_app(
        streamable_http_path="/mcp",
        stateless_http=True,
        json_response=True,
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
        host=args.host,
    )
    uvicorn.run(http_app, host=args.host, port=args.port, log_level="info")
    return 0


if __name__ == "__main__":
    sys.exit(main())
