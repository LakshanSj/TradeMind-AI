"""CRUD API routes for user-starred favorite coins."""
from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

favorites_router = APIRouter(prefix="/api/v1/favorites", tags=["favorites"])


class FavoriteUpsert(BaseModel):
    market_type: Literal["futures", "spot"] = "futures"
    sort_order: int = 0


class BulkFavoriteItem(BaseModel):
    symbol: str = Field(..., min_length=2, max_length=30)
    market_type: Literal["futures", "spot"] = "futures"
    sort_order: int = 0


class BulkFavoriteRequest(BaseModel):
    favorites: list[BulkFavoriteItem] = Field(default_factory=list, max_length=200)


class FavoriteOut(BaseModel):
    symbol: str
    market_type: str
    sort_order: int
    created_at: datetime


UPSERT_FAVORITE_SQL = """
INSERT INTO favorite_coins (symbol, market_type, sort_order)
VALUES ($1, $2, $3)
ON CONFLICT (symbol) DO UPDATE SET
    market_type = EXCLUDED.market_type,
    sort_order = EXCLUDED.sort_order
RETURNING symbol, market_type, sort_order, created_at
"""


@favorites_router.get("", response_model=list[FavoriteOut])
async def list_favorites(request: Request) -> list[dict]:
    async with request.app.state.db.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT symbol, market_type, sort_order, created_at
            FROM favorite_coins
            ORDER BY sort_order ASC, created_at ASC
            """
        )
    return [dict(r) for r in rows]


# Register /bulk BEFORE /{symbol} so FastAPI matches it explicitly.
@favorites_router.put("/bulk")
async def bulk_upsert_favorites(request: Request, body: BulkFavoriteRequest) -> dict[str, int]:
    if not body.favorites:
        return {"upserted": 0}
    async with request.app.state.db.acquire() as conn:
        async with conn.transaction():
            for idx, item in enumerate(body.favorites):
                sym = item.symbol.strip().upper()
                if not sym:
                    continue
                await conn.execute(
                    UPSERT_FAVORITE_SQL,
                    sym,
                    item.market_type,
                    item.sort_order if item.sort_order else idx,
                )
    return {"upserted": len(body.favorites)}


@favorites_router.put("/{symbol}", response_model=FavoriteOut)
async def add_favorite(
    request: Request,
    symbol: str,
    body: FavoriteUpsert | None = None,
) -> dict:
    clean_sym = symbol.strip().upper()
    if not clean_sym or len(clean_sym) > 30:
        raise HTTPException(status_code=400, detail="Invalid symbol")
    market_type = body.market_type if body else "futures"
    sort_order = body.sort_order if body else 0
    async with request.app.state.db.acquire() as conn:
        row = await conn.fetchrow(UPSERT_FAVORITE_SQL, clean_sym, market_type, sort_order)
    return dict(row)


@favorites_router.delete("/{symbol}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_favorite(request: Request, symbol: str) -> Response:
    async with request.app.state.db.acquire() as conn:
        await conn.execute("DELETE FROM favorite_coins WHERE symbol = $1", symbol.strip().upper())
    return Response(status_code=status.HTTP_204_NO_CONTENT)
