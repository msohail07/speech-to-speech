"""Multi-subject curriculum registry with 5-star mastery levels per lesson.

Flagship subject: Linear Algebra (6 Units, 24 college-course lessons × 5 levels).
Additional subjects: Algebra Foundations (full 6-lesson v1 skill ladder × 5 levels)
and Calculus Preview (3 interactive lessons × 5 levels), proving clean extensibility.
"""

from __future__ import annotations

import math
import random
from typing import Any

import sympy as sp

from .math_engine import (
    X,
    build_lines_stage_from_equation,
    build_matrix_transform_stage,
    format_equation,
    format_expr,
    format_matrix,
    format_vector,
    next_algebra_hint,
    parse_equation,
    parse_math_expr,
    sample_curve_stage,
)

LEVEL_META = [
    {"level": 1, "name": "Warm-up", "badge": "★1 Warm-up", "solo": False, "desc": "Friendly numbers to build intuition"},
    {"level": 2, "name": "Practice", "badge": "★2 Practice", "solo": False, "desc": "Standard step-by-step fluency"},
    {"level": 3, "name": "Stretch", "badge": "★3 Stretch", "solo": False, "desc": "Negatives, reversals, and edge cases"},
    {"level": 4, "name": "Challenge", "badge": "★4 Challenge", "solo": False, "desc": "Multi-step reasoning"},
    {"level": 5, "name": "Solo Check", "badge": "★5 Solo Check", "solo": True, "desc": "Solve alone with zero hints for full mastery"},
]


def _vec_stage(mode: str, vectors: list[dict[str, Any]], title: str, subtitle: str = "", **extra: Any) -> dict[str, Any]:
    return {
        "kind": "vectors",
        "mode": mode,
        "title": title,
        "subtitle": subtitle or "Drag any arrowhead to explore the geometry live.",
        "vectors": vectors,
        **extra,
    }


def _mat_calc(title: str, matrices: list[list[list[Any]]], operator: str = "", caption: str = "", extra_rows: list[str] | None = None) -> dict[str, Any]:
    return {
        "kind": "matrix_calc",
        "title": title,
        "matrices": [[[str(c) for c in row] for row in m] for m in matrices],
        "operator": operator,
        "caption": caption or "Inspect matching rows and columns.",
        "notes": extra_rows or [],
    }


def _eq_problem(eq_str: str, hint: str, steps: list[dict[str, str]], prefer_stage: str = "lines") -> dict[str, Any]:
    parsed = parse_equation(eq_str)
    assert parsed is not None, f"Invalid equation {eq_str}"
    lhs, rhs, var = parsed
    sols = sp.solve(sp.Eq(lhs, rhs), var)
    ans = float(sols[0].evalf()) if sols else 0
    if abs(ans - round(ans)) < 1e-9:
        ans = int(round(ans))
    stage = (
        build_lines_stage_from_equation(lhs, rhs, var)
        if prefer_stage == "lines"
        else {"kind": "balance", "title": f"Balance · {eq_str}", "lhs": format_expr(lhs), "rhs": format_expr(rhs), "tilt": 0}
    )
    return {
        "problem": eq_str,
        "current_equation": eq_str,
        "question": f"What would you do first to get {var} alone?",
        "hint": hint,
        "answer_type": "equation",
        "answer": ans,
        "placeholder": "Say or type a step (e.g. subtract 5, or 3x = 15)",
        "steps": steps,
        "stage": stage,
        "alt_stage": {"kind": "balance", "title": f"Balance · {eq_str}", "lhs": format_expr(lhs), "rhs": format_expr(rhs), "tilt": 0}
        if prefer_stage == "lines"
        else build_lines_stage_from_equation(lhs, rhs, var),
        "next_hint": next_algebra_hint(eq_str),
    }


# ── Problem Factories for Each Lesson (levels 1..5 + randomized fresh mode) ──


