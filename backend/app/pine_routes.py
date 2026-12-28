"""CRUD API routes for user-saved Pine Script indicators."""
from __future__ import annotations

from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/v1/indicators", tags=["indicators"])


class PineIndicatorCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    short_name: str = Field(default="", max_length=40)
    description: str = Field(default="", max_length=500)
    code: str = Field(..., min_length=1, max_length=100_000)
    overlay: bool = True


class PineIndicatorUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    short_name: str | None = Field(default=None, max_length=40)
    description: str | None = Field(default=None, max_length=500)
    code: str | None = Field(default=None, min_length=1, max_length=100_000)
    overlay: bool | None = None


class PineIndicatorOut(BaseModel):
    id: UUID
    name: str
    short_name: str
    description: str
    code: str
    overlay: bool
    is_builtin: bool
    created_at: datetime
    updated_at: datetime


@router.get("", response_model=list[PineIndicatorOut])
async def list_indicators(request: Request) -> list[dict]:
    async with request.app.state.db.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT id, name, short_name, description, code, overlay, is_builtin, created_at, updated_at
            FROM pine_indicators
            ORDER BY updated_at DESC
            """
        )
    return [dict(r) for r in rows]


@router.post("", response_model=PineIndicatorOut, status_code=status.HTTP_201_CREATED)
async def create_indicator(payload: PineIndicatorCreate, request: Request) -> dict:
    async with request.app.state.db.acquire() as conn:
        row = await conn.fetchrow(
            """
            INSERT INTO pine_indicators (name, short_name, description, code, overlay, is_builtin)
            VALUES ($1, $2, $3, $4, $5, FALSE)
            RETURNING id, name, short_name, description, code, overlay, is_builtin, created_at, updated_at
            """,
            payload.name.strip(),
            payload.short_name.strip(),
            payload.description.strip(),
            payload.code,
            payload.overlay,
        )
    return dict(row)


@router.put("/{indicator_id}", response_model=PineIndicatorOut)
async def update_indicator(
    indicator_id: UUID,
    payload: PineIndicatorUpdate,
    request: Request,
) -> dict:
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        async with request.app.state.db.acquire() as conn:
            row = await conn.fetchrow(
                """
                SELECT id, name, short_name, description, code, overlay, is_builtin, created_at, updated_at
                FROM pine_indicators
                WHERE id = $1
                """,
                indicator_id,
            )
        if row is None:
            raise HTTPException(status_code=404, detail="Indicator not found")
        return dict(row)

    allowed_columns = ("name", "short_name", "description", "code", "overlay")
    set_clauses: list[str] = []
    params: list[object] = []

    for col in allowed_columns:
        if col in updates and updates[col] is not None:
            val = updates[col]
            if isinstance(val, str) and col != "code":
                val = val.strip()
            params.append(val)
            set_clauses.append(f"{col} = ${len(params)}")

    if not set_clauses:
        raise HTTPException(status_code=400, detail="No valid fields provided for update")

    set_clauses.append("updated_at = NOW()")
    params.append(indicator_id)
    id_param = f"${len(params)}"

    query = (
        f"UPDATE pine_indicators SET {', '.join(set_clauses)} "
        f"WHERE id = {id_param} "
        "RETURNING id, name, short_name, description, code, overlay, is_builtin, created_at, updated_at"
    )
    async with request.app.state.db.acquire() as conn:
        row = await conn.fetchrow(query, *params)

    if row is None:
        raise HTTPException(status_code=404, detail="Indicator not found")
    return dict(row)


@router.delete("/{indicator_id}")
async def delete_indicator(indicator_id: UUID, request: Request) -> dict:
    async with request.app.state.db.acquire() as conn:
        deleted_id = await conn.fetchval(
            "DELETE FROM pine_indicators WHERE id = $1 RETURNING id",
            indicator_id,
        )
    if deleted_id is None:
        raise HTTPException(status_code=404, detail="Indicator not found")
    return {"deleted": True, "id": str(deleted_id)}
