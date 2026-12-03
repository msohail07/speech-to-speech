"""Local SQLite persistence for 5-star mastery levels, streaks, slips, and session recaps.

Stores progress strictly on the user's laptop (zero cloud calls).
"""

from __future__ import annotations

import os
import sqlite3
import time
from pathlib import Path
from typing import Any

DEFAULT_DB_PATH = Path.home() / ".orbit_tutor" / "progress.sqlite3"

SLIP_LABELS = {
    "moved_without_flipping_sign": "Flipping signs when moving terms across '='",
    "one_side_only": "Applying an operation to both sides of an equation",
    "divided_one_term_only": "Dividing every term on a side",
    "bracket_first_term_only": "Distributing to every term inside brackets",
    "combined_x_and_constant": "Keeping x-terms and plain numbers separate",
    "arithmetic_slip": "Quick arithmetic double-checks",
    "swapped_components": "Ordering (x, y) vector components",
    "vector_component_slip": "Checking each vector component individually",
    "determinant_sign_slip": "Remembering subtraction in det = ad − bc",
    "determinant_order_slip": "Main diagonal (ad) minus off-diagonal (bc)",
    "forgot_sqrt_norm": "Taking the final square root for vector norm ‖v‖",
    "matrix_transposed_slip": "Row-vs-column orientation in matrices",
    "eigenvalue_slip": "Checking trace (sum) and determinant (product) for eigenvalues",
}


def _db_path() -> Path:
    override = os.environ.get("ORBIT_TUTOR_DB", "").strip()
    path = Path(override) if override else DEFAULT_DB_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(_db_path())
    conn.row_factory = sqlite3.Row
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS lesson_mastery (
            lesson_id TEXT NOT NULL,
            level INTEGER NOT NULL,
            completed_at REAL NOT NULL,
            solo INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (lesson_id, level)
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS session_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at REAL NOT NULL,
            lesson_id TEXT NOT NULL,
            event_type TEXT NOT NULL,
            detail TEXT NOT NULL DEFAULT ''
        )
        """
    )
    conn.commit()
    return conn


def record_level_complete(lesson_id: str, level: int, solo: bool = False) -> dict[str, Any]:
    lvl = max(1, min(5, int(level)))
    now = time.time()
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO lesson_mastery (lesson_id, level, completed_at, solo)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(lesson_id, level) DO UPDATE SET
                completed_at = excluded.completed_at,
                solo = MAX(lesson_mastery.solo, excluded.solo)
            """,
            (lesson_id, lvl, now, 1 if solo else 0),
        )
        conn.execute(
            "INSERT INTO session_events (created_at, lesson_id, event_type, detail) VALUES (?, ?, ?, ?)",
            (now, lesson_id, "solo_solved" if solo else "level_solved", f"level_{lvl}"),
        )
    return get_all_progress()


def record_slip(lesson_id: str, diagnosis: str) -> None:
    if not diagnosis or diagnosis == "unknown_slip":
        return
    with _connect() as conn:
        conn.execute(
            "INSERT INTO session_events (created_at, lesson_id, event_type, detail) VALUES (?, ?, ?, ?)",
            (time.time(), lesson_id or "explore", "slip", diagnosis),
        )


def get_all_progress() -> dict[str, Any]:
    with _connect() as conn:
        rows = conn.execute("SELECT lesson_id, level, solo FROM lesson_mastery ORDER BY lesson_id, level").fetchall()
        lessons: dict[str, dict[str, Any]] = {}
        total_stars = 0
        solo_count = 0
        for row in rows:
            lid = row["lesson_id"]
            entry = lessons.setdefault(lid, {"stars": 0, "levels": [], "solo_levels": []})
            lvl = int(row["level"])
            if lvl not in entry["levels"]:
                entry["levels"].append(lvl)
            if row["solo"] and lvl not in entry["solo_levels"]:
                entry["solo_levels"].append(lvl)
                solo_count += 1
            entry["stars"] = len(entry["levels"])
        for entry in lessons.values():
            total_stars += entry["stars"]
        return {
            "lessons": lessons,
            "total_stars": total_stars,
            "solo_count": solo_count,
        }


def get_recap_card() -> dict[str, Any]:
    """Build the local Recap Card: practiced lessons, top slip, solo count, and next suggestion."""
    progress = get_all_progress()
    with _connect() as conn:
        recent_lessons = [
            r["lesson_id"]
            for r in conn.execute(
                """
                SELECT lesson_id, MAX(created_at) AS ts
                FROM session_events
                WHERE lesson_id != 'explore'
                GROUP BY lesson_id
                ORDER BY ts DESC
                LIMIT 5
                """
            ).fetchall()
        ]
        slip_row = conn.execute(
            """
            SELECT detail, COUNT(*) AS cnt
            FROM session_events
            WHERE event_type = 'slip'
            GROUP BY detail
            ORDER BY cnt DESC
            LIMIT 1
            """
        ).fetchone()
        solved_count = conn.execute(
            "SELECT COUNT(*) AS c FROM session_events WHERE event_type IN ('level_solved', 'solo_solved')"
        ).fetchone()["c"]

    top_slip_code = slip_row["detail"] if slip_row else None
    top_slip = SLIP_LABELS.get(top_slip_code, top_slip_code) if top_slip_code else None
    return {
        "total_stars": progress["total_stars"],
        "solo_count": progress["solo_count"],
        "solved_count": int(solved_count),
        "recent_lessons": recent_lessons,
        "top_slip": top_slip,
        "top_slip_code": top_slip_code,
        "next_suggestion": (
            f"Try a ★5 Solo Check to lock in {top_slip.lower()}!"
            if top_slip
            else "Try a ★5 Solo Check (zero hints) on your current lesson, or open 'Just Talk' to explore!"
        ),
    }