def _gen_problem(lesson_id: str, level: int, fresh: bool = False) -> dict[str, Any]:
    lvl = max(1, min(5, int(level)))
    rng = random.Random() if fresh else random.Random(f"{lesson_id}:{lvl}")

    # ── UNIT 1: VECTORS & GEOMETRY ──────────────────────────────────────────
    if lesson_id == "la_vectors_intro":
        presets = [
            ((3, 2), (0, 0)),
            ((4, -1), (0, 0)),
            ((-2, 3), (0, 0)),
            ((5, 3), (1, 1)),
            ((-3, 4), (2, -1)),
        ]
        if fresh:
            p1 = (rng.randint(-2, 3), rng.randint(-2, 3)) if lvl >= 4 else (0, 0)
            p2 = (rng.randint(-4, 5), rng.randint(-4, 5))
            if p1 == p2:
                p2 = (p2[0] + 2, p2[1] + 1)
        else:
            p2, p1 = presets[lvl - 1]
        dx, dy = p2[0] - p1[0], p2[1] - p1[1]
        if p1 == (0, 0):
            prob = f"Tail at (0, 0) → Tip at ({p2[0]}, {p2[1]})"
            q = "What are the (x, y) components of this vector?"
        else:
            prob = f"From P = ({p1[0]}, {p1[1]}) to Q = ({p2[0]}, {p2[1]})"
            q = "Find the displacement vector PQ = Q − P."
        return {
            "problem": prob,
            "question": q,
            "hint": "Subtract the starting coordinates from the ending coordinates: (x₂ − x₁, y₂ − y₁).",
            "answer_type": "vector",
            "answer": [dx, dy],
            "placeholder": f"e.g. ({dx}, {dy})",
            "steps": [
                {"label": "Find the horizontal shift (Δx)", "math": f"Δx = {p2[0]} − ({p1[0]}) = {dx}"},
                {"label": "Find the vertical shift (Δy)", "math": f"Δy = {p2[1]} − ({p1[1]}) = {dy}"},
                {"label": "Write the vector components", "math": f"v = ({dx}, {dy})"},
            ],
            "stage": _vec_stage(
                "single",
                [{"id": "v", "label": "v", "x": dx, "y": dy, "color": "#6858d6", "draggable": True}],
                "Position & Displacement Vector",
            ),
        }

    if lesson_id == "la_vector_addition":
        presets = [
            ((3, 2), (1, 2), "+"),
            ((2, 3), (3, -1), "+"),
            ((-2, 4), (5, -1), "+"),
            ((4, 3), (1, 5), "-"),
            ((-3, 2), (2, -4), "-"),
        ]
        if fresh:
            op = "-" if lvl >= 4 else "+"
            lo = -4 if lvl >= 3 else 1
            a = (rng.randint(lo, 4), rng.randint(lo, 4))
            b = (rng.randint(lo, 4), rng.randint(lo, 4))
        else:
            a, b, op = presets[lvl - 1]
        res = [a[0] + b[0], a[1] + b[1]] if op == "+" else [a[0] - b[0], a[1] - b[1]]
        sym = "+" if op == "+" else "−"
        return {
            "problem": f"({a[0]}, {a[1]}) {sym} ({b[0]}, {b[1]})",
            "question": "What resulting vector do we get?",
            "hint": f"{'Add' if op == '+' else 'Subtract'} the x-components together, then the y-components.",
            "answer_type": "vector",
            "answer": res,
            "placeholder": "e.g. (4, 4)",
            "steps": [
                {"label": "Identify the two vectors", "math": f"a = ({a[0]}, {a[1]}),  b = ({b[0]}, {b[1]})"},
                {"label": f"Combine matching components", "math": f"({a[0]} {sym} {b[0]},  {a[1]} {sym} {b[1]})"},
                {"label": "Resulting vector", "math": f"a {sym} b = ({res[0]}, {res[1]})"},
            ],
            "stage": _vec_stage(
                "addition",
                [
                    {"id": "a", "label": "a", "x": a[0], "y": a[1], "color": "#6858d6", "draggable": True},
                    {"id": "b", "label": "b", "x": b[0] if op == "+" else -b[0], "y": b[1] if op == "+" else -b[1], "color": "#0e8a8a", "draggable": True},
                ],
                f"Vector {'Addition' if op == '+' else 'Subtraction'} (Tip-to-Tail)",
                hideResult=True,
            ),
        }

    if lesson_id == "la_scalar_mult":
        presets = [(2, (2, 1)), (3, (1, 2)), (-2, (2, -1)), (-1, (-3, 2)), (sp.Rational(1, 2), (4, -6))]
        if fresh:
            c = rng.choice([-3, -2, 2, 3, 4]) if lvl >= 3 else rng.choice([2, 3])
            v = (rng.randint(-3, 3) or 2, rng.randint(-3, 3) or 1)
        else:
            c, v = presets[lvl - 1]
        res = [sp.simplify(c * v[0]), sp.simplify(c * v[1])]
        ans_num = [float(r) if not r.is_Integer else int(r) for r in res]
        c_str = format_expr(sp.nsimplify(c))
        return {
            "problem": f"{c_str} · ({v[0]}, {v[1]})",
            "question": "How does scaling change both components of this vector?",
            "hint": f"Multiply BOTH the x and y components by {c_str}.",
            "answer_type": "vector",
            "answer": ans_num,
            "placeholder": "e.g. (4, 2)",
            "steps": [
                {"label": "Start with the original vector", "math": f"v = ({v[0]}, {v[1]})"},
                {"label": f"Multiply each component by {c_str}", "math": f"({c_str} × {v[0]},  {c_str} × {v[1]})"},
                {"label": "Scaled vector", "math": f"{c_str}v = ({ans_num[0]}, {ans_num[1]})"},
            ],
            "stage": _vec_stage(
                "scaling",
                [{"id": "v", "label": "v", "x": v[0], "y": v[1], "color": "#6858d6", "draggable": True}],
                "Scalar Multiplication",
                "Slide the scalar c to stretch, shrink, or flip the vector!",
                scalar=float(c),
            ),
        }

    if lesson_id == "la_linear_comb":
        presets = [
            (2, (1, 0), 3, (0, 1)),
            (2, (1, 1), 1, (2, 0)),
            (3, (1, 2), -1, (2, 1)),
            (-2, (2, -1), 3, (1, 2)),
            (2, (3, -1), -3, (1, -2)),
        ]
        if fresh:
            c1, c2 = rng.choice([-2, -1, 1, 2, 3]), rng.choice([-2, -1, 1, 2, 3])
            v1 = (rng.randint(-2, 3) or 1, rng.randint(-2, 3) or 1)
            v2 = (rng.randint(-2, 3) or -1, rng.randint(-2, 3) or 2)
        else:
            c1, v1, c2, v2 = presets[lvl - 1]
        res = [c1 * v1[0] + c2 * v2[0], c1 * v1[1] + c2 * v2[1]]
        sign2 = "+" if c2 >= 0 else "−"
        return {
            "problem": f"{c1}({v1[0]}, {v1[1]}) {sign2} {abs(c2)}({v2[0]}, {v2[1]})",
            "question": "Compute this linear combination c₁v₁ + c₂v₂.",
            "hint": "Scale each vector first, then add the two resulting vectors component by component.",
            "answer_type": "vector",
            "answer": res,
            "placeholder": "e.g. (4, 2)",
            "steps": [
                {"label": "Scale the first vector", "math": f"{c1}v₁ = ({c1 * v1[0]}, {c1 * v1[1]})"},
                {"label": "Scale the second vector", "math": f"{c2}v₂ = ({c2 * v2[0]}, {c2 * v2[1]})"},
                {"label": "Add the scaled vectors", "math": f"c₁v₁ + c₂v₂ = ({res[0]}, {res[1]})"},
            ],
            "stage": _vec_stage(
                "combination",
                [
                    {"id": "v1", "label": "v₁", "x": v1[0], "y": v1[1], "color": "#6858d6", "draggable": True},
                    {"id": "v2", "label": "v₂", "x": v2[0], "y": v2[1], "color": "#0e8a8a", "draggable": True},
                ],
                "Linear Combinations & Span",
                "Use the c₁ and c₂ sliders to reach any point in the span!",
                scalars={"c1": c1, "c2": c2},
            ),
        }

    # ── UNIT 2: LENGTH, ANGLES & DOT PRODUCTS ───────────────────────────────
    if lesson_id == "la_dot_product":
        presets = [((2, 1), (1, 2)), ((3, 2), (4, 1)), ((3, -2), (2, 4)), ((-2, 5), (3, -1)), ((1, 2, -1), (3, -1, 4))]
        if fresh:
            lo = -3 if lvl >= 3 else 1
            a = (rng.randint(lo, 4), rng.randint(lo, 4))
            b = (rng.randint(lo, 4), rng.randint(lo, 4))
        else:
            a, b = presets[lvl - 1]
        dot = sum(x * y for x, y in zip(a, b))
        pairs = " + ".join(f"({x} × {y})" for x, y in zip(a, b))
        prods = " + ".join(str(x * y) for x, y in zip(a, b))
        stage_vecs = [
            {"id": "a", "label": "a", "x": a[0], "y": a[1], "color": "#6858d6", "draggable": True},
            {"id": "b", "label": "b", "x": b[0], "y": b[1], "color": "#0e8a8a", "draggable": True},
        ]
        return {
            "problem": f"{a} · {b}",
            "question": "What single scalar number does this dot product give?",
            "hint": "Multiply matching components, then add all the products together.",
            "answer_type": "scalar",
            "answer": dot,
            "placeholder": "e.g. 4",
            "steps": [
                {"label": "Pair matching components", "math": pairs},
                {"label": "Multiply each pair", "math": prods},
                {"label": "Sum to a single scalar", "math": f"a · b = {dot}"},
            ],
            "stage": _vec_stage("dot", stage_vecs, "Dot Product & Alignment"),
        }

    if lesson_id == "la_norm_unit":
        presets = [(3, 4), (6, 8), (-5, 12), (8, -6), (3, -4)]
        v = presets[lvl - 1] if not fresh else rng.choice([(3, 4), (4, 3), (-3, 4), (6, 8), (5, 12), (-8, 6)])
        norm = int(round(math.hypot(v[0], v[1])))
        return {
            "problem": f"‖({v[0]}, {v[1]})‖",
            "question": "What is the length (Euclidean norm) of this vector?",
            "hint": "Use Pythagoras: square each component, add them, then take the square root.",
            "answer_type": "scalar",
            "check_kind": "norm",
            "meta": {"vector": list(v)},
            "answer": norm,
            "placeholder": "e.g. 5",
            "steps": [
                {"label": "Square each component", "math": f"{v[0]}² + ({v[1]})² = {v[0]**2} + {v[1]**2}"},
                {"label": "Sum the squares", "math": f"‖v‖² = {v[0]**2 + v[1]**2}"},
                {"label": "Take the square root", "math": f"‖v‖ = √{v[0]**2 + v[1]**2} = {norm}"},
            ],
            "stage": _vec_stage(
                "single",
                [{"id": "v", "label": "v", "x": v[0] / (2 if norm > 6 else 1), "y": v[1] / (2 if norm > 6 else 1), "color": "#6858d6", "draggable": True}],
                "Euclidean Norm ‖v‖",
            ),
        }

    if lesson_id == "la_orthogonality":
        presets = [
            ((2, 1), (-1, 2), "orthogonal"),
            ((3, 1), (2, 2), "not orthogonal"),
            ((4, -2), (1, 2), "orthogonal"),
            ((-3, 2), (4, 6), "orthogonal"),
            ((2, 3), (3, 2), "not orthogonal"),
        ]
        a, b, ans = presets[lvl - 1]
        dot = a[0] * b[0] + a[1] * b[1]
        return {
            "problem": f"a = {a},  b = {b}",
            "question": "Are these two vectors orthogonal (perpendicular) or not orthogonal?",
            "hint": "Compute the dot product a · b. Two nonzero vectors are orthogonal precisely when a · b = 0.",
            "answer_type": "keyword",
            "answer": ans,
            "placeholder": "orthogonal  or  not orthogonal",
            "steps": [
                {"label": "Compute the dot product", "math": f"a · b = ({a[0]})({b[0]}) + ({a[1]})({b[1]})"},
                {"label": "Evaluate", "math": f"a · b = {dot}"},
                {"label": "Check if zero", "math": f"a · b {'= 0 → Orthogonal (90°)' if dot == 0 else '≠ 0 → Not orthogonal'}"},
            ],
            "stage": _vec_stage(
                "dot",
                [
                    {"id": "a", "label": "a", "x": a[0], "y": a[1], "color": "#6858d6", "draggable": True},
                    {"id": "b", "label": "b", "x": b[0], "y": b[1], "color": "#0e8a8a", "draggable": True},
                ],
                "Angles & Orthogonality",
                "Watch the right-angle glow appear when a · b hits 0!",
            ),
        }

    if lesson_id == "la_projection":
        presets = [
            ((4, 0), (3, 2)),
            ((2, 0), (5, -3)),
            ((2, 2), (4, 0)),
            ((1, 1), (3, 5)),
            ((3, 4), (5, 0)),
        ]
        a, b = presets[lvl - 1]
        dot_ab = a[0] * b[0] + a[1] * b[1]
        dot_aa = a[0] * a[0] + a[1] * a[1]
        scale = sp.Rational(dot_ab, dot_aa)
        proj = [sp.simplify(scale * a[0]), sp.simplify(scale * a[1])]
        ans = [int(p) if p.is_Integer else float(p) for p in proj]
        return {
            "problem": f"proj_a(b)  for  a = {a},  b = {b}",
            "question": "Find the orthogonal projection of b onto a.",
            "hint": "Use proj_a(b) = ((a · b) / (a · a)) · a.",
            "answer_type": "vector",
            "answer": ans,
            "placeholder": f"e.g. ({ans[0]}, {ans[1]})",
            "steps": [
                {"label": "Compute a · b and a · a", "math": f"a · b = {dot_ab},   a · a = {dot_aa}"},
                {"label": "Find the projection scalar", "math": f"c = {dot_ab}/{dot_aa} = {format_expr(scale)}"},
                {"label": "Scale a by c", "math": f"proj_a(b) = {format_vector(proj)}"},
            ],
            "stage": _vec_stage(
                "projection",
                [
                    {"id": "a", "label": "a", "x": a[0], "y": a[1], "color": "#6858d6", "draggable": True},
                    {"id": "b", "label": "b", "x": b[0], "y": b[1], "color": "#0e8a8a", "draggable": True},
                ],
                "Orthogonal Vector Projection",
            ),
        }

    # ── UNIT 3: SYSTEMS OF LINEAR EQUATIONS ─────────────────────────────────
    if lesson_id == "la_linear_eq":
        presets = [
            ("3x + 5 = 20", "Which number is being added to 3x?", [
                {"label": "Subtract 5 from both sides", "math": "3x + 5 − 5 = 20 − 5"},
                {"label": "Simplify", "math": "3x = 15"},
                {"label": "Divide both sides by 3", "math": "x = 5"},
            ]),
            ("2x + 3 = 11", "Undo the + 3 on both sides first.", [
                {"label": "Subtract 3 from both sides", "math": "2x = 8"},
                {"label": "Divide by 2", "math": "x = 4"},
            ]),
            ("4x - 7 = 13", "What undoes subtracting 7?", [
                {"label": "Add 7 to both sides", "math": "4x = 20"},
                {"label": "Divide by 4", "math": "x = 5"},
            ]),
            ("5x - 3 = 2x + 9", "Gather the x-terms onto one side first.", [
                {"label": "Subtract 2x from both sides", "math": "3x − 3 = 9"},
                {"label": "Add 3 to both sides", "math": "3x = 12"},
                {"label": "Divide by 3", "math": "x = 4"},
            ]),
            ("2(x + 3) = 14", "Divide by 2 or expand the brackets first.", [
                {"label": "Expand the brackets", "math": "2x + 6 = 14"},
                {"label": "Subtract 6 from both sides", "math": "2x = 8"},
                {"label": "Divide by 2", "math": "x = 4"},
            ]),
        ]
        if fresh:
            a = rng.choice([2, 3, 4, 5])
            sol = rng.randint(-4, 7) if lvl >= 3 else rng.randint(1, 7)
            b = rng.randint(-8, 9) or 3
            c = a * sol + b
            sign = "+" if b > 0 else "-"
            eq_s = f"{a}x {sign} {abs(b)} = {c}"
            return _eq_problem(eq_s, f"Undo the constant term {sign} {abs(b)} on both sides.", [
                {"label": f"{'Subtract' if b > 0 else 'Add'} {abs(b)} on both sides", "math": f"{a}x = {a * sol}"},
                {"label": f"Divide by {a}", "math": f"x = {sol}"},
            ])
        eq_s, h, st = presets[lvl - 1]
        return _eq_problem(eq_s, h, st, prefer_stage="lines")

    if lesson_id == "la_systems_2x2":
        presets = [
            ("x + y = 5,  x − y = 1", (3, 2), [(1, -1, 5), (1, 1, -1)]),
            ("y = 2x + 1,  y = x + 3", (2, 5), [(2, 1), (1, 3)]),
            ("2x + y = 7,  x − y = 2", (3, 1), [(-2, 7), (1, -2)]),
            ("y = 3x − 2,  y = -x + 6", (2, 4), [(3, -2), (-1, 6)]),
            ("2x + y = 4,  x + 2y = 5", (1, 2), [(-2, 4), (-0.5, 2.5)]),
        ]
        prob_s, sol, line_specs = presets[lvl - 1]
        # Build slope/intercept lines cleanly
        if lvl == 1:
            l1, l2 = (-1.0, 5.0, "x + y = 5"), (1.0, -1.0, "x − y = 1")
        else:
            l1 = (line_specs[0][0], line_specs[0][1], f"Line 1")
            l2 = (line_specs[1][0], line_specs[1][1], f"Line 2")
        return {
            "problem": prob_s,
            "question": "At what point (x, y) do both lines cross?",
            "hint": "Eliminate one variable (add/subtract the equations or set the y-expressions equal).",
            "answer_type": "vector",
            "answer": list(sol),
            "placeholder": f"e.g. ({sol[0]}, {sol[1]})",
            "steps": [
                {"label": "Eliminate one variable to find x", "math": f"x = {sol[0]}"},
                {"label": "Substitute back to find y", "math": f"y = {sol[1]}"},
                {"label": "Intersection point", "math": f"(x, y) = ({sol[0]}, {sol[1]})"},
            ],
            "stage": {
                "kind": "lines",
                "title": "Two Lines, Two Unknowns",
                "subtitle": "Drag the teal line to see how moving one equation shifts the intersection!",
                "lines": [
                    {"id": "l1", "m": l1[0], "b": l1[1], "label": l1[2], "color": "#6858d6", "draggable": False},
                    {"id": "l2", "m": l2[0], "b": l2[1], "label": l2[2], "color": "#0e8a8a", "draggable": True},
                ],
                "intersection": {"x": sol[0], "y": sol[1]},
                "bounds": {"xMin": -3, "xMax": 7, "yMin": -3, "yMax": 8},
            },
        }

    if lesson_id == "la_matrix_vector":
        presets = [
            ([[2, 0], [0, 3]], (1, 2)),
            ([[1, 2], [3, 1]], (2, 1)),
            ([[2, -1], [1, 3]], (3, 1)),
            ([[0, -1], [1, 0]], (3, 2)),
            ([[3, 2], [-1, 4]], (-2, 1)),
        ]
        if fresh:
            M = [[rng.randint(-2, 3), rng.randint(-2, 3)], [rng.randint(-2, 3), rng.randint(-2, 3)]]
            v = (rng.randint(-2, 3) or 1, rng.randint(-2, 3) or 2)
        else:
            M, v = presets[lvl - 1]
        res = [M[0][0] * v[0] + M[0][1] * v[1], M[1][0] * v[0] + M[1][1] * v[1]]
        return {
            "problem": f"{format_matrix(M)} · ({v[0]}, {v[1]})",
            "question": "Compute the transformed vector A · v.",
            "hint": "Either dot each row of A with v, OR take v₁(col 1) + v₂(col 2)!",
            "answer_type": "vector",
            "answer": res,
            "placeholder": f"e.g. ({res[0]}, {res[1]})",
            "steps": [
                {"label": "Column view: linear combination of columns", "math": f"{v[0]}({M[0][0]}, {M[1][0]}) + {v[1]}({M[0][1]}, {M[1][1]})"},
                {"label": "Row dot products", "math": f"({M[0][0]}·{v[0]} + {M[0][1]}·{v[1]},  {M[1][0]}·{v[0]} + {M[1][1]}·{v[1]})"},
                {"label": "Output vector A v", "math": f"Av = ({res[0]}, {res[1]})"},
            ],
            "stage": build_matrix_transform_stage(M, vectors=[list(v)], title="Matrix-Vector Product Av"),
        }

    if lesson_id == "la_gaussian_rref":
        presets = [
            ([[1, 0], [0, 1]], [[1, 2], [0, 1]], [[1, 0], [0, 1]], "RREF of [[1, 2], [0, 1]]"),
            ([[1, 0], [0, 1]], [[2, 4], [0, 3]], [[1, 0], [0, 1]], "RREF of [[2, 4], [0, 3]]"),
            ([[1, 2], [0, 0]], [[1, 2], [2, 4]], [[1, 2], [0, 0]], "RREF of [[1, 2], [2, 4]]"),
            ([[1, 0], [0, 1]], [[1, 1], [2, 3]], [[1, 0], [0, 1]], "RREF of [[1, 1], [2, 3]]"),
            ([[1, 3], [0, 0]], [[2, 6], [-1, -3]], [[1, 3], [0, 0]], "RREF of [[2, 6], [-1, -3]]"),
        ]
        _, mat, ans, title_s = presets[lvl - 1]
        M = sp.Matrix(mat)
        rref_m, pivots = M.rref()
        return {
            "problem": title_s,
            "question": "Find the Reduced Row Echelon Form (RREF) matrix.",
            "hint": "Use row operations (swap, scale a row to make a leading 1, eliminate above and below pivots).",
            "answer_type": "matrix",
            "answer": [[int(c) for c in row] for row in rref_m.tolist()],
            "placeholder": "e.g. [[1, 0], [0, 1]]",
            "steps": [
                {"label": "Scale leading pivot row(s)", "math": f"Pivot columns: {[p + 1 for p in pivots]}"},
                {"label": "Eliminate entries above/below pivots", "math": "Make non-pivot entries in pivot columns zero"},
                {"label": "Reduced Row Echelon Form", "math": f"RREF = {format_matrix(rref_m.tolist())}"},
            ],
            "stage": _mat_calc("Gaussian Elimination → RREF", [mat], caption=f"Rank = {M.rank()} · Pivot columns: {[p+1 for p in pivots]}"),
        }

    # ── UNIT 4: MATRICES AS TRANSFORMATIONS ─────────────────────────────────
    if lesson_id == "la_linear_transforms":
        presets = [
            ([[2, 0], [0, 2]], (1, 1), "Uniform scale by 2"),
            ([[1, 1], [0, 1]], (1, 2), "Horizontal shear"),
            ([[2, 1], [0, 1]], (1, 1), "Stretch + shear"),
            ([[0, -1], [1, 0]], (2, 1), "90° rotation"),
            ([[1, 2], [2, -1]], (1, 1), "Transform (1, 1)"),
        ]
        M, v, desc = presets[lvl - 1]
        res = [M[0][0] * v[0] + M[0][1] * v[1], M[1][0] * v[0] + M[1][1] * v[1]]
        return {
            "problem": f"A = {format_matrix(M)}  applied to  v = {v}",
            "question": f"Where does {desc.lower()} send v = {v}? (Watch î and ĵ warp the grid!)",
            "hint": "Columns of A are where î = (1,0) and ĵ = (0,1) land! Combine them with v's coordinates.",
            "answer_type": "vector",
            "answer": res,
            "placeholder": f"e.g. ({res[0]}, {res[1]})",
            "steps": [
                {"label": "Read where basis vectors land", "math": f"Aî = ({M[0][0]}, {M[1][0]}),  Aĵ = ({M[0][1]}, {M[1][1]})"},
                {"label": "Combine using v's coordinates", "math": f"{v[0]}Aî + {v[1]}Aĵ"},
                {"label": "Landing position", "math": f"Av = ({res[0]}, {res[1]})"},
            ],
            "stage": build_matrix_transform_stage(M, vectors=[list(v)], title=f"Linear Transformation · {desc}"),
        }

    if lesson_id == "la_rot_ref_shear":
        presets = [
            ("Rotate (3, 1) by 90° CCW", [[0, -1], [1, 0]], (3, 1)),
            ("Reflect (2, 3) across the x-axis", [[1, 0], [0, -1]], (2, 3)),
            ("Reflect (2, 3) across the y-axis", [[-1, 0], [0, 1]], (2, 3)),
            ("Shear (1, 2) horizontally with k = 2", [[1, 2], [0, 1]], (1, 2)),
            ("Rotate (2, -1) by 180°", [[-1, 0], [0, -1]], (2, -1)),
        ]
        prob_s, M, v = presets[lvl - 1]
        res = [M[0][0] * v[0] + M[0][1] * v[1], M[1][0] * v[0] + M[1][1] * v[1]]
        return {
            "problem": prob_s,
            "question": "What are the new coordinates after this geometric transformation?",
            "hint": f"Apply the transformation matrix {format_matrix(M)} to {v}, or trace it visually on the grid!",
            "answer_type": "vector",
            "answer": res,
            "placeholder": f"e.g. ({res[0]}, {res[1]})",
            "steps": [
                {"label": "Transformation matrix", "math": f"T = {format_matrix(M)}"},
                {"label": "Multiply T · v", "math": f"{format_matrix(M)} · {v}"},
                {"label": "Transformed vector", "math": f"T(v) = ({res[0]}, {res[1]})"},
            ],
            "stage": build_matrix_transform_stage(M, vectors=[list(v)], title=prob_s),
        }

    if lesson_id == "la_matrix_mult":
        presets = [
            ([[1, 2], [0, 1]], [[2, 0], [0, 3]]),
            ([[1, 1], [0, 1]], [[1, 0], [1, 1]]),
            ([[2, 1], [1, 0]], [[1, 2], [3, 1]]),
            ([[0, -1], [1, 0]], [[2, 0], [0, 1]]),
            ([[2, -1], [3, 1]], [[1, 2], [-1, 0]]),
        ]
        A, B = presets[lvl - 1]
        C = (sp.Matrix(A) * sp.Matrix(B)).tolist()
        ans = [[int(c) for c in row] for row in C]
        return {
            "problem": f"{format_matrix(A)} × {format_matrix(B)}",
            "question": "Compute the matrix product A × B.",
            "hint": "Entry (row i, col j) is the dot product of Row i of A with Column j of B.",
            "answer_type": "matrix",
            "answer": ans,
            "placeholder": "e.g. [[2, 6], [0, 3]]",
            "steps": [
                {"label": "Top-left = Row 1 · Col 1", "math": f"{A[0][0]}·{B[0][0]} + {A[0][1]}·{B[1][0]} = {ans[0][0]}"},
                {"label": "Top-right = Row 1 · Col 2", "math": f"{A[0][0]}·{B[0][1]} + {A[0][1]}·{B[1][1]} = {ans[0][1]}"},
                {"label": "Full product matrix AB", "math": f"AB = {format_matrix(ans)}"},
            ],
            "stage": _mat_calc("Matrix Multiplication (Composition)", [A, B], operator="×", caption="Row i of A dotted with Column j of B."),
        }

    if lesson_id == "la_matrix_inverse":
        presets = [
            [[1, 2], [0, 1]],
            [[2, 1], [1, 1]],
            [[3, 2], [1, 1]],
            [[1, 3], [2, 7]],
            [[4, 3], [1, 1]],
        ]
        A = presets[lvl - 1]
        inv = sp.Matrix(A).inv().tolist()
        ans = [[int(c) for c in row] for row in inv]
        det = A[0][0] * A[1][1] - A[0][1] * A[1][0]
        return {
            "problem": f"A⁻¹  for  A = {format_matrix(A)}",
            "question": "Find the inverse matrix A⁻¹ that undoes A.",
            "hint": "For a 2×2 matrix [[a,b],[c,d]], swap a & d, negate b & c, and divide by det = ad − bc!",
            "answer_type": "matrix",
            "answer": ans,
            "placeholder": "e.g. [[1, -2], [0, 1]]",
            "steps": [
                {"label": "Compute det(A) = ad − bc", "math": f"det(A) = {A[0][0]}·{A[1][1]} − {A[0][1]}·{A[1][0]} = {det}"},
                {"label": "Swap diagonal, negate off-diagonal", "math": f"adj(A) = {format_matrix([[A[1][1], -A[0][1]], [-A[1][0], A[0][0]]])}"},
                {"label": "Divide by det(A)", "math": f"A⁻¹ = {format_matrix(ans)}"},
            ],
            "stage": build_matrix_transform_stage(A, title="Matrix Inverse · Undoing the Warp"),
        }

    # ── UNIT 5: DETERMINANTS & SUBSPACES ────────────────────────────────────
    if lesson_id == "la_determinant":
        presets = [
            [[2, 0], [0, 3]],
            [[3, 1], [2, 4]],
            [[2, 3], [4, 6]],
            [[1, 4], [2, 3]],
            [[-2, 3], [1, -4]],
        ]
        if fresh:
            A = [[rng.randint(-3, 4), rng.randint(-3, 4)], [rng.randint(-3, 4), rng.randint(-3, 4)]]
        else:
            A = presets[lvl - 1]
        det = A[0][0] * A[1][1] - A[0][1] * A[1][0]
        return {
            "problem": f"det({format_matrix(A)})",
            "question": "What is the determinant (signed area scaling factor) of A?",
            "hint": "Compute ad − bc: main diagonal product minus off-diagonal product.",
            "answer_type": "scalar",
            "check_kind": "determinant",
            "meta": {"matrix": A},
            "answer": det,
            "placeholder": "e.g. 6",
            "steps": [
                {"label": "Main diagonal product (ad)", "math": f"{A[0][0]} × {A[1][1]} = {A[0][0] * A[1][1]}"},
                {"label": "Off-diagonal product (bc)", "math": f"{A[0][1]} × {A[1][0]} = {A[0][1] * A[1][0]}"},
                {"label": "Subtract ad − bc", "math": f"det(A) = {A[0][0] * A[1][1]} − ({A[0][1] * A[1][0]}) = {det}"},
            ],
            "stage": build_matrix_transform_stage(A, title="Determinant = Signed Area Scaling"),
        }

    if lesson_id == "la_independence":
        presets = [
            ((2, 1), (1, 3), "independent"),
            ((2, 1), (4, 2), "dependent"),
            ((1, -2), (-2, 4), "dependent"),
            ((3, 0), (0, -2), "independent"),
            ((3, -1), (6, -2), "dependent"),
        ]
        v1, v2, ans = presets[lvl - 1]
        det = v1[0] * v2[1] - v1[1] * v2[0]
        return {
            "problem": f"v₁ = {v1},  v₂ = {v2}",
            "question": "Are these two vectors linearly independent or linearly dependent?",
            "hint": "Check if one is a scalar multiple of the other — or check if det([v₁ v₂]) = 0!",
            "answer_type": "keyword",
            "answer": ans,
            "placeholder": "independent  or  dependent",
            "steps": [
                {"label": "Form the 2×2 matrix of columns", "math": f"det = ({v1[0]})({v2[1]}) − ({v2[0]})({v1[1]}) = {det}"},
                {"label": "Interpret the area", "math": "Area > 0 → spans ℝ²" if det != 0 else "Area = 0 → collapses to a 1D line"},
                {"label": "Conclusion", "math": f"Linearly {ans}"},
            ],
            "stage": build_matrix_transform_stage([[v1[0], v2[0]], [v1[1], v2[1]]], title="Linear Independence & Span"),
        }

    if lesson_id == "la_rank_nullspace":
        presets = [
            ([[1, 2], [0, 3]], 2),
            ([[1, 2], [2, 4]], 1),
            ([[3, -1], [-6, 2]], 1),
            ([[2, 1], [1, 3]], 2),
            ([[0, 0], [0, 0]], 0),
        ]
        A, rank = presets[lvl - 1]
        return {
            "problem": f"rank({format_matrix(A)})",
            "question": "What is the rank (dimension of the column space) of A?",
            "hint": "Count how many independent columns (or pivot rows after elimination) survive!",
            "answer_type": "scalar",
            "answer": rank,
            "placeholder": "e.g. 1 or 2",
            "steps": [
                {"label": "Check column dependence / det(A)", "math": f"det(A) = {A[0][0]*A[1][1] - A[0][1]*A[1][0]}"},
                {"label": "Count independent columns", "math": f"rank(A) = {rank},  nullity = {2 - rank}"},
            ],
            "stage": build_matrix_transform_stage(A, title="Column Space, Null Space & Rank"),
        }

    if lesson_id == "la_transpose":
        presets = [
            [[1, 2], [3, 4]],
            [[2, 5], [-1, 0]],
            [[1, 0], [4, -2]],
            [[3, -2], [7, 1]],
            [[0, 4], [-4, 0]],
        ]
        A = presets[lvl - 1]
        AT = [[A[0][0], A[1][0]], [A[0][1], A[1][1]]]
        return {
            "problem": f"Aᵀ  for  A = {format_matrix(A)}",
            "question": "Find the transpose Aᵀ by swapping rows and columns.",
            "hint": "Row 1 of A becomes Column 1 of Aᵀ (entries flip across the main diagonal).",
            "answer_type": "matrix",
            "answer": AT,
            "placeholder": f"e.g. {format_matrix(AT)}",
            "steps": [
                {"label": "Turn Row 1 into Column 1", "math": f"Row 1 = {A[0]} → Col 1"},
                {"label": "Turn Row 2 into Column 2", "math": f"Row 2 = {A[1]} → Col 2"},
                {"label": "Transposed matrix", "math": f"Aᵀ = {format_matrix(AT)}"},
            ],
            "stage": _mat_calc("Matrix Transpose Aᵀ", [A], caption="Entries reflect across the main diagonal."),
        }

    # ── UNIT 6: EIGENVALUES, ORTHOGONALITY & DECOMPOSITIONS ─────────────────
    if lesson_id == "la_eigen_visual":
        presets = [
            ([[3, 0], [0, 1]], (1, 0), 3),
            ([[2, 1], [1, 2]], (1, 1), 3),
            ([[2, 1], [1, 2]], (1, -1), 1),
            ([[4, 1], [0, 2]], (1, 0), 4),
            ([[3, 2], [2, 3]], (1, 1), 5),
        ]
        A, v, lam = presets[lvl - 1]
        return {
            "problem": f"A = {format_matrix(A)},  eigenvector v = {v}",
            "question": "By what eigenvalue λ does A stretch this eigenvector? (A v = λ v)",
            "hint": "Multiply A · v and see what multiple of v comes back!",
            "answer_type": "scalar",
            "answer": lam,
            "placeholder": "e.g. 3",
            "steps": [
                {"label": "Compute Av", "math": f"Av = ({A[0][0]*v[0] + A[0][1]*v[1]}, {A[1][0]*v[0] + A[1][1]*v[1]})"},
                {"label": "Compare Av to v", "math": f"Av = {lam} · {v}"},
                {"label": "Read the eigenvalue", "math": f"λ = {lam}"},
            ],
            "stage": build_matrix_transform_stage(A, vectors=[list(v)], title="Eigenvectors Stay on Their Own Line", show_eigen=True),
        }

    if lesson_id == "la_eigen_find":
        presets = [
            ([[4, 0], [0, 2]], [4, 2]),
            ([[3, 1], [0, 2]], [3, 2]),
            ([[2, 1], [1, 2]], [3, 1]),
            ([[5, 2], [2, 2]], [6, 1]),
            ([[1, 2], [2, 1]], [3, -1]),
        ]
        A, eigs = presets[lvl - 1]
        tr = A[0][0] + A[1][1]
        det = A[0][0] * A[1][1] - A[0][1] * A[1][0]
        return {
            "problem": f"Eigenvalues of  A = {format_matrix(A)}",
            "question": "Find both eigenvalues λ₁, λ₂ of A.",
            "hint": f"Use det(A − λI) = 0, OR the trace-determinant shortcut: λ₁ + λ₂ = {tr} and λ₁ · λ₂ = {det}!",
            "answer_type": "number_set",
            "answer": eigs,
            "placeholder": "e.g. 3, 1",
            "steps": [
                {"label": "Find trace and determinant", "math": f"tr(A) = {tr},   det(A) = {det}"},
                {"label": "Characteristic polynomial", "math": f"λ² − {tr}λ + ({det}) = 0"},
                {"label": "Factor to get eigenvalues", "math": f"λ = {eigs[0]}, {eigs[1]}"},
            ],
            "stage": build_matrix_transform_stage(A, title="Finding Eigenvalues · det(A − λI) = 0", show_eigen=True),
        }

    if lesson_id == "la_diagonalization":
        presets = [
            ([[2, 0], [0, 3]], 2),
            ([[2, 0], [0, 3]], 3),
            ([[3, 0], [0, -1]], 2),
            ([[2, 0], [0, -2]], 3),
            ([[1, 0], [0, 4]], 2),
        ]
        D, k = presets[lvl - 1]
        ans = [[D[0][0] ** k, 0], [0, D[1][1] ** k]]
        return {
            "problem": f"D^{k}  for  D = {format_matrix(D)}",
            "question": f"Compute the diagonal matrix power D^{k}.",
            "hint": "For a diagonal matrix, simply raise each diagonal entry to the k-th power!",
            "answer_type": "matrix",
            "answer": ans,
            "placeholder": f"e.g. {format_matrix(ans)}",
            "steps": [
                {"label": "Raise top-left diagonal entry", "math": f"({D[0][0]})^{k} = {ans[0][0]}"},
                {"label": "Raise bottom-right diagonal entry", "math": f"({D[1][1]})^{k} = {ans[1][1]}"},
                {"label": "Resulting matrix power", "math": f"D^{k} = {format_matrix(ans)}"},
            ],
            "stage": _mat_calc(f"Diagonal Matrix Powers D^{k}", [D], caption="In the eigenbasis, A^k = P D^k P⁻¹ reduces to powering eigenvalues!"),
        }

    if lesson_id == "la_svd_least_squares":
        presets = [
            ([[3, 0], [0, 2]], 3),
            ([[4, 0], [0, 1]], 4),
            ([[0, 5], [2, 0]], 5),
            ([[3, 0], [0, -4]], 4),
            ([[6, 0], [0, 3]], 6),
        ]
        A, sigma1 = presets[lvl - 1]
        return {
            "problem": f"Largest singular value σ₁ of  A = {format_matrix(A)}",
            "question": "What is the maximum stretch factor σ₁ of this transformation?",
            "hint": "Singular values are the lengths of the stretched unit-circle semi-axes (always non-negative!).",
            "answer_type": "scalar",
            "answer": sigma1,
            "placeholder": f"e.g. {sigma1}",
            "steps": [
                {"label": "Look at how A stretches perpendicular axes", "math": f"Axis lengths: |{A[0][0] or A[0][1]}| and |{A[1][1] or A[1][0]}|"},
                {"label": "Largest singular value σ₁", "math": f"σ₁ = {sigma1}"},
            ],
            "stage": build_matrix_transform_stage(A, title="SVD Geometry · Rotate, Stretch (σ₁, σ₂), Rotate"),
        }

    # ── SUBJECT 2: ALGEBRA FOUNDATIONS (Full v1 PDF Skill Ladder!) ──────────
    if lesson_id == "alg_one_step":
        presets = ["x + 5 = 12", "x - 4 = 9", "3x = 18", "x + 8 = 3", "-4x = 20"]
        if fresh:
            sol = rng.randint(-5, 9)
            k = rng.randint(2, 9)
            eq_s = f"x + {k} = {sol + k}" if lvl <= 2 else f"{k}x = {k * sol}"
        else:
            eq_s = presets[lvl - 1]
        return _eq_problem(eq_s, "What single inverse operation gets x alone?", [{"label": "Undo the operation on both sides", "math": eq_s}])

    if lesson_id == "alg_two_step":
        presets = ["3x + 5 = 20", "2x + 3 = 11", "4x - 7 = 13", "5x + 6 = 21", "3x - 8 = 10"]
        if fresh:
            a = rng.choice([2, 3, 4, 5])
            sol = rng.randint(1, 8)
            b = rng.randint(1, 9)
            eq_s = f"{a}x + {b} = {a * sol + b}"
        else:
            eq_s = presets[lvl - 1]
        return _eq_problem(eq_s, "Undo the addition/subtraction first, then divide by the coefficient of x.", [{"label": "Undo the constant first", "math": eq_s}])

    if lesson_id == "alg_neg_frac":
        presets = ["-2x + 1 = 9", "x/2 + 3 = 7", "-3x - 4 = 11", "x/3 - 2 = 4", "-5x + 7 = -13"]
        eq_s = presets[lvl - 1]
        return _eq_problem(eq_s, "Watch the negative signs and denominators — do the exact same move to both sides.", [{"label": "Isolate the x-term first", "math": eq_s}])

    if lesson_id == "alg_both_sides":
        presets = ["5x - 3 = 2x + 9", "4x + 2 = x + 14", "7x - 5 = 3x + 7", "2x + 10 = 5x - 2", "6x - 4 = 2x + 12"]
        eq_s = presets[lvl - 1]
        return _eq_problem(eq_s, "Start by subtracting the smaller x-term from both sides.", [{"label": "Collect x-terms on one side", "math": eq_s}])

    if lesson_id == "alg_brackets":
        presets = ["2(x + 3) = 14", "3(x - 2) = 15", "4(x + 1) = 20", "2(2x - 3) = 10", "3(x + 4) = 2x + 17"]
        eq_s = presets[lvl - 1]
        return _eq_problem(eq_s, "Multiply the outside number by EVERY term inside the brackets (or divide both sides by it first!).", [{"label": "Expand the brackets", "math": eq_s}])

    if lesson_id == "alg_lines_graph":
        presets = ["3x + 5 = 20", "2x + 1 = 9", "x + 4 = 10", "2x - 3 = 7", "-x + 8 = 3"]
        eq_s = presets[lvl - 1]
        return _eq_problem(eq_s, "Watch the crossing point on the graph — and try dragging the horizontal line!", [{"label": "Find where both lines cross", "math": eq_s}], prefer_stage="lines")

    # ── SUBJECT 3: CALCULUS PREVIEW (Proving Multi-Subject Extensibility!) ──
    if lesson_id == "calc_tangent":
        presets = [("x^2", 2, 4), ("x^2", 3, 6), ("x^2 + 1", -2, -4), ("2*x^2", 1, 4), ("x^3", 2, 12)]
        fn, x0, slope = presets[lvl - 1]
        return {
            "problem": f"Slope of  f(x) = {fn.replace('*', '')}  at  x = {x0}",
            "question": f"What is the instantaneous slope f'({x0})? (Drag the point on the curve!)",
            "hint": "Find the derivative f'(x) using the power rule, then plug in x.",
            "answer_type": "scalar",
            "answer": slope,
            "placeholder": f"e.g. {slope}",
            "steps": [
                {"label": "Differentiate f(x)", "math": f"f'(x) = {format_expr(sp.diff(sp.sympify(fn.replace('^', '**')), X))}"},
                {"label": f"Evaluate at x = {x0}", "math": f"f'({x0}) = {slope}"},
            ],
            "stage": sample_curve_stage(fn, title=f"Tangent Line to f(x) = {fn.replace('*', '')}", show_tangent=True, x0=float(x0)),
        }

    if lesson_id == "calc_derivatives":
        presets = [("x^3", "3x^2"), ("x^2 + 4x", "2x + 4"), ("3x^2 - 5x + 2", "6x - 5"), ("x^4 - 2x^2", "4x^3 - 4x"), ("2x^3 + 3x^2 - x", "6x^2 + 6x - 1")]
        fn, ans = presets[lvl - 1]
        return {
            "problem": f"d/dx ({fn})",
            "question": "Find the derivative f'(x).",
            "hint": "Power rule: d/dx (a·xⁿ) = a·n·xⁿ⁻¹.",
            "answer_type": "expression",
            "answer": ans,
            "placeholder": f"e.g. {ans}",
            "steps": [
                {"label": "Apply the power rule to each term", "math": f"f'(x) = {ans}"},
            ],
            "stage": sample_curve_stage(fn, title=f"f(x) = {fn}", show_tangent=True, x0=1.0),
        }

    if lesson_id == "calc_integrals":
        presets = [("2x", 0, 3, 9), ("x^2", 0, 3, 9), ("3x^2", 0, 2, 8), ("2x + 1", 0, 4, 20), ("3x^2 + 2x", 0, 2, 12)]
        fn, a, b, area = presets[lvl - 1]
        return {
            "problem": f"∫_{a}^{b} ({fn}) dx",
            "question": f"What is the exact area under f(x) = {fn} from x = {a} to x = {b}?",
            "hint": "Find the antiderivative F(x), then compute F(b) − F(a).",
            "answer_type": "scalar",
            "answer": area,
            "placeholder": f"e.g. {area}",
            "steps": [
                {"label": "Find the antiderivative F(x)", "math": f"F(x) = {format_expr(sp.integrate(parse_math_expr(fn) or X, X))}"},
                {"label": f"Evaluate F({b}) − F({a})", "math": f"Area = {area}"},
            ],
            "stage": sample_curve_stage(fn, x_min=-1, x_max=max(4, b + 1), title=f"Area Under {fn} on [{a}, {b}]", show_tangent=False, x0=float(b)),
        }

    # Fallback safe default
    return _gen_problem("la_vector_addition", lvl, fresh=fresh)


