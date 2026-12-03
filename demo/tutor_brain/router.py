"""FastAPI router exposing the SymPy tutor brain, curriculum, hints, Qwen tool runner, and local progress."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, Field

from .curriculum import LEVEL_META, get_lesson_problem, list_curriculum
from .math_engine import (
    apply_algebra_operation,
    build_lines_stage_from_equation,
    equation_to_spoken,
    evaluate_math_query,
    format_equation,
    interpret_learner_utterance,
    next_algebra_hint,
    parse_equation,
    parse_visual_spec,
)
from .storage import get_all_progress, get_recap_card, record_level_complete, record_slip

router = APIRouter(prefix="/api/tutor", tags=["tutor"])


class ProblemRequest(BaseModel):
    lesson_id: str = "la_vector_addition"
    level: int = 1
    fresh: bool = False


class InterpretRequest(BaseModel):
    utterance: str
    mode: str = "guided"
    subject_id: str = "linear_algebra"
    lesson_id: str | None = None
    level: int = 1
    current_equation: str = ""
    problem: dict[str, Any] = Field(default_factory=dict)
    hints_used: int = 0


class HintRequest(BaseModel):
    rung: int = 1
    current_equation: str = ""
    problem: dict[str, Any] = Field(default_factory=dict)
    revealed_steps: int = 0


class ToolCallRequest(BaseModel):
    name: str
    arguments: dict[str, Any] | str = Field(default_factory=dict)
    context: dict[str, Any] = Field(default_factory=dict)


class ProgressRequest(BaseModel):
    lesson_id: str
    level: int = 1
    solo: bool = False


@router.get("/curriculum")
def curriculum():
    return {
        "subjects": list_curriculum(),
        "levels": LEVEL_META,
        "progress": get_all_progress(),
    }


@router.post("/problem")
def problem(req: ProblemRequest):
    return {
        "problem": get_lesson_problem(req.lesson_id, req.level, fresh=req.fresh),
        "progress": get_all_progress(),
    }


@router.post("/interpret-step")
def interpret_step(req: InterpretRequest):
    ctx = {
        "mode": req.mode,
        "subject_id": req.subject_id,
        "current_equation": req.current_equation,
        "problem": req.problem,
    }
    res = interpret_learner_utterance(req.utterance, ctx)

    lesson_id = req.lesson_id or (req.problem.get("lesson_id") if isinstance(req.problem, dict) else None) or "explore"
    if res.get("diagnosis"):
        record_slip(lesson_id, str(res["diagnosis"]))

    progress = None
    if res.get("solved") and lesson_id != "explore":
        solo = bool(req.level == 5 and req.hints_used == 0)
        progress = record_level_complete(lesson_id, req.level, solo=solo)
    else:
        progress = get_all_progress()

    res["progress"] = progress
    return res


@router.post("/hint")
def hint(req: HintRequest):
    """4-rung Socratic hint ladder: Notice → Point → Name → Show one step."""
    rung = max(1, min(4, int(req.rung)))
    prob = req.problem or {}

    # Equation problems use dynamic SymPy next-step hint ladder!
    if req.current_equation and (prob.get("answer_type") == "equation" or not prob):
        info = next_algebra_hint(req.current_equation)
        if info.get("done"):
            return {"rung": rung, "name": "Done", "text": "x is already alone — nice work!", "board_commands": []}
        rungs = info.get("rungs") or []
        chosen = rungs[min(rung - 1, len(rungs) - 1)]
        cmds: list[dict[str, Any]] = []
        new_eq = req.current_equation
        if chosen.get("mark_term"):
            cmds.append({"cmd": "mark", "term": chosen["mark_term"], "style": "circle"})
        if chosen.get("apply"):
            applied = apply_algebra_operation(req.current_equation, chosen["apply"]["op"], chosen["apply"].get("arg", ""))
            if applied.get("ok"):
                new_eq = applied["result"]
                if applied.get("both_sides"):
                    cmds.append({
                        "cmd": "both_sides",
                        "operation": applied.get("operation_label", "Next step"),
                        "both_sides_math": applied["both_sides"],
                        "result_math": applied["result"],
                        "author": "tutor",
                        "verdict": applied["verdict"],
                    })
                else:
                    cmds.append({
                        "cmd": "line",
                        "label": applied.get("operation_label", "Next step"),
                        "math": applied["result"],
                        "author": "tutor",
                        "verdict": applied["verdict"],
                    })
        return {
            "rung": rung,
            "name": chosen.get("name", f"Hint {rung}"),
            "text": chosen.get("text", ""),
            "mark_term": chosen.get("mark_term"),
            "current_equation": new_eq,
            "board_commands": cmds,
        }

    # Structured Linear Algebra / Calculus 4-rung hint ladder (never dumps final answer on rungs 1-3!)
    steps = prob.get("steps") or []
    hint_text = prob.get("hint") or "Break the problem down one piece at a time."
    if rung == 1:
        return {
            "rung": 1,
            "name": "Notice",
            "text": prob.get("question") or "Look closely at the components or structure on the board — what stands out first?",
            "board_commands": [],
        }
    if rung == 2:
        return {
            "rung": 2,
            "name": "Point",
            "text": hint_text,
            "board_commands": [],
        }
    if rung == 3 and steps:
        first_unshown = steps[min(req.revealed_steps, max(0, len(steps) - 2))]
        return {
            "rung": 3,
            "name": "Name",
            "text": f"Try this next move: {first_unshown['label']}.",
            "board_commands": [],
        }
    if steps:
        # Show ONE step (avoid dumping the very last final-answer step unless it's the only remaining step)
        idx = min(req.revealed_steps, len(steps) - 1)
        step = steps[idx]
        return {
            "rung": 4,
            "name": "Show",
            "text": f"Let's put this step on the board: {step['label']}. Now you take it from here!",
            "revealed_step_index": idx,
            "board_commands": [
                {"cmd": "line", "label": step["label"], "math": step["math"], "author": "tutor", "verdict": "progress"}
            ],
        }
    return {"rung": rung, "name": "Hint", "text": hint_text, "board_commands": []}


@router.post("/tool")
def run_tool(req: ToolCallRequest):
    """Execute Qwen's flat-argument board & math tools with SymPy/NumPy verification."""
    args: dict[str, Any]
    if isinstance(req.arguments, str):
        try:
            args = json.loads(req.arguments) if req.arguments.strip() else {}
        except Exception:
            args = {}
    else:
        args = dict(req.arguments or {})

    name = (req.name or "").strip()
    cmds: list[dict[str, Any]] = []
    updated_ctx: dict[str, Any] = {}

    if name == "check_math":
        expr = str(args.get("expression") or "")
        res = evaluate_math_query(expr)
        return {"output": json.dumps(res), "board_commands": cmds, "updated_context": updated_ctx}

    if name == "board_write":
        math_str = str(args.get("math") or "").strip()
        label = str(args.get("label") or "Pip").strip()
        operation = str(args.get("operation") or "").strip()
        if not math_str:
            return {"output": json.dumps({"ok": False, "error": "Provide math to write."}), "board_commands": [], "updated_context": {}}
        if operation:
            cmds.append({
                "cmd": "both_sides",
                "operation": operation,
                "both_sides_math": label or operation,
                "result_math": math_str,
                "author": "tutor",
                "verdict": "progress",
            })
        else:
            cmds.append({
                "cmd": "line",
                "label": label,
                "math": math_str,
                "author": "tutor",
                "verdict": "progress",
            })
        # Track equation if valid
        eq = parse_equation(math_str)
        if eq:
            updated_ctx["current_equation"] = format_equation(eq[0], eq[1])
        return {
            "output": json.dumps({"ok": True, "written": math_str, "label": label}),
            "board_commands": cmds,
            "updated_context": updated_ctx,
        }

    if name == "board_mark":
        term = str(args.get("term") or "").strip()
        style = str(args.get("style") or "circle").strip().lower()
        if style not in ("circle", "underline", "highlight", "strike"):
            style = "circle"
        if term:
            cmds.append({"cmd": "mark", "term": term, "style": style})
        return {
            "output": json.dumps({"ok": bool(term), "marked": term, "style": style}),
            "board_commands": cmds,
            "updated_context": updated_ctx,
        }

    if name == "board_visual":
        kind = str(args.get("kind") or "vectors").strip()
        spec = str(args.get("spec") or "").strip()
        title = str(args.get("title") or "").strip()
        stage = parse_visual_spec(kind, spec, title)
        cmds.append({"cmd": "visual", "stage": stage})
        summary = {"ok": True, "kind": stage["kind"], "title": stage.get("title", "")}
        if "det" in stage:
            summary["det"] = stage["det"]
            summary["trace"] = stage.get("trace")
            summary["eigenvectors"] = stage.get("eigenvectors")
        if "intersection" in stage and stage["intersection"]:
            summary["intersection"] = stage["intersection"]
        if "derivative" in stage:
            summary["derivative"] = stage["derivative"]
        return {"output": json.dumps(summary), "board_commands": cmds, "updated_context": updated_ctx}

    if name == "board_problem":
        prob_str = str(args.get("problem") or "").strip()
        title = str(args.get("title") or "Let's work this out").strip()
        eq = parse_equation(prob_str)
        if eq:
            eq_str = format_equation(eq[0], eq[1])
            stage = build_lines_stage_from_equation(*eq)
            cmds.append({"cmd": "problem", "math": eq_str, "title": title, "author": "tutor"})
            cmds.append({"cmd": "visual", "stage": stage})
            updated_ctx["current_equation"] = eq_str
            return {
                "output": json.dumps({
                    "ok": True,
                    "problem": eq_str,
                    "spoken": equation_to_spoken(eq[0], eq[1]),
                    "next_hint": next_algebra_hint(eq_str),
                }),
                "board_commands": cmds,
                "updated_context": updated_ctx,
            }
        cmds.append({"cmd": "problem", "math": prob_str, "title": title, "author": "tutor"})
        return {
            "output": json.dumps({"ok": True, "problem": prob_str}),
            "board_commands": cmds,
            "updated_context": updated_ctx,
        }

    return {"output": json.dumps({"ok": False, "error": f"Unknown tool: {name}"}), "board_commands": [], "updated_context": {}}


@router.post("/progress")
def save_progress(req: ProgressRequest):
    return {"progress": record_level_complete(req.lesson_id, req.level, solo=req.solo)}


@router.get("/recap")
def recap():
    return get_recap_card()
