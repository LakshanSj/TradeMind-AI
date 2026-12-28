"""CRUD API routes for persisted chart drawings and evaluated demo trades."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field

drawings_router = APIRouter(prefix="/api/v1/drawings", tags=["drawings"])
trades_router = APIRouter(prefix="/api/v1/demo-trades", tags=["demo-trades"])


class DrawingUpsert(BaseModel):
    symbol: str = Field(..., min_length=2, max_length=30)
    drawing_type: str = Field(..., min_length=1, max_length=40)
    payload: dict[str, Any]


class BulkDrawingItem(BaseModel):
    id: str = Field(..., min_length=1, max_length=80)
    symbol: str = Field(..., min_length=2, max_length=30)
    drawing_type: str = Field(..., min_length=1, max_length=40)
    payload: dict[str, Any]


class BulkDrawingRequest(BaseModel):
    drawings: list[BulkDrawingItem] = Field(default_factory=list, max_length=500)


class DrawingOut(BaseModel):
    id: str
    symbol: str
    drawing_type: str
    payload: dict[str, Any]
    created_at: datetime
    updated_at: datetime


class DemoTradeSyncItem(BaseModel):
    drawing_id: str = Field(..., min_length=1, max_length=80)
    symbol: str = Field(..., min_length=2, max_length=30)
    side: Literal["LONG", "SHORT"]
    status: Literal["win", "loss", "open"]
    entry_time: int = Field(..., ge=0)  # Unix seconds
    entry_price: float
    stop_price: float
    target_price: float
    exit_price: float
    stake_usd: float = Field(default=1.0, gt=0)
    rr: float = 0.0
    pnl_pct: float = 0.0
    pnl_usd: float = 0.0


class DemoTradeSyncRequest(BaseModel):
    trades: list[DemoTradeSyncItem] = Field(default_factory=list, max_length=500)


class DemoTradeOut(BaseModel):
    drawing_id: str
    symbol: str
    side: str
    status: str
    entry_time: datetime
    entry_price: float
    stop_price: float
    target_price: float
    exit_price: float
    stake_usd: float
    rr: float
    pnl_pct: float
    pnl_usd: float
    updated_at: datetime


UPSERT_DRAWING_SQL = """
INSERT INTO chart_drawings (id, symbol, drawing_type, payload, updated_at)
VALUES ($1, $2, $3, $4::jsonb, NOW())
ON CONFLICT (id) DO UPDATE SET
    symbol = EXCLUDED.symbol,
    drawing_type = EXCLUDED.drawing_type,
    payload = EXCLUDED.payload,
    updated_at = NOW()
RETURNING id, symbol, drawing_type, payload, created_at, updated_at
"""

UPSERT_DEMO_TRADE_SQL = """
INSERT INTO demo_trades (
    drawing_id, symbol, side, status, entry_time,
    entry_price, stop_price, target_price, exit_price,
    stake_usd, rr, pnl_pct, pnl_usd, updated_at
)
SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW()
WHERE EXISTS (SELECT 1 FROM chart_drawings WHERE id = $1)
ON CONFLICT (drawing_id) DO UPDATE SET
    symbol = EXCLUDED.symbol,
    side = EXCLUDED.side,
    status = EXCLUDED.status,
    entry_time = EXCLUDED.entry_time,
    entry_price = EXCLUDED.entry_price,
    stop_price = EXCLUDED.stop_price,
    target_price = EXCLUDED.target_price,
    exit_price = EXCLUDED.exit_price,
    stake_usd = EXCLUDED.stake_usd,
    rr = EXCLUDED.rr,
    pnl_pct = EXCLUDED.pnl_pct,
    pnl_usd = EXCLUDED.pnl_usd,
    updated_at = NOW()