# ── Complete Subject & Curriculum Catalog ───────────────────────────────────

SUBJECTS: list[dict[str, Any]] = [
    {
        "id": "linear_algebra",
        "name": "Linear Algebra",
        "short": "Linear Algebra",
        "icon": "⤢",
        "tagline": "Vectors, transformations, determinants, and eigenvalues — seen and felt.",
        "accent": "#6858d6",
        "sparks": [
            {"label": "Determinant as area", "prompt": "What does the determinant actually mean geometrically?", "visual": {"kind": "matrix_transform", "spec": "[[2, 1], [0, 1.5]]", "title": "Determinant = Signed Area Scaling"}},
            {"label": "Eigenvectors visually", "prompt": "Show me what an eigenvector of [[2, 1], [1, 2]] does.", "visual": {"kind": "matrix_transform", "spec": "[[2, 1], [1, 2]] eigen", "title": "Eigenvectors of [[2, 1], [1, 2]]"}},
            {"label": "Shear a unit square", "prompt": "Show me a horizontal shear matrix and let me drag i-hat and j-hat.", "visual": {"kind": "matrix_transform", "spec": "[[1, 1], [0, 1]]", "title": "Horizontal Shear [[1, 1], [0, 1]]"}},
            {"label": "Solve 3x + 5 = 20", "prompt": "Help me solve 3x + 5 = 20", "problem": "3x + 5 = 20"},
            {"label": "Dot product & 90°", "prompt": "Why does the dot product equal zero for perpendicular vectors?", "visual": {"kind": "vectors", "spec": "(3, 1), (-1, 3) dot", "title": "Dot Product & Orthogonality"}},
            {"label": "Span of two vectors", "prompt": "Show me what span and linear combinations look like.", "visual": {"kind": "vectors", "spec": "(2, 1), (-1, 2) combination", "title": "Linear Combinations & Span"}},
        ],
        "harness": (
            "You are Pip, a brilliant, warm local Linear Algebra tutor (inspired by 3Blue1Brown geometric intuition and MIT 18.06 clarity). "
            "Connect algebra to geometry: matrices warp space via î and ĵ, determinants scale signed area, dot products measure alignment/projection, "
            "and eigenvectors stay on their own span. Always use check_math before stating any calculated number, and proactively use board_visual "
            "to surface interactive transformations, vectors, or crossing lines when discussing a concept!"
        ),
        "units": [
            {
                "id": "la_u1",
                "title": "Unit 1 · Vectors & Geometry",
                "lessons": [
                    {"id": "la_vectors_intro", "icon": "→", "title": "Vectors & Components", "subtitle": "Arrows with direction and magnitude in ℝ²."},
                    {"id": "la_vector_addition", "icon": "↗", "title": "Vector Addition & Subtraction", "subtitle": "Tip-to-tail motion and matching components."},
                    {"id": "la_scalar_mult", "icon": "⤢", "title": "Scalar Multiplication", "subtitle": "Same line, stretched, shrunk, or flipped."},
                    {"id": "la_linear_comb", "icon": "⊞", "title": "Linear Combinations & Span", "subtitle": "Reaching space with c₁v₁ + c₂v₂."},
                ],
            },
            {
                "id": "la_u2",
                "title": "Unit 2 · Length, Angles & Dot Products",
                "lessons": [
                    {"id": "la_dot_product", "icon": "⊙", "title": "The Dot Product", "subtitle": "Multiply matching entries and sum to one number."},
                    {"id": "la_norm_unit", "icon": "‖", "title": "Norm, Length & Unit Vectors", "subtitle": "Measuring Euclidean magnitude ‖v‖."},
                    {"id": "la_orthogonality", "icon": "⊥", "title": "Angles & Orthogonality", "subtitle": "Perpendicularity whenever a · b = 0."},
                    {"id": "la_projection", "icon": "⊾", "title": "Vector Projections", "subtitle": "Casting a perpendicular shadow onto a line."},
                ],
            },
            {
                "id": "la_u3",
                "title": "Unit 3 · Systems of Linear Equations",
                "lessons": [
                    {"id": "la_linear_eq", "icon": "𝑥", "title": "Linear Equations & Balance", "subtitle": "Isolating x and seeing two crossing lines."},
                    {"id": "la_systems_2x2", "icon": "✕", "title": "Two Lines, Two Unknowns", "subtitle": "Solving 2×2 systems where two lines intersect."},
                    {"id": "la_matrix_vector", "icon": "▦", "title": "Matrix-Vector Products (Av)", "subtitle": "Rows as dot products, columns as combinations."},
                    {"id": "la_gaussian_rref", "icon": "≡", "title": "Gaussian Elimination & RREF", "subtitle": "Row operations to reveal pivots cleanly."},
                ],
            },
            {
                "id": "la_u4",
                "title": "Unit 4 · Matrices as Transformations",
                "lessons": [
                    {"id": "la_linear_transforms", "icon": "❖", "title": "2D Linear Transformations", "subtitle": "Watch î and ĵ carry the whole grid."},
                    {"id": "la_rot_ref_shear", "icon": "↻", "title": "Rotations, Reflections & Shears", "subtitle": "The classic geometric matrix actions."},
                    {"id": "la_matrix_mult", "icon": "⊗", "title": "Matrix Multiplication", "subtitle": "Composing one linear transformation after another."},
                    {"id": "la_matrix_inverse", "icon": "⁻¹", "title": "Matrix Inverses (A⁻¹)", "subtitle": "Rewinding a transformation back to identity."},
                ],
            },
            {
                "id": "la_u5",
                "title": "Unit 5 · Determinants & Subspaces",
                "lessons": [
                    {"id": "la_determinant", "icon": "◇", "title": "The 2×2 Determinant", "subtitle": "Signed area scaling factor ad − bc."},
                    {"id": "la_independence", "icon": "⫗", "title": "Linear Independence & Basis", "subtitle": "When vectors stay full-dimensional."},
                    {"id": "la_rank_nullspace", "icon": "▤", "title": "Column Space, Null Space & Rank", "subtitle": "Dimensions that survive vs collapse to zero."},
                    {"id": "la_transpose", "icon": "ᵀ", "title": "Transpose & Symmetry", "subtitle": "Flipping rows and columns across the diagonal."},
                ],
            },
            {
                "id": "la_u6",
                "title": "Unit 6 · Eigenvalues & Decompositions",
                "lessons": [
                    {"id": "la_eigen_visual", "icon": "λ", "title": "Eigenvectors Visually", "subtitle": "Directions that only stretch under A: Av = λv."},
                    {"id": "la_eigen_find", "icon": "χ", "title": "Finding Eigenvalues", "subtitle": "Trace, determinant, and det(A − λI) = 0."},
                    {"id": "la_diagonalization", "icon": "⋱", "title": "Diagonalization & Powers", "subtitle": "Computing Aᵏ effortlessly in the eigenbasis."},
                    {"id": "la_svd_least_squares", "icon": "Σ", "title": "Orthogonal Bases & SVD", "subtitle": "Stretch factors σ₁, σ₂ and best-fit geometry."},
                ],
            },
        ],
    },
    {
        "id": "algebra",
        "name": "Algebra Foundations",
        "short": "Algebra",
        "icon": "𝑥",
        "tagline": "Linear equations, balance, and straight-line graphs — one step at a time.",
        "accent": "#0e8a8a",
        "sparks": [
            {"label": "Solve 3x + 5 = 20", "prompt": "Help me solve 3x + 5 = 20", "problem": "3x + 5 = 20"},
            {"label": "Variables on both sides", "prompt": "Help me solve 5x - 3 = 2x + 9", "problem": "5x - 3 = 2x + 9"},
            {"label": "Brackets: 2(x + 3) = 14", "prompt": "Help me solve 2(x + 3) = 14", "problem": "2(x + 3) = 14"},
            {"label": "See crossing lines", "prompt": "Show me y = 3x + 5 and y = 20 crossing on a graph", "visual": {"kind": "lines", "spec": "3x + 5 = 20", "title": "Crossing Lines · 3x + 5 = 20"}},
        ],
        "harness": (
            "You are Pip, a calm, patient algebra tutor. Keep the learner doing the thinking: ask before telling, "
            "keep replies to 1-2 short sentences ending with a question, never reveal the final answer early during practice, "
            "and show the consequence of any valid move gently rather than scolding. Use check_math for every number."
        ),
        "units": [
            {
                "id": "alg_u1",
                "title": "Linear Equations Skill Ladder",
                "lessons": [
                    {"id": "alg_one_step", "icon": "①", "title": "One-Step Equations", "subtitle": "Single inverse operations like x + 5 = 12."},
                    {"id": "alg_two_step", "icon": "②", "title": "Two-Step Equations", "subtitle": "Classic equations like 3x + 5 = 20."},
                    {"id": "alg_neg_frac", "icon": "±", "title": "Negatives & Fractions", "subtitle": "Handling −2x + 1 = 9 and denominators cleanly."},
                    {"id": "alg_both_sides", "icon": "⇄", "title": "x on Both Sides", "subtitle": "Collecting variables from both sides of '='."},
                    {"id": "alg_brackets", "icon": "()", "title": "Equations with Brackets", "subtitle": "Distributing factors like 2(x + 3) = 14."},
                    {"id": "alg_lines_graph", "icon": "╱", "title": "Slope, Intercept & Crossing Lines", "subtitle": "Drag lines on a graph to solve equations visually."},
                ],
            }
        ],
    },
    {
        "id": "calculus",
        "name": "Calculus (Preview)",
        "short": "Calculus",
        "icon": "∫",
        "tagline": "Rates of change, tangent lines, and area under curves — extensible subject pack.",
        "accent": "#c06c2b",
        "sparks": [
            {"label": "Tangent to y = x²", "prompt": "Show me the tangent line to y = x^2 and let me drag the point.", "visual": {"kind": "curve", "spec": "x^2", "title": "y = x² and its Tangent Line"}},
            {"label": "Explore y = sin(x)", "prompt": "Plot sin(x) and explain why its derivative is cos(x).", "visual": {"kind": "curve", "spec": "sin(x)", "title": "f(x) = sin(x)"}},
            {"label": "Cubic turning points", "prompt": "Plot x^3 - 3x and look at where the slope is zero.", "visual": {"kind": "curve", "spec": "x^3 - 3x", "title": "f(x) = x³ − 3x"}},
        ],
        "harness": (
            "You are Pip, a visual Calculus tutor. Connect derivatives to instantaneous slope of a tangent line and integrals to accumulated area. "
            "Use check_math for symbolic derivatives/integrals and board_visual(kind='curve', ...) to plot functions interactively."
        ),
        "units": [
            {
                "id": "calc_u1",
                "title": "Derivatives & Integrals Preview",
                "lessons": [
                    {"id": "calc_tangent", "icon": "⟋", "title": "Slope of a Tangent Line", "subtitle": "Drag a point along a curve to feel instantaneous slope."},
                    {"id": "calc_derivatives", "icon": "d", "title": "Power Rule & Derivatives", "subtitle": "Symbolic differentiation verified live by SymPy."},
                    {"id": "calc_integrals", "icon": "∫", "title": "Area Under a Curve", "subtitle": "Definite integrals and accumulated area."},
                ],
            }
        ],
    },
]