"""


def _row_to_drawing(row: Any) -> dict[str, Any]:
    raw_payload = row["payload"]
    payload = json.loads(raw_payload) if isinstance(raw_payload, str) else dict(raw_payload)
    return {
        "id": row["id"],
        "symbol": row["symbol"],
        "drawing_type": row["drawing_type"],
        "payload": payload,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


@drawings_router.get("", response_model=list[DrawingOut])
async def list_drawings(
    request: Request,
    symbol: str | None = Query(default=None, max_length=30),
) -> list[dict[str, Any]]:
    async with request.app.state.db.acquire() as conn:
        if symbol:
            rows = await conn.fetch(
                """
                SELECT id, symbol, drawing_type, payload, created_at, updated_at
                FROM chart_drawings
                WHERE symbol = $1
                ORDER BY created_at ASC
                """,
                symbol.upper(),
            )
        else:
            rows = await conn.fetch(
                """
                SELECT id, symbol, drawing_type, payload, created_at, updated_at
                FROM chart_drawings
                ORDER BY symbol ASC, created_at ASC
                """
            )
    return [_row_to_drawing(r) for r in rows]


# Register /bulk BEFORE /{drawing_id} so FastAPI matches it explicitly.
@drawings_router.put("/bulk")
async def bulk_upsert_drawings(request: Request, body: BulkDrawingRequest) -> dict[str, int]:
    if not body.drawings:
        return {"upserted": 0}
    async with request.app.state.db.acquire() as conn:
        async with conn.transaction():
            for item in body.drawings:
                await conn.execute(
                    UPSERT_DRAWING_SQL,
                    item.id,
                    item.symbol.upper(),
                    item.drawing_type,
                    json.dumps(item.payload),
                )
    return {"upserted": len(body.drawings)}


@drawings_router.put("/{drawing_id}", response_model=DrawingOut)
async def upsert_drawing(
    request: Request,
    drawing_id: str,
    body: DrawingUpsert,
) -> dict[str, Any]:
    clean_id = drawing_id.strip()
    if not clean_id or len(clean_id) > 80:
        raise HTTPException(status_code=400, detail="Invalid drawing_id")
    async with request.app.state.db.acquire() as conn:
        row = await conn.fetchrow(
            UPSERT_DRAWING_SQL,
            clean_id,
            body.symbol.upper(),
            body.drawing_type,
            json.dumps(body.payload),
        )
    return _row_to_drawing(row)


@drawings_router.delete("/{drawing_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_drawing(request: Request, drawing_id: str) -> Response:
    async with request.app.state.db.acquire() as conn:
        await conn.execute("DELETE FROM chart_drawings WHERE id = $1", drawing_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@drawings_router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def clear_symbol_drawings(
    request: Request,
    symbol: str = Query(..., min_length=2, max_length=30),
) -> Response:
    async with request.app.state.db.acquire() as conn:
        await conn.execute("DELETE FROM chart_drawings WHERE symbol = $1", symbol.upper())
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@trades_router.get("", response_model=list[DemoTradeOut])
async def list_demo_trades(
    request: Request,
    symbol: str | None = Query(default=None, max_length=30),
) -> list[dict[str, Any]]:
    async with request.app.state.db.acquire() as conn:
        if symbol:
            rows = await conn.fetch(
                """
                SELECT drawing_id, symbol, side, status, entry_time,
                       entry_price, stop_price, target_price, exit_price,
                       stake_usd, rr, pnl_pct, pnl_usd, updated_at
                FROM demo_trades
                WHERE symbol = $1
                ORDER BY entry_time DESC
                """,
                symbol.upper(),
            )
        else:
            rows = await conn.fetch(
                """
                SELECT drawing_id, symbol, side, status, entry_time,
                       entry_price, stop_price, target_price, exit_price,
                       stake_usd, rr, pnl_pct, pnl_usd, updated_at
                FROM demo_trades
                ORDER BY entry_time DESC
                """
            )
    return [dict(r) for r in rows]


@trades_router.put("/sync")
async def sync_demo_trades(request: Request, body: DemoTradeSyncRequest) -> dict[str, int]:
    if not body.trades:
        return {"synced": 0}
    async with request.app.state.db.acquire() as conn:
        async with conn.transaction():
            for t in body.trades:
                entry_dt = datetime.fromtimestamp(t.entry_time, tz=timezone.utc)
                await conn.execute(
                    UPSERT_DEMO_TRADE_SQL,
                    t.drawing_id,
                    t.symbol.upper(),
                    t.side,
                    t.status,
                    entry_dt,
                    t.entry_price,
                    t.stop_price,
                    t.target_price,
                    t.exit_price,
                    t.stake_usd,
                    t.rr,
                    t.pnl_pct,
                    t.pnl_usd,
                )
    return {"synced": len(body.trades)}