_LESSON_INDEX: dict[str, tuple[dict[str, Any], dict[str, Any], dict[str, Any]]] = {}
for _subj in SUBJECTS:
    for _unit in _subj["units"]:
        for _les in _unit["lessons"]:
            _LESSON_INDEX[_les["id"]] = (_subj, _unit, _les)


def get_subject(subject_id: str) -> dict[str, Any]:
    for s in SUBJECTS:
        if s["id"] == subject_id:
            return s
    return SUBJECTS[0]


def get_lesson_problem(lesson_id: str, level: int = 1, fresh: bool = False) -> dict[str, Any]:
    """Build a complete, SymPy-verified problem payload for any lesson & mastery level (1..5)."""
    entry = _LESSON_INDEX.get(lesson_id)
    if not entry:
        entry = _LESSON_INDEX["la_vector_addition"]
        lesson_id = "la_vector_addition"
    subj, unit, les = entry
    lvl = max(1, min(5, int(level)))
    data = _gen_problem(lesson_id, lvl, fresh=fresh)
    lvl_info = LEVEL_META[lvl - 1]
    return {
        "subject_id": subj["id"],
        "subject_name": subj["name"],
        "unit_id": unit["id"],
        "unit_title": unit["title"],
        "lesson_id": les["id"],
        "icon": les["icon"],
        "title": les["title"],
        "subtitle": les["subtitle"],
        "level": lvl,
        "level_name": lvl_info["name"],
        "level_badge": lvl_info["badge"],
        "solo": lvl_info["solo"],
        "level_desc": lvl_info["desc"],
        **data,
    }


def list_curriculum() -> list[dict[str, Any]]:
    return SUBJECTS
